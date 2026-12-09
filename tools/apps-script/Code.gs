/**
 * Private bridge between the trip app and its Google Sheet.
 * The sheet stays private: nothing is published to the web. The app talks to this script,
 * and the script refuses any request without the secret token.
 *
 * SETUP (once)
 *  1. Open the sheet → Extensions → Apps Script. Delete what's there, paste this whole file, Save.
 *  2. In the function menu at the top pick "makeToken" → Run. Allow the permissions it asks for
 *     (it's your own script). Then open View → Logs (or "Execution log"): it shows a long token.
 *     It is saved in Project Settings → Script properties as TOKEN.
 *  3. Deploy → New deployment → type "Web app".
 *       Execute as: Me.   Who has access: Anyone.   → Deploy.
 *     Copy the Web app URL (it ends in /exec).
 *  4. Put the URL and the token in the locked trip data (private/trip.json):
 *       "sheetApi": { "url": "https://script.google.com/macros/s/…/exec", "token": "…" }
 *     then lock and upload as usual. Never put them in config.js or anywhere public.
 *
 * AFTER EDITING THIS FILE: Deploy → Manage deployments → ✎ → Version: New version → Deploy.
 * (Same URL; without a new version the old code keeps running.)
 * NEW TOKEN: run makeToken again, then update sheetApi.token in the trip data.
 *
 * WITH CLASP instead of pasting: push this file plus a second file with one line,
 *   var SECRET_TOKEN = '…';
 * and an appsscript.json with "oauthScopes": ["https://www.googleapis.com/auth/spreadsheets.currentonly"]
 * (this script can then open only the sheet it's in) and "webapp": { "executeAs": "USER_DEPLOYING",
 * "access": "ANYONE_ANONYMOUS" }. Keep both extra files out of the public repo.
 *
 * REQUESTS: POST, body = JSON text (sent as text/plain, so browsers skip the CORS check):
 *   { "token": "…", "action": "read",   "tab": "Expenses" }
 *   { "token": "…", "action": "append", "tab": "Expenses", "row": { "What": "Lunch", "Amount (CAD)": 12 } }
 *     (append with an Entry ID that's already in the tab updates that row instead of adding one)
 *   { "token": "…", "action": "delete", "tab": "Expenses", "entryId": "E0042" }
 * Answer: { "ok": true, … } or { "ok": false, "error": "…", "message": "…" }
 */

// Which tabs the app may use, and how.
//   writable:   append (add or update) allowed      deletable: delete allowed
//   key:        column that identifies a row (append with an existing key updates that row instead)
//   idPrefix:   new Entry IDs look like E0001, C0001, …
//   formulas:   columns that are formulas: never written (an ARRAYFORMULA in the first data row, or any
//               formula in the header row, also marks a column as a formula column)
//   derived:    columns the script fills with a formula, e.g. Amount (CAD) = local amount × rate
//   headerRow:  row with the headers (default 1); stopAtGap: the table ends at its first empty row
//   summaryAbove: also return the label | value pairs in columns A:B above the header row
var TABS = {
  'Expenses':         { writable: true, deletable: true, key: 'Entry ID', idPrefix: 'E',
                        formulas: ['Days in planner', 'CAD per day'],
                        derived: { 'Amount (CAD)': ['Amount (local currency)', 'Rate (CAD per 1 unit)'] } },
  'Cash wallet':      { writable: true, deletable: true, key: 'Entry ID', idPrefix: 'C', formulas: ['Rate (CAD per 1 unit)'] },
  'Exchange rates':   { writable: true, key: 'Currency', formulas: [] },
  'Planner settings': { formulas: [] },
  'Budget':           { formulas: [], headerRow: 10, stopAtGap: true, summaryAbove: true } // read-only
};

function doGet() {
  return json_({ ok: false, error: 'post-only', message: 'This address only answers the trip app.' });
}

function doPost(e) {
  var req;
  try { req = JSON.parse((e && e.postData && e.postData.contents) || ''); }
  catch (err) { return json_({ ok: false, error: 'bad-request', message: 'The request was not JSON.' }); }

  var token = token_();
  if (!token) return json_({ ok: false, error: 'no-token-set', message: 'Run makeToken in the script first.' });
  if (!req || req.token !== token) return json_({ ok: false, error: 'bad-token', message: 'Wrong or missing token.' });

  var spec = TABS[req.tab];
  if (!spec) return json_({ ok: false, error: 'bad-tab', message: 'The app may not use the tab "' + req.tab + '".' });

  try {
    if (req.action === 'read') return json_(read_(req.tab, spec));
    if (req.action !== 'append' && req.action !== 'delete')
      return json_({ ok: false, error: 'bad-action', message: 'Unknown action "' + req.action + '".' });
    if (req.action === 'append' && !spec.writable || req.action === 'delete' && !spec.deletable)
      return json_({ ok: false, error: 'read-only', message: 'The tab "' + req.tab + '" is read-only.' });

    // One write at a time, so two phones adding at once don't land on the same row.
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(20000)) return json_({ ok: false, error: 'busy', message: 'The sheet is busy. Try again.' });
    try {
      return json_(req.action === 'append' ? append_(req.tab, spec, req.row) : delete_(req.tab, spec, req.entryId));
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return json_({ ok: false, error: 'script-error', message: String(err && err.message || err) });
  }
}

// ── Layout of a tab ─────────────────────────────────────────
// Headers = the header row, from column A up to the first empty header cell. (Anything to the right of that
// gap, like the summary table in Cash wallet, is never read or touched.) Data starts on the next row.
function layout_(tabName, spec) {
  var sh = SpreadsheetApp.getActive().getSheetByName(tabName);
  if (!sh) throw new Error('No tab called "' + tabName + '".');
  var h = spec.headerRow || 1;
  var row1 = sh.getRange(h, 1, 1, sh.getMaxColumns()).getValues()[0];
  var headers = [];
  for (var i = 0; i < row1.length && String(row1[i]).trim() !== ''; i++) headers.push(String(row1[i]).trim());
  var width = headers.length;

  // Formula columns: the ones named in TABS, any formula in the header row, an ARRAYFORMULA in the first data row.
  // (A plain formula in a data row, like Amount (CAD) = local × rate, doesn't make the whole column one.)
  var f = sh.getRange(h, 1, Math.min(2, sh.getMaxRows() - h + 1), width).getFormulas();
  var isFormula = headers.map(function (name, c) {
    return spec.formulas.indexOf(name) >= 0 || f[0][c] !== '' || (f[1] && /ARRAYFORMULA/i.test(f[1][c]));
  });
  return { sh: sh, headers: headers, width: width, isFormula: isFormula, first: h + 1, spec: spec };
}

function col_(L, name) { return L.headers.indexOf(name); }

// Last row (1-based) with anything in a typed-in column: the Entry ID (Expenses) or Date (Cash wallet)
// column, or any other non-formula column, so a row typed by hand without an ID is never overwritten.
// Not getLastRow(): the ARRAYFORMULA columns and the side table make that far too low on the sheet.
function lastUsedRow_(L, values) {
  for (var r = values.length - 1; r >= 0; r--) {
    if (rowUsed_(L, values[r])) return r + L.first;
  }
  return L.first - 1; // only the header
}

function rowUsed_(L, row) {
  for (var c = 0; c < L.width; c++) {
    if (L.isFormula[c] || L.spec.derived && L.spec.derived[L.headers[c]]) continue;
    var v = row[c];
    if (v !== '' && v !== null && v !== false) return true;
  }
  return false;
}

function dataValues_(L) {
  var n = L.sh.getMaxRows() - L.first + 1;
  return n > 0 ? L.sh.getRange(L.first, 1, n, L.width).getValues() : [];
}

function findRow_(L, values, keyName, keyValue) {
  var c = col_(L, keyName);
  if (c < 0 || keyValue === '' || keyValue === undefined || keyValue === null) return -1;
  for (var r = 0; r < values.length; r++) if (String(values[r][c]).trim() === String(keyValue).trim()) return r + L.first;
  return -1;
}

// ── read ────────────────────────────────────────────────────
function read_(tabName, spec) {
  var L = layout_(tabName, spec);
  var values = dataValues_(L);
  var tz = SpreadsheetApp.getActive().getSpreadsheetTimeZone();
  var rows = [];
  for (var r = 0; r < values.length; r++) {
    if (!rowUsed_(L, values[r])) { if (spec.stopAtGap) break; continue; }
    var o = { _row: r + L.first };
    for (var c = 0; c < L.width; c++) {
      var v = values[r][c];
      o[L.headers[c]] = Object.prototype.toString.call(v) === '[object Date]' ? Utilities.formatDate(v, tz, 'yyyy-MM-dd') : v;
    }
    rows.push(o);
  }
  var out = { ok: true, tab: tabName, headers: L.headers, rows: rows };
  if (spec.summaryAbove && L.first > 2) {
    out.summary = {};
    L.sh.getRange(1, 1, L.first - 2, 2).getValues().forEach(function (p) {
      if (String(p[0]).trim() !== '') out.summary[String(p[0]).trim()] = p[1];
    });
  }
  return out;
}

// ── append (add a row, or update the row with the same key) ─
// Cells are matched by HEADER NAME, never by position. Formula columns are never written.
// If the row's key (Entry ID; Currency in Exchange rates) is already in the tab, only the given cells of
// that row are changed. So the app can safely send the same entry twice (e.g. after a dropped connection).
function append_(tabName, spec, row) {
  if (!row || typeof row !== 'object') throw new Error('No row to add.');
  var L = layout_(tabName, spec);

  var unknown = Object.keys(row).filter(function (k) { return col_(L, k) < 0; });
  if (unknown.length) return { ok: false, error: 'unknown-column', message: 'No column called: ' + unknown.join(', ') + '.' };
  var blocked = Object.keys(row).filter(function (k) { return L.isFormula[col_(L, k)]; });
  if (blocked.length) return { ok: false, error: 'formula-column', message: 'These columns are formulas and can’t be written: ' + blocked.join(', ') + '.' };

  var values = dataValues_(L);
  var key = spec.key || 'Entry ID';
  var target = findRow_(L, values, key, row[key]);
  var updated = target > 0;
  if (!updated) {
    target = lastUsedRow_(L, values) + 1;
    if (target > L.sh.getMaxRows()) L.sh.insertRowsAfter(L.sh.getMaxRows(), 50);
    if (key === 'Entry ID' && col_(L, 'Entry ID') >= 0 && !row['Entry ID'])
      row['Entry ID'] = nextId_(spec.idPrefix || 'X', values, col_(L, 'Entry ID'));
  }

  // Dropdown columns: check every value first, so a wrong one writes nothing at all.
  var bad = checkDropdowns_(L, target, row);
  if (bad.length) return { ok: false, error: 'invalid-value', message: bad.join(' ') };

  // Derived columns: e.g. Amount (CAD) becomes =M12*O12 when the local amount and the rate are given.
  var formulas = {};
  Object.keys(spec.derived || {}).forEach(function (name) {
    var parts = spec.derived[name];
    if (name in row || !parts.every(function (p) { return p in row && row[p] !== '' && row[p] !== null; })) return;
    formulas[name] = '=' + parts.map(function (p) { return letter_(col_(L, p) + 1) + target; }).join('*');
  });

  var old = [];
  try {
    Object.keys(row).forEach(function (k) {
      var cell = L.sh.getRange(target, col_(L, k) + 1);
      old.push([cell, cell.getFormula() || cell.getValue()]);
      cell.setValue(cellValue_(row[k]));
    });
    Object.keys(formulas).forEach(function (k) {
      var cell = L.sh.getRange(target, col_(L, k) + 1);
      old.push([cell, cell.getFormula() || cell.getValue()]);
      cell.setFormula(formulas[k]);
    });
    SpreadsheetApp.flush(); // the sheet only checks some rules here, so errors must surface inside this try
  } catch (err) {
    old.forEach(function (o) { o[1] === '' ? o[0].clearContent() : o[0].setValue(o[1]); }); // no half rows
    throw err;
  }
  return { ok: true, tab: tabName, row: target, entryId: row['Entry ID'] || row[key] || '', updated: updated };
}

function letter_(n) {
  var s = '';
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s;
  return s;
}

// A column with a strict dropdown ("Reject the input") only takes values from its list.
function checkDropdowns_(L, target, row) {
  var bad = [];
  Object.keys(row).forEach(function (k) {
    var v = row[k];
    if (v === '' || v === null || v === undefined) return;
    var rule = L.sh.getRange(target, col_(L, k) + 1).getDataValidation();
    if (!rule || rule.getAllowInvalid()) return;
    var type = String(rule.getCriteriaType()), vals = rule.getCriteriaValues(), allowed = null;
    if (type === 'VALUE_IN_LIST') allowed = vals[0];
    else if (type === 'VALUE_IN_RANGE') allowed = [].concat.apply([], vals[0].getValues());
    if (!allowed) return;
    allowed = allowed.map(function (a) { return String(a).trim(); }).filter(function (a) { return a !== ''; });
    if (allowed.indexOf(String(v).trim()) < 0) bad.push('"' + k + '" must be one of: ' + allowed.join(', ') + '.');
  });
  return bad;
}

// E0001 → E0002 …, following the IDs already in the tab. (IDs made by the app, like E-300115-1432-D7,
// don't take part in this numbering.)
function nextId_(prefix, values, idCol) {
  var max = 0;
  values.forEach(function (r) {
    var m = String(r[idCol]).match(/^([A-Za-z]+)(\d+)$/);
    if (m && m[1] === prefix) max = Math.max(max, Number(m[2]));
  });
  var n = String(max + 1);
  while (n.length < 4) n = '0' + n;
  return prefix + n;
}

// Values go in as if typed, so "2030-01-15" becomes a date in the sheet's own time zone.
// Text that starts like a formula is stored as plain text instead.
function cellValue_(v) {
  if (typeof v === 'string' && /^[=+\-@]/.test(v)) return "'" + v;
  return v;
}

// ── delete ──────────────────────────────────────────────────
// Removes one entry by its Entry ID. Whole rows are never deleted (that would break the ARRAYFORMULAs in
// row 2 and the summary table in Cash wallet): the cells below move up one row instead (formulas such as
// Amount (CAD) = local × rate move with their row).
function delete_(tabName, spec, entryId) {
  if (!entryId) throw new Error('No Entry ID given.');
  var L = layout_(tabName, spec);
  if (col_(L, 'Entry ID') < 0) throw new Error('The tab "' + tabName + '" has no Entry ID column.');

  var values = dataValues_(L);
  var target = findRow_(L, values, 'Entry ID', entryId);
  if (target < 0) return { ok: false, error: 'not-found', message: 'No entry with ID ' + entryId + '.' };

  var last = lastUsedRow_(L, values);
  for (var c = 0; c < L.width; c++) {
    if (L.isFormula[c]) continue;
    var col = c + 1;
    if (last > target) L.sh.getRange(target + 1, col, last - target, 1).copyTo(L.sh.getRange(target, col, last - target, 1));
    L.sh.getRange(last, col).clearContent();
  }
  return { ok: true, tab: tabName, deleted: entryId };
}

// ── helpers ─────────────────────────────────────────────────
function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// The token: the TOKEN script property (made by makeToken), or else SECRET_TOKEN from a second script file
// (used when the script is uploaded with clasp; that file is kept out of the public repo).
function token_() {
  var t = PropertiesService.getScriptProperties().getProperty('TOKEN');
  if (t) return t;
  return typeof SECRET_TOKEN === 'string' && SECRET_TOKEN.length >= 32 ? SECRET_TOKEN : null;
}

// Run once from the editor (see SETUP). Makes a new random token and saves it.
function makeToken() {
  var t = (Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty('TOKEN', t);
  Logger.log('New token (put it in sheetApi.token in the trip data): ' + t);
}

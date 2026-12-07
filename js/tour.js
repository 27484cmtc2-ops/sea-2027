// "Play route": a guided tour from home, along each leg, zooming in on every stop, and home again.
// The ▶ button (top right) starts it; the bar at the bottom has back / pause / next / close.
/* global L */
import { parseDate } from './card.js';

// Tweak these to change the pace. Every step of the same kind takes the same time.
const TOUR_ZOOM = 7.5;       // one zoom for every city, and the closest a leg gets (higher = closer).
                             // Legs that don't fit zoom out just enough (e.g. across the Pacific).
const FLY_SECONDS = 0.9;     // camera move between views
const LEG_SECONDS = 1.8;     // the vehicle travelling a leg
const PACIFIC_SECONDS = 2.6; // the two long-haul flights
const STOP_SECONDS = 1;      // pause on each city

const $ = s => document.querySelector(s);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fmt = d => parseDate(d).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });

// app = { map, trip, legLines, pins, routeDot, view, selectPin, highlightLeg, closeCard, openCard, indexOfStop, onEnd }
export function initTour(app) {
  const { map, trip, legLines } = app;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const byId = { home: trip.home };
  trip.stops.forEach(s => (byId[s.id] = s));

  // The tour: home, leg, place, leg, place, … last leg, home. Several stays in one place
  // (same pin) are one step, and the moves between them (which go nowhere on the map) are skipped.
  const pinOf = id => (id === 'home' ? 'home' : byId[id].pin);
  const steps = [{ type: 'stop', entry: trip.home, stays: [trip.home], first: true }];
  for (const leg of trip.legs) {
    const to = byId[leg.to];
    if (leg.to !== 'home' && pinOf(leg.from) === pinOf(leg.to)) { steps[steps.length - 1].stays.push(to); continue; }
    steps.push({ type: 'leg', leg });
    steps.push({ type: 'stop', entry: to, stays: [to], last: leg.to === 'home' });
  }

  let at = -1, run = 0, playing = false, paused = false, wake = null;
  const bar = $('#tour');

  // ── Camera helpers (wait for the move to finish, so steps happen one after another) ──
  function moved(ms) {
    return new Promise(r => {
      const done = () => { map.off('moveend', done); clearTimeout(t); r(); };
      const t = setTimeout(done, ms);
      map.once('moveend', done);
    });
  }
  function flyToStop(entry) {
    const latlng = app.pinLatLng(entry);
    const z = TOUR_ZOOM;
    const center = app.centerFor(latlng, z);   // allows for the bar covering the bottom
    if (reduce) { map.setView(center, z, { animate: false }); return Promise.resolve(); }
    const p = moved(FLY_SECONDS * 1000 + 400);
    map.flyTo(center, z, { duration: FLY_SECONDS });
    return p;
  }
  function flyToLeg(legLine) {
    const opts = { ...app.view(), maxZoom: TOUR_ZOOM };
    if (reduce) { map.fitBounds(L.latLngBounds(legLine.line), { ...opts, animate: false }); return Promise.resolve(); }
    const p = moved(FLY_SECONDS * 1000 + 400);
    map.flyToBounds(L.latLngBounds(legLine.line), { ...opts, duration: FLY_SECONDS });
    return p;
  }

  // Wait `ms`, but hold while paused and give up if the tour was stopped or skipped.
  async function hold(ms, token) {
    const end = Date.now() + ms;
    while (token === run) {
      if (paused) { await new Promise(r => (wake = r)); continue; }
      const left = end - Date.now();
      if (left <= 0) return true;
      await Promise.race([sleep(left), new Promise(r => (wake = r))]);
    }
    return false;
  }
  async function untilResumed(token) {
    while (paused && token === run) await new Promise(r => (wake = r));
    return token === run;
  }

  // ── The bar's text ──
  function caption(step) {
    let kicker, title, sub;
    if (step.type === 'leg') {
      const from = byId[step.leg.from], to = byId[step.leg.to];
      kicker = 'On the way';
      title = step.leg.dayLabel || `${step.leg.mode} to ${to.city}`;
      sub = `${from.city} → ${to.city}`;
    } else if (step.first) {
      kicker = 'Start';
      title = `${trip.home.flag || '🏠'} ${trip.home.city}`;
      sub = `Leaving ${fmt(trip.home.depart.date)}`;
    } else if (step.last) {
      kicker = 'Home';
      title = `${trip.home.flag || '🏠'} Back in ${trip.home.city}`;
      sub = `${fmt(trip.home.return.date)} · trip complete`;
    } else {
      const s = step.entry, all = step.stays, n = all.length;
      const nights = all.reduce((a, x) => a + x.nights, 0);
      kicker = `Stop ${s.num} of ${trip.placeCount}${n > 1 ? ` · ${n} stays` : ''}`;
      title = `${s.flag ? s.flag + ' ' : ''}${s.city}`;
      sub = `${fmt(s.start)} – ${fmt(all[n - 1].end)} · ${nights} night${nights === 1 ? '' : 's'}${n === 1 && s.title ? ' · ' + s.title : ''}`;
    }
    $('#tour-kicker').textContent = kicker;
    $('#tour-title').textContent = title;
    $('#tour-sub').textContent = sub;
    bar.dataset.type = step.type === 'leg' ? step.leg.kind : 'stop';
    $('#tour-progress').style.width = `${(steps.indexOf(step) + 1) / steps.length * 100}%`;
  }

  // ── Running the steps ──
  async function go(i) {
    const token = ++run;
    wake?.();
    at = Math.max(0, Math.min(steps.length - 1, i));
    for (; at < steps.length; at++) {
      const step = steps[at];
      caption(step);
      if (step.type === 'leg') {
        const legLine = legLines.find(l => l.leg.n === step.leg.n);
        app.selectPin(null);
        app.highlightLeg(step.leg.n);
        app.routeDot.readyLeg(step.leg.n);   // this leg's vehicle, waiting at the start
        await flyToLeg(legLine);
        if (!(await untilResumed(token))) return;
        await app.routeDot.playLeg(step.leg.n, step.leg.pacific ? PACIFIC_SECONDS : LEG_SECONDS);
        if (token !== run) return;
      } else {
        app.highlightLeg(null);
        app.selectPin(step.entry);
        await flyToStop(step.entry);
        if (token !== run) return;
        if (!(await hold(STOP_SECONDS * 1000, token))) return;
      }
      if (!(await untilResumed(token))) return;
    }
    // Finished: show the whole trip again.
    stop();
  }

  function setPaused(p) {
    paused = p;
    bar.classList.toggle('paused', p);
    $('#tour-pause').setAttribute('aria-label', p ? 'Play' : 'Pause');
    if (!p) wake?.();
  }

  function start() {
    if (playing) return;
    playing = true;
    app.closeCard();
    document.body.classList.add('touring');
    bar.hidden = false;
    setPaused(false);
    go(0);
  }

  function stop() {
    if (!playing) return;
    playing = false; run++; wake?.();
    setPaused(false);
    bar.hidden = true;
    document.body.classList.remove('touring');
    app.routeDot.endSolo();
    app.selectPin(null);
    app.highlightLeg(null);
    app.onEnd();
  }

  // ── Buttons ──
  $('#play-btn').onclick = () => (playing ? stop() : start());
  $('#tour-close').onclick = stop;
  $('#tour-pause').onclick = () => setPaused(!paused);
  $('#tour-next').onclick = () => { setPaused(false); go(at + 1); };
  $('#tour-prev').onclick = () => { setPaused(false); go(at - 1); };
  // Tap the text: open that place's card and pause.
  $('#tour-text').onclick = () => {
    const step = steps[at];
    const entry = step.type === 'stop' ? step.entry : byId[step.leg.to];
    setPaused(true);
    app.openCard(app.indexOfStop(entry.id));
  };
  // Dragging the map pauses, so you can look around.
  map.on('dragstart', () => playing && setPaused(true));

  return { start, stop, isPlaying: () => playing };
}

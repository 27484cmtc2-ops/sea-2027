// Geometry helpers: the Pacific-centred trick and curved flight lines.

// Pacific-centred map: anything in the Americas (west of -30°) is shifted +360°,
// so a home in western North America (e.g. -120) becomes 240 and sits to the RIGHT of Asia. Flights between
// them then cross the Pacific instead of wrapping around Europe.
export const toPacific = lng => (lng < -30 ? lng + 360 : lng);
export const latLng = p => [p.lat, toPacific(p.lng)];

const RAD = Math.PI / 180;

// Great-circle path (the shortest route on a globe), returned as [lat, lng] points.
// Longitudes are "unwrapped" so the line never jumps across the map edge.
export function greatCircle(a, b, steps = 96) {
  const [φ1, λ1, φ2, λ2] = [a[0] * RAD, a[1] * RAD, b[0] * RAD, b[1] * RAD];
  const v1 = [Math.cos(φ1) * Math.cos(λ1), Math.cos(φ1) * Math.sin(λ1), Math.sin(φ1)];
  const v2 = [Math.cos(φ2) * Math.cos(λ2), Math.cos(φ2) * Math.sin(λ2), Math.sin(φ2)];
  const d = Math.acos(Math.min(1, v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2]));
  const pts = [];
  let prev = a[1];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const A = Math.sin((1 - t) * d) / Math.sin(d), B = Math.sin(t * d) / Math.sin(d);
    const x = A * v1[0] + B * v2[0], y = A * v1[1] + B * v2[1], z = A * v1[2] + B * v2[2];
    const lat = Math.atan2(z, Math.hypot(x, y)) / RAD;
    let lng = Math.atan2(y, x) / RAD;
    while (lng - prev > 180) lng -= 360;
    while (lng - prev < -180) lng += 360;
    pts.push([lat, lng]); prev = lng;
  }
  return pts;
}

// Push the middle of a line sideways by `deg` degrees (ends stay put).
// Used to keep the outbound and return Pacific flights from overlapping.
export function bend(pts, deg) {
  const [a, b] = [pts[0], pts[pts.length - 1]];
  const dx = b[1] - a[1], dy = b[0] - a[0], len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len, ny = dx / len; // perpendicular, in (lng, lat)
  return pts.map((p, i) => {
    const s = Math.sin(Math.PI * i / (pts.length - 1)) * deg;
    return [p[0] + ny * s, p[1] + nx * s];
  });
}

// A gentle arc for short regional flights (curves to the left of the direction of travel).
export function arc(a, b, curvature = 0.2, steps = 32) {
  const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const dx = b[1] - a[1], dy = b[0] - a[0];
  const ctrl = [mid[0] + dx * curvature, mid[1] - dy * curvature];
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps, u = 1 - t;
    pts.push([u * u * a[0] + 2 * u * t * ctrl[0] + t * t * b[0],
              u * u * a[1] + 2 * u * t * ctrl[1] + t * t * b[1]]);
  }
  return pts;
}

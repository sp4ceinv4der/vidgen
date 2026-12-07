// Route geometry, used both in the renderer's page and by the land-crossing check in Node.
(() => {
  const RADIANS = Math.PI / 180;

  const toVector = ([lon, lat]) => {
    const l = lon * RADIANS;
    const p = lat * RADIANS;
    return [Math.cos(p) * Math.cos(l), Math.cos(p) * Math.sin(l), Math.sin(p)];
  };
  const toLonLat = ([x, y, z]) => [Math.atan2(y, x) / RADIANS, Math.atan2(z, Math.hypot(x, y)) / RADIANS];
  const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const mix = (a, b, ta, tb, t) => a.map((v, i) => ((tb - t) * v + (t - ta) * b[i]) / (tb - ta));

  /**
   * A smooth curve on the sphere through every waypoint (centripetal Catmull-Rom, which does
   * not loop or overshoot between unevenly spaced points). `step` is the sample spacing in degrees.
   */
  function curve(waypoints, step = 0.4) {
    const points = waypoints.map(toVector);
    const mirror = (end, next) => end.map((v, i) => 2 * v - next[i]);
    const all = [mirror(points[0], points[1]), ...points, mirror(points.at(-1), points.at(-2))];
    const line = [waypoints[0]];
    for (let i = 1; i < all.length - 2; i++) {
      const [p0, p1, p2, p3] = all.slice(i - 1, i + 3);
      const t1 = Math.sqrt(distance(p0, p1)) || 1e-6;
      const t2 = t1 + (Math.sqrt(distance(p1, p2)) || 1e-6);
      const t3 = t2 + (Math.sqrt(distance(p2, p3)) || 1e-6);
      const samples = Math.max(8, Math.ceil(distance(p1, p2) / (step * RADIANS)));
      for (let s = 1; s <= samples; s++) {
        const t = t1 + ((t2 - t1) * s) / samples;
        const a1 = mix(p0, p1, 0, t1, t);
        const a2 = mix(p1, p2, t1, t2, t);
        const a3 = mix(p2, p3, t2, t3, t);
        const b1 = mix(a1, a2, 0, t2, t);
        const b2 = mix(a2, a3, t1, t3, t);
        line.push(toLonLat(mix(b1, b2, t1, t2, t)));
      }
    }
    return line;
  }

  /** Cumulative length along a sampled line, for drawing it at an even speed. */
  function measure(line) {
    const lengths = [0];
    for (let i = 1; i < line.length; i++) {
      lengths.push(lengths[i - 1] + distance(toVector(line[i - 1]), toVector(line[i])));
    }
    return lengths;
  }

  /** The point a fraction of the way along, and the part of the line before it. */
  function along(line, lengths, fraction) {
    const target = lengths.at(-1) * Math.min(1, Math.max(0, fraction));
    let i = 1;
    while (i < line.length - 1 && lengths[i] < target) i++;
    const span = lengths[i] - lengths[i - 1] || 1;
    const p = (target - lengths[i - 1]) / span;
    const point = toLonLat(toVector(line[i - 1]).map((v, k) => v + (toVector(line[i])[k] - v) * p));
    return { point, line: [...line.slice(0, i), point] };
  }

  globalThis.DocGeo = { curve, measure, along };
})();

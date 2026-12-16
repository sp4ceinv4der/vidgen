// A globe drawn by hand (orthographic projection) with the continents on it, for the globe and
// network templates. The land comes in as window.SCENE.land: rings of [lon, lat].
window.EARTH = (T, { cx, cy, r: r0, relief }) => {
  let r = r0;
  const { svg, drawing, colour, scene } = T;
  const RAD = Math.PI / 180;
  // With a relief picture, the land and sea are painted from it on a canvas under the drawing, and
  // the drawn continents keep only a faint outline.
  const layer = relief ? T.relief(relief) : null;
  const paint = layer ? T.canvas() : null;
  const art = drawing();
  const defs = svg(art, "defs");
  const shade = svg(defs, "radialGradient", { id: "sphere", cx: "38%", cy: "32%", r: "75%" });
  svg(shade, "stop", { offset: "0%", "stop-color": "#24405a" });
  svg(shade, "stop", { offset: "100%", "stop-color": "#08111b" });
  const halos = [
    svg(art, "circle", { cx, cy, r: r + 16, fill: "none", stroke: colour.oceanLight, "stroke-width": 2, opacity: 0.3 }),
    svg(art, "circle", { cx, cy, r: r + 40, fill: "none", stroke: colour.oceanLight, "stroke-width": 1, opacity: 0.12 }),
  ];
  const disc = layer ? null : svg(art, "circle", { cx, cy, r, fill: "url(#sphere)" });
  const grid = svg(art, "g", { fill: "none", stroke: colour.oceanLight, "stroke-width": 1.2, opacity: layer ? 0.12 : 0.2 });
  const landShape = layer
    ? svg(art, "path", { fill: "none", stroke: "rgba(220, 235, 245, 0.35)", "stroke-width": 1.2, "stroke-linejoin": "round" })
    : svg(art, "path", { fill: "#34506b", stroke: "#8fb3cc", "stroke-width": 1.6, "stroke-linejoin": "round" });
  const rim = svg(art, "circle", { cx, cy, r, fill: "none", stroke: "rgba(160,200,230,0.35)", "stroke-width": 3 });
  const gridShape = svg(grid, "path");
  // The map library clips shapes at the horizon properly, however they wrap round the back.
  const projection = d3.geoOrthographic().scale(r).translate([cx, cy]).clipAngle(90).precision(0.4);
  const geoPath = d3.geoPath(projection);
  const graticule = d3.geoGraticule().step([20, 20])();
  const land = { type: "MultiPolygon", coordinates: scene.land.map((ring) => [ring]) };
  /** Whatever the template draws on the globe goes in here, above the land. */
  const over = svg(art, "g");
  let centre = [0, 20];

  const project = (lon, lat) => {
    const l = (lon - centre[0]) * RAD, f = lat * RAD, f0 = centre[1] * RAD;
    return {
      x: cx + r * Math.cos(f) * Math.sin(l),
      y: cy - r * (Math.cos(f0) * Math.sin(f) - Math.sin(f0) * Math.cos(f) * Math.cos(l)),
      z: Math.sin(f0) * Math.sin(f) + Math.cos(f0) * Math.cos(f) * Math.cos(l),
    };
  };
  /** A line over the surface: it stops at the horizon. */
  const path = (points) => {
    let d = "", pen = false;
    for (const [lon, lat] of points) {
      const p = project(lon, lat);
      if (p.z < 0) { pen = false; continue; }
      d += `${pen ? "L" : "M"}${p.x.toFixed(1)} ${p.y.toFixed(1)} `;
      pen = true;
    }
    return d;
  };
  /** Points along the great circle between two places. */
  const along = (a, b, n = 24) => {
    const v = (lon, lat) => [Math.cos(lat * RAD) * Math.cos(lon * RAD), Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD)];
    const [p, q] = [v(a.lon, a.lat), v(b.lon, b.lat)];
    const w = Math.acos(Math.min(1, Math.max(-1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2]))) || 1e-6;
    return Array.from({ length: n + 1 }, (_, i) => {
      const s = i / n;
      const c = [Math.sin((1 - s) * w) / Math.sin(w), Math.sin(s * w) / Math.sin(w)];
      const x = c[0] * p[0] + c[1] * q[0], y = c[0] * p[1] + c[1] * q[1], z = c[0] * p[2] + c[1] * q[2];
      return [Math.atan2(y, x) / RAD, Math.asin(z) / RAD];
    });
  };

  function draw() {
    if (layer) {
      paint.clearRect(0, 0, 1920, 1080);
      paint.drawImage(layer.draw({ centre, at: [cx, cy], radius: r }, { night: true }), 0, 0, 1920, 1080);
    }
    projection.rotate([-centre[0], -centre[1]]);
    landShape.setAttribute("d", geoPath(land));
    gridShape.setAttribute("d", geoPath(graticule));
  }
  /** Magnifies the globe about its centre: 1 is the size it was made at. */
  function zoom(k) {
    r = r0 * k;
    projection.scale(r);
    halos[0].setAttribute("r", r + 16);
    halos[1].setAttribute("r", r + 40);
    rim.setAttribute("r", r);
    disc?.setAttribute("r", r);
  }
  return { over, project, path, along, draw, turn: (lon, lat) => { centre = [lon, lat]; }, rim, zoom, radius: () => r };
};

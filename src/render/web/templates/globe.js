// A night globe that turns to each place as it is named and draws the links between them. A link
// that flies sends an airliner along a raised arc above the surface, leaving a dashed trail, with
// its shadow on the ground under it, and the camera follows it so the globe turns beneath it.
window.TEMPLATES.globe = (T) => {
  const { visual, stage, el, svg, place, at, enter, fit, header, footnote, on, ease, colour, clamp } = T;
  stage.classList.add("dark");
  fit(header(visual, { width: 800 }).querySelector(".h1"), 300, 44);

  const CX = 1290, CY = 545, R = 450;
  const earth = window.EARTH(T, { cx: CX, cy: CY, r: R, relief: visual.relief?.file });
  const places = visual.places;
  const when = places.map((p) => at(p.cue));
  const spin = visual.spin ?? 0;
  const links = svg(earth.over, "g", { fill: "none", "stroke-linecap": "round" });

  /** Degrees between two places on the surface. */
  const apart = (a, b) => {
    const RAD = Math.PI / 180;
    const c = Math.sin(a.lat * RAD) * Math.sin(b.lat * RAD) + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos((b.lon - a.lon) * RAD);
    return Math.acos(Math.min(1, Math.max(-1, c))) / RAD;
  };

  // Flights go one at a time: each waits for the one before it to land.
  let landed = -Infinity;
  const arcs = visual.links.map((l) => {
    const a = places[l.from], b = places[l.to];
    const arc = { ...l, points: earth.along(a, b, l.fly ? 60 : 24), node: svg(links, "path", { stroke: colour.highlight, "stroke-width": 4 }) };
    if (!l.fly) return arc;
    // The flight takes off as the destination is named (in place of the turn to it), for its own
    // seconds or a time that grows with the distance, and rises higher the farther it goes.
    const seconds = l.seconds ?? Math.min(7, Math.max(2.5, 1.6 + apart(a, b) / 18));
    const start = Math.max(when[l.to] - 0.8, landed + 0.3);
    landed = start + seconds;
    arc.flight = { start, end: start + seconds, lift: 0.05 + 0.1 * Math.min(1, apart(a, b) / 60) };
    arc.node.setAttribute("stroke-dasharray", "2 14");
    arc.node.setAttribute("stroke-width", 5);
    arc.shadow = svg(links, "ellipse", { fill: "rgba(0, 0, 0, 0.45)" });
    arc.plane = svg(earth.over, "g");
    // An airliner seen from above, nose along +x.
    svg(arc.plane, "path", {
      d: "M31 0 C31 -2.6 27 -3.6 22 -3.6 L6 -3.6 L-7 -24 L-13 -24 L-5 -3.6 L-19 -3.6 L-25 -12 L-30 -12 L-26 0 L-30 12 L-25 12 L-19 3.6 L-5 3.6 L-13 24 L-7 24 L6 3.6 L22 3.6 C27 3.6 31 2.6 31 0 Z",
      fill: colour.paper, stroke: "#0b1622", "stroke-width": 2.2, "stroke-linejoin": "round",
    });
    return arc;
  });
  const flights = arcs.filter((a) => a.flight);

  // Places close together are shown close up: the globe grows until the farthest pair spans about
  // a third of the frame (never past 3 times), easing in over the opening. Under the type, a
  // shadow keeps the heading readable over the land.
  const span = Math.max(1, ...places.flatMap((a, i) => places.slice(i + 1).map((b) => apart(a, b))));
  const magnify = Math.min(3, Math.max(1, 97 / span));
  const scrim = el(stage, "scrim");
  Object.assign(scrim.style, { left: "0px", top: "0px", width: "1100px", height: "1080px", pointerEvents: "none", zIndex: 4, background: "linear-gradient(90deg, rgba(8,14,22,0.92) 0%, rgba(8,14,22,0.7) 55%, rgba(8,14,22,0) 100%)" });
  const head = stage.querySelector(".h1")?.parentElement;
  if (head) head.style.zIndex = 5;

  const marks = svg(earth.over, "g");
  const dots = places.map(() => ({ dot: svg(marks, "circle", { fill: colour.signal, stroke: colour.paper, "stroke-width": 3 }), ring: svg(marks, "circle", { fill: "none", stroke: colour.signal, "stroke-width": 3 }) }));
  const labels = places.map((p) => {
    const l = place(el(stage, "label", p.label), { color: "var(--paper)", fontSize: "26px", whiteSpace: "nowrap", textShadow: "0 2px 6px #000" });
    l.dataset.text = p.label;
    return l;
  });

  /** A point above the surface: h is the height as a share of the radius. */
  const lifted = (lon, lat, h) => {
    const p = earth.project(lon, lat);
    const x = CX + (p.x - CX) * (1 + h), y = CY + (p.y - CY) * (1 + h);
    // Behind the globe only while it is both on the far side and inside the disc.
    const hidden = p.z < 0 && Math.hypot(x - CX, y - CY) < earth.radius();
    return { x, y, hidden, ground: p };
  };
  /** Where along its path a flight is: [lon, lat] between two of its points. */
  const point = (pts, s) => {
    const f = clamp(s) * (pts.length - 1), k = Math.min(pts.length - 2, Math.floor(f)), u = f - k;
    const [a, b] = [pts[k], pts[k + 1]];
    const dl = ((b[0] - a[0] + 540) % 360) - 180;
    return [a[0] + dl * u, a[1] + (b[1] - a[1]) * u];
  };
  const height = (f, s) => f.lift * Math.sin(Math.PI * clamp(s));

  /** The camera between places: it turns to each as it is named. */
  function stops(t) {
    let i = 0;
    while (i < places.length - 1 && t >= when[i + 1] - 0.8) i++;
    const prev = Math.max(0, i - 1);
    const turn = i === 0 ? 1 : ease.inOut(clamp((t - (when[i] - 0.8)) / 1.6));
    const from = i === 0 ? places[0] : places[prev];
    const delta = ((places[i].lon - from.lon + 540) % 360) - 180;
    return [from.lon + delta * turn, from.lat + (places[i].lat - from.lat) * turn];
  }

  on((t) => {
    const k = 1 + (magnify - 1) * ease.inOut(clamp((t - 0.3) / 2));
    earth.zoom(k);
    scrim.style.opacity = magnify > 1.3 ? clamp((k - 1) / 0.6) : 0;
    let [lon, lat] = stops(t);
    // A flight in the air takes the camera with it, easing over from where the camera was.
    const flying = flights.find((f) => t >= f.flight.start && t <= f.flight.end);
    if (flying) {
      const { start, end } = flying.flight;
      const [plon, plat] = point(flying.points, ease.inOut((t - start) / (end - start)));
      const [blon, blat] = stops(start - 1e-3);
      const w = ease.inOut(clamp((t - start) / 0.9));
      lon = blon + ((((plon - blon + 540) % 360) - 180) * w);
      lat = blat + (plat - blat) * w;
    }
    // Close up, the camera sits right over the places and the drift slows with the magnification.
    const near = clamp((k - 1) / 2);
    earth.turn(lon + (spin * t) / k - 8 / k, lat * (0.5 + 0.5 * near) + 8 * (1 - near));
    earth.draw();

    arcs.forEach((a) => {
      if (!a.flight) {
        const p = ease.inOut(clamp((t - (Math.max(when[a.from], when[a.to]) - 0.2)) / 1.4));
        a.node.setAttribute("d", earth.path(a.points.slice(0, Math.max(2, Math.round(p * a.points.length)))));
        a.node.style.opacity = p > 0 ? 0.95 : 0;
        return;
      }
      const f = a.flight;
      const s = ease.inOut(clamp((t - f.start) / (f.end - f.start)));
      const shown = t >= f.start;
      // The trail: the raised path behind the plane, broken where the globe hides it.
      let d = "", pen = false;
      const n = Math.max(1, Math.round(s * (a.points.length - 1)));
      for (let k = 0; k <= n; k++) {
        const q = k / (a.points.length - 1);
        const [plon, plat] = k === n ? point(a.points, s) : a.points[k];
        const p = lifted(plon, plat, height(f, k === n ? s : q));
        if (p.hidden) { pen = false; continue; }
        d += `${pen ? "L" : "M"}${p.x.toFixed(1)} ${p.y.toFixed(1)} `;
        pen = true;
      }
      a.node.setAttribute("d", d);
      a.node.style.opacity = shown ? 0.95 : 0;
      // The plane, heading along its path, larger the higher it flies; gone once it has landed.
      const [plon, plat] = point(a.points, s);
      const [nlon, nlat] = point(a.points, Math.min(1, s + 0.01));
      const here = lifted(plon, plat, height(f, s));
      const next = lifted(nlon, nlat, height(f, Math.min(1, s + 0.01)));
      const heading = (Math.atan2(next.y - here.y, next.x - here.x) * 180) / Math.PI;
      const size = (1.5 + 6 * height(f, s)) * Math.sqrt(earth.radius() / R);
      const landed = clamp((t - f.end) / 0.5);
      const visible = shown && !here.hidden && landed < 1;
      a.plane.setAttribute("transform", `translate(${here.x.toFixed(1)} ${here.y.toFixed(1)}) rotate(${heading.toFixed(1)}) scale(${size.toFixed(3)})`);
      a.plane.style.opacity = visible ? 1 - landed : 0;
      const g = here.ground;
      a.shadow.setAttribute("cx", g.x.toFixed(1));
      a.shadow.setAttribute("cy", g.y.toFixed(1));
      a.shadow.setAttribute("rx", (22 * size * Math.max(0.3, g.z)).toFixed(1));
      a.shadow.setAttribute("ry", (9 * size * Math.max(0.3, g.z)).toFixed(1));
      a.shadow.style.opacity = visible && g.z > 0 ? 0.8 * (1 - landed) : 0;
    });

    // Labels already placed this frame, so a neighbour's label steps down instead of overlapping.
    const taken = [];
    dots.forEach(({ dot, ring }, m) => {
      const pr = earth.project(places[m].lon, places[m].lat);
      // The destination of a flight lights up as the plane lands.
      const landing = flights.find((f) => f.to === m);
      const lit = landing ? Math.max(when[m], landing.flight.end - 0.2) : when[m];
      const s = clamp((t - lit) / 0.4), pulse = clamp((t - lit) / 1.2);
      const show = pr.z > 0.05 && s > 0;
      for (const [node, r] of [[dot, 10 * s], [ring, 10 + 44 * pulse]]) {
        node.setAttribute("cx", pr.x); node.setAttribute("cy", pr.y); node.setAttribute("r", r);
        node.style.opacity = show ? (node === ring ? 1 - pulse : 1) : 0;
      }
      const w = places[m].label.length * 16 + 10;
      let top = pr.y - 38;
      if (show) {
        while (taken.some((r) => pr.x + 22 < r.x + r.w && r.x < pr.x + 22 + w && Math.abs(top - r.top) < 32)) top += 34;
        taken.push({ x: pr.x + 22, w, top });
      }
      labels[m].style.left = `${pr.x + 22}px`;
      labels[m].style.top = `${top}px`;
      labels[m].style.opacity = show ? s : 0;
    });
  });
  footnote(visual.source);
};

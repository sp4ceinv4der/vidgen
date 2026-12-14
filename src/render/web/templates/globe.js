window.TEMPLATES.globe = (T) => {
  const { visual, stage, el, svg, place, at, enter, fit, header, footnote, on, ease, colour, clamp } = T;
  stage.classList.add("dark");
  fit(header(visual, { width: 800 }).querySelector(".h1"), 300, 44);

  const earth = window.EARTH(T, { cx: 1290, cy: 545, r: 450, relief: visual.relief?.file });
  const places = visual.places;
  const when = places.map((p) => at(p.cue));
  const links = svg(earth.over, "g", { fill: "none", "stroke-linecap": "round" });
  const arcs = visual.links.map((l) => ({ ...l, points: earth.along(places[l.from], places[l.to]), node: svg(links, "path", { stroke: colour.highlight, "stroke-width": 4 }) }));
  const marks = svg(earth.over, "g");
  const dots = places.map(() => ({ dot: svg(marks, "circle", { fill: colour.signal, stroke: colour.paper, "stroke-width": 3 }), ring: svg(marks, "circle", { fill: "none", stroke: colour.signal, "stroke-width": 3 }) }));
  const labels = places.map((p) => {
    const l = place(el(stage, "label", p.label), { color: "var(--paper)", fontSize: "26px", whiteSpace: "nowrap", textShadow: "0 2px 6px #000" });
    l.dataset.text = p.label;
    return l;
  });

  on((t) => {
    // The globe turns to each place as it is named.
    let i = 0;
    while (i < places.length - 1 && t >= when[i + 1] - 0.8) i++;
    const prev = Math.max(0, i - 1);
    const turn = i === 0 ? 1 : ease.inOut(clamp((t - (when[i] - 0.8)) / 1.6));
    const from = i === 0 ? places[0] : places[prev];
    const delta = ((places[i].lon - from.lon + 540) % 360) - 180;
    earth.turn(from.lon + delta * turn - 8, (from.lat + (places[i].lat - from.lat) * turn) * 0.5 + 8);
    earth.draw();
    arcs.forEach((a) => {
      const p = ease.inOut(clamp((t - (Math.max(when[a.from], when[a.to]) - 0.2)) / 1.4));
      a.node.setAttribute("d", earth.path(a.points.slice(0, Math.max(2, Math.round(p * a.points.length)))));
      a.node.style.opacity = p > 0 ? 0.95 : 0;
    });
    dots.forEach(({ dot, ring }, m) => {
      const pr = earth.project(places[m].lon, places[m].lat);
      const s = clamp((t - when[m]) / 0.4), pulse = clamp((t - when[m]) / 1.2);
      const show = pr.z > 0.05 && s > 0;
      for (const [node, r] of [[dot, 10 * s], [ring, 10 + 44 * pulse]]) {
        node.setAttribute("cx", pr.x); node.setAttribute("cy", pr.y); node.setAttribute("r", r);
        node.style.opacity = show ? (node === ring ? 1 - pulse : 1) : 0;
      }
      labels[m].style.left = `${pr.x + 22}px`;
      labels[m].style.top = `${pr.y - 38}px`;
      labels[m].style.opacity = show ? s : 0;
    });
  });
  footnote(visual.source);
};

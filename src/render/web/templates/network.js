window.TEMPLATES.network = (T) => {
  const { visual, stage, el, svg, place, at, enter, fit, header, footnote, on, ease, colour, clamp } = T;
  stage.classList.add("dark");
  fit(header(visual, { width: 780 }).querySelector(".h1"), 300, 44);

  const earth = window.EARTH(T, { cx: 1400, cy: 560, r: 480 });
  // Own seeded generator: the layout must be the same on every frame and every render.
  let seed = 11;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  // Where people connected first and where they came later: generic hubs, not claims about any year.
  const HUBS = [[-118, 34], [-122, 37.5], [-71, 42.4], [-74, 40.7], [0, 51.5], [8.7, 50], [2.3, 48.9], [37.6, 55.8], [77.6, 13], [72.9, 19],
    [116.4, 39.9], [121.5, 31.2], [139.7, 35.7], [127, 37.6], [103.8, 1.4], [151.2, -33.9], [-46.6, -23.5], [-99, 19.4], [3.4, 6.5], [31.2, 30], [28, -26.2], [29, 41], [-79.4, 43.7], [106.8, -6.2]];
  const N = 520;
  const nodes = [];
  for (let i = 0; i < N; i++) {
    const hub = Math.floor(rnd() * Math.min(HUBS.length, 3 + (i / N) * HUBS.length * 1.1));
    const spread = 2 + rnd() * 5;
    const lon = HUBS[hub][0] + (rnd() + rnd() + rnd() - 1.5) * spread * 2;
    const lat = Math.max(-80, Math.min(80, HUBS[hub][1] + (rnd() + rnd() + rnd() - 1.5) * spread * 1.3));
    const near = nodes.map((n, k) => (n.hub === hub ? k : -1)).filter((k) => k >= 0);
    const parent = i === 0 ? -1 : near.length && rnd() < 0.9 ? near[Math.floor(rnd() * near.length)] : Math.floor(Math.pow(rnd(), 2) * i);
    nodes.push({ lon, lat, hub, parent });
  }
  const edges = svg(earth.over, "g", { fill: "none", stroke: colour.highlight, "stroke-width": 1.5, "stroke-linecap": "round" });
  const links = nodes.map((n) => (n.parent < 0 ? null : { points: earth.along(nodes[n.parent], n, 6), node: svg(edges, "path") }));
  const dots = svg(earth.over, "g");
  const marks = nodes.map((n, i) => svg(dots, "circle", { fill: i % 11 === 0 ? colour.highlight : "#f3ecdc" }));

  const stages = visual.stages;
  const times = stages.map((s) => at(s.cue));
  const share = stages.map((s) => Math.pow(s.value / stages[stages.length - 1].value, 0.3));
  const big = place(el(stage, ""), { left: 120, top: 540, font: "900 112px Inter", letterSpacing: "-0.04em", color: "var(--highlight)" });
  const caption = place(el(stage, "label", ""), { left: 124, top: 690, width: 760, color: "var(--paper)", lineHeight: 1.3 });
  enter(big, 0.5);
  on((t) => {
    let i = 0;
    while (i < stages.length - 1 && t >= times[i + 1]) i++;
    const j = Math.min(i + 1, stages.length - 1);
    const p = i === j ? 0 : ease.inOut(clamp((t - times[i]) / 1.6));
    const value = stages[i].value + (stages[j].value - stages[i].value) * p;
    const fraction = t < times[0] ? 0 : (share[i] + (share[j] - share[i]) * p) * 0.92 + 0.08;
    const shown = N * fraction;
    earth.turn(-110 + t * 9, 24);
    earth.draw();
    nodes.forEach((n, m) => {
      const born = clamp(shown - m);
      const pr = earth.project(n.lon, n.lat);
      const mark = marks[m];
      mark.setAttribute("cx", pr.x); mark.setAttribute("cy", pr.y);
      mark.setAttribute("r", (m < 8 ? 9 : 4.2) * Math.max(0.4, pr.z));
      mark.style.opacity = pr.z > 0.05 ? born : 0;
      const link = links[m];
      if (link) {
        link.node.setAttribute("d", born > 0 ? earth.path(link.points) : "");
        link.node.style.opacity = born * 0.45;
      }
    });
    big.textContent = Math.round(value).toLocaleString("en-US");
    const label = stages[p > 0.5 ? j : i].label;
    caption.textContent = label;
    caption.dataset.text = label;
  });
  footnote(visual.source);
};

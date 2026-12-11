window.TEMPLATES.line = (T) => {
  const { visual, stage, el, svg, drawing, place, at, enter, fit, header, footnote, on, tween, ease, colour, duration, clamp } = T;
  T.sheet();
  fit(header(visual, { width: 1160 }).querySelector(".h1"), 137, 40);
  const unit = place(el(stage, "label", visual.unit), { left: 1360, top: 112, width: 440, textAlign: "right", color: "var(--ink-soft)" });
  unit.dataset.text = visual.unit;
  enter(unit, 0.6, { y: 0 });

  // "linear" shows the real shape of exponential growth, "log" makes each ×10 an equal step, and
  // "morph" starts linear and bends into log at a cue: the same data seen two ways.
  const L = 260, R = 1660, TOP = 380, BOTTOM = 870;
  const pts = visual.points;
  const x0 = Math.min(...pts.map((p) => p.x)), x1 = Math.max(...pts.map((p) => p.x));
  const vals = pts.map((p) => p.value);
  const hi = Math.max(...vals);
  const lo = Math.pow(10, Math.floor(Math.log10(Math.min(...vals))));
  const logTop = Math.pow(10, Math.ceil(Math.log10(hi)));
  const linTop = hi * 1.06;
  const sx = (x) => L + ((x - x0) / (x1 - x0)) * (R - L);
  const lin = (v) => BOTTOM - (v / linTop) * (BOTTOM - TOP);
  const logy = (v) => (v <= lo ? BOTTOM : BOTTOM - ((Math.log10(v) - Math.log10(lo)) / (Math.log10(logTop) - Math.log10(lo))) * (BOTTOM - TOP));
  const morphAt = visual.scale === "morph" && visual.morphCue !== undefined && Number.isFinite(at(visual.morphCue)) ? at(visual.morphCue) : Infinity;
  const mix = (t) => (visual.scale === "log" ? 1 : visual.scale === "linear" ? 0 : ease.inOut(clamp((t - morphAt) / 1.8)));
  const sy = (v, m) => lin(v) + (logy(v) - lin(v)) * m;
  const format = (v) => (v >= 1e9 ? `${+(v / 1e9).toFixed(1)}B` : v >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${+(v / 1e3).toFixed(1)}K` : `${v}`);
  const art = drawing();

  const linTicks = [], logTicks = [];
  for (let i = 0; i <= 5; i++) linTicks.push((Math.round(linTop / 5 / 1e8) * 1e8 || linTop / 5) * i);
  for (let v = lo; v <= logTop * 1.001; v *= 10) logTicks.push(v);
  const ticks = [...linTicks.map((v) => ({ v, kind: 0 })), ...logTicks.map((v) => ({ v, kind: 1 }))].map(({ v, kind }) => ({
    v, kind,
    line: svg(art, "line", { x1: L, x2: R, stroke: "rgba(23,24,28,0.16)", "stroke-width": 2 }),
    text: Object.assign(svg(art, "text", { x: L - 16, "text-anchor": "end", "font-family": "Inter", "font-weight": 700, "font-size": 24, fill: colour.inkSoft }), { textContent: format(Math.round(v)) }),
  }));
  const step = Math.max(1, Math.ceil((x1 - x0) / 7));
  for (let x = x0; x <= x1; x += step) {
    svg(art, "text", { x: sx(x), y: BOTTOM + 44, "text-anchor": "middle", "font-family": "Inter", "font-weight": 700, "font-size": 24, fill: colour.inkSoft }).textContent = x;
  }
  svg(art, "line", { x1: L, x2: R, y1: BOTTOM, y2: BOTTOM, stroke: colour.ink, "stroke-width": 4 });
  const tag = place(el(stage, "label", "log scale: each step is ×10"), { left: L, top: TOP - 52, color: "var(--ink-soft)", fontSize: "22px" });

  const area = svg(art, "path", { fill: colour.signal });
  const path = svg(art, "path", { fill: "none", stroke: colour.signal, "stroke-width": 10, "stroke-linecap": "round", "stroke-linejoin": "round", pathLength: 1, "stroke-dasharray": "1 1" });
  const head = svg(art, "circle", { r: 15, fill: colour.signal, stroke: colour.paper, "stroke-width": 5 });
  const drawLength = Math.max(2.5, Math.min(duration - 3, morphAt < Infinity ? morphAt - 1.6 : duration));
  const progress = tween(0.8, drawLength, ease.inOut);

  const notes = (visual.notes ?? []).map((note, i) => {
    const near = pts.reduce((a, b) => (Math.abs(b.x - note.x) < Math.abs(a.x - note.x) ? b : a));
    const box = place(el(stage, ""), { width: 380, textAlign: "center" });
    place(el(box, "label", format(near.value)), { left: 0, top: 0, width: 380, color: colour.signal, fontSize: "40px" });
    const text = place(el(box, "note", note.label), { left: 0, top: 54, width: 380 });
    text.dataset.text = note.label;
    enter(box, at(note.cue));
    return { near, note, box, above: i % 2 === 0, dot: svg(art, "circle", { r: 13, fill: colour.ink }), start: at(note.cue) };
  });

  on((t) => {
    const m = mix(t), p = progress(t);
    ticks.forEach((tick) => {
      const y = sy(tick.v, m);
      const weight = tick.kind === 0 ? 1 - m : m;
      tick.line.setAttribute("y1", y); tick.line.setAttribute("y2", y);
      tick.text.setAttribute("y", y + 8);
      tick.line.style.opacity = tick.text.style.opacity = weight;
    });
    tag.style.opacity = m * clamp((t - 0.8) / 0.4);
    const d = `M ${pts.map((q) => `${sx(q.x).toFixed(1)} ${sy(q.value, m).toFixed(1)}`).join(" L ")}`;
    path.setAttribute("d", d);
    path.setAttribute("stroke-dashoffset", 1 - p);
    area.setAttribute("d", `${d} L ${sx(x1)} ${BOTTOM} L ${sx(x0)} ${BOTTOM} Z`);
    area.setAttribute("opacity", 0.12 * p);
    const point = path.getPointAtLength(p * path.getTotalLength());
    head.setAttribute("cx", point.x); head.setAttribute("cy", point.y);
    head.style.opacity = p > 0 ? 1 : 0;
    notes.forEach((n) => {
      const px = sx(n.note.x), py = sy(n.near.value, m);
      n.dot.setAttribute("cx", px); n.dot.setAttribute("cy", py);
      n.dot.style.opacity = clamp((t - n.start) / 0.3);
      const below = py + 230 <= BOTTOM;
      n.box.style.left = `${Math.min(Math.max(below ? px + 10 : px - 190, 300), 1350)}px`;
      n.box.style.top = `${py + 230 > BOTTOM ? py - 190 : py + 60}px`;
    });
  });
  footnote(visual.source);
};

// Axonometric paper model. The top surfaces share the same projection, so the
// fastening holes stay on their guides throughout the lift, including on seeks.
window.TEMPLATES.cutaway = (T) => {
  const { visual: v, stage, colour: C, paper, drawing, svg, el, place, fit, on, at, duration, ease, clamp } = T;
  paper(stage, "graph");
  const art = drawing();
  const white = "#fffaf0";
  const rect = (g, x, y, width, height, fill, rx = 0) => svg(g, "rect", { x, y, width, height, fill, rx });
  const disk = (g, cx, cy, r, fill) => svg(g, "circle", { cx, cy, r, fill });
  const line = (g, d, stroke, width) => svg(g, "path", { d, fill: "none", stroke, "stroke-width": width });
  const holes = [[30, 30], [810, 30], [30, 380], [810, 380]];
  const guides = svg(art, "g", { "stroke-dasharray": "7 9" });
  const pins = holes.map(() => line(guides, "", C.inkSoft, 2));

  function slab(height, face, side, top) {
    const body = svg(art, "g");
    const profile = "M0 0L287 -164H1127V" + (height - 164) + "L840 " + height + "H0Z";
    svg(body, "path", { d: profile, transform: "translate(12 17)", fill: C.ink, opacity: 0.18 });
    svg(body, "path", { d: profile, stroke: white, "stroke-width": 12, "stroke-linejoin": "round", fill: white });
    rect(body, 0, 0, 840, height, face);
    const flank = svg(body, "g", { transform: "matrix(1 -0.57143 0 1 840 0)" });
    rect(flank, 0, 0, 287, height, side);
    const surface = svg(body, "g", { transform: "matrix(1 0 0.7 -0.4 0 0)" });
    rect(surface, 0, 0, 840, 410, top);
    for (const [x, y] of holes) {
      disk(surface, x, y, 14, white);
      disk(surface, x, y, 8, C.ink);
    }
    return { body, flank, surface };
  }

  // Recessed sockets and contact strips. Indicator lamps have their own timing.
  const base = slab(88, C.nightSoft, C.night, "#627681");
  // Recess the tray inside the lip and leave the corner mounts visible.
  rect(base.surface, 54, 50, 732, 310, C.nightSoft, 12);
  rect(base.surface, 54, 50, 732, 274, "#415768", 10);
  for (const x of [94, 700]) {
    for (let j = 0; j < 7; j++) rect(base.surface, x, 145 + 18 * j, 48, 7, C.nightSoft, 3);
  }
  for (const [x, y] of holes) {
    disk(base.surface, x, y, 19, C.night);
    disk(base.surface, x, y + 9, 19, "#ceaa6b");
    disk(base.surface, x, y + 9, 9, C.nightSoft);
  }
  const lamps = [];
  for (let i = 0; i < 8; i++) {
    const x = 40 + i * 83 + (i >= 4 ? 20 : 0);
    rect(base.body, x, 16, 74, 56, "#83939a", 4);
    rect(base.body, x + 5, 21, 64, 39, "#090f14", 2);
    rect(base.body, x + 24, 58, 26, 9, "#090f14");
    for (let j = 0; j < 8; j++) rect(base.body, x + 15 + j * 6, 22, 3, 11, "#d3ae6e");
    lamps.push(rect(base.body, x + 56, 63, 12, 5, C.highlight));
  }
  for (let i = 0; i < 16; i++) rect(base.flank, 30 + i * 15, 19, 6, 49, "#050e17", 3);
  disk(base.body, 772, 44, 10, C.highlight);
  disk(base.body, 772, 44, 5, white);

  const pcb = slab(14, "#104347", "#163e47", "#216968");
  const board = pcb.surface;
  // Etched copper, a central package, memory and terminal blocks.
  const traces = [];
  for (let i = 0; i < 8; i++) {
    const x = 78 + i * 83 + (i >= 4 ? 20 : 0);
    for (let j = -1; j <= 1; j++) {
      const a = x + j * 10;
      const b = 327 + i * 24 + j * 6;
      const d = "M" + a + " 72 V" + (90 + i * 5) + " L" + b + " " + (155 + i * 4) + " V224";
      line(board, d, "#cba568", 3);
      if (!j) {
        const pulse = line(board, d, C.highlight, 6);
        pulse.setAttribute("pathLength", 1);
        pulse.setAttribute("stroke-dasharray", "0.18 1");
        traces.push(pulse);
      }
    }
    rect(board, x - 30, 23, 60, 55, C.night, 3);
    rect(board, x - 30, 33, 60, 45, "#b8cac7", 3);
    for (let j = 0; j < 3; j++) rect(board, x - 20 + j * 15, 50, 9, 12, C.inkSoft);
  }
  for (const [x, y, w, h] of [[300, 216, 212, 132], [92, 260, 120, 58], [620, 254, 120, 58]]) {
    for (let k = 10; k < w; k += 12) rect(board, x + k, y - 12, 5, h + 24, "#d5bb7b");
    rect(board, x, y, w, h, C.night, 6);
    rect(board, x, y + 14, w, h - 12, "#384754", 5);
    disk(board, x + 14, y + 28, 5, white);
  }
  for (let i = 0; i < 12; i++) rect(board, 327 + i * 14, 251, 7, 76, "#96adb1");
  for (const x of [76, 258, 570, 774]) {
    for (const y of [195, 350]) {
      disk(board, x, y, 16, C.night);
      disk(board, x, y + 9, 16, C.paperDeep);
      line(board, "M" + (x - 9) + " " + (y + 9) + "h18", C.inkSoft, 3);
    }
  }

  const lid = slab(44, "#5a717c", "#3e5361", "#a7bbc1");
  for (const x of [90, 510]) {
    for (let i = 0; i < 16; i++) {
      rect(lid.surface, x + i * 15, 105, 8, 206, white, 4);
      rect(lid.surface, x + i * 15, 112, 8, 199, C.nightSoft, 4);
    }
  }
  rect(lid.body, 0, 0, 840, 4, "#dce5e1");
  rect(lid.body, 36, 18, 108, 10, C.signal);

  const title = place(el(stage, "label", "Schematic"), { left: 120, top: 82, color: C.inkSoft });
  title.dataset.text = title.textContent;
  const parts = [
    { layer: lid.body, name: v.cover, closed: 570, open: 320, anchor: [950, -90] },
    { layer: pcb.body, name: v.board, closed: 600, open: 606, anchor: [902, -88] },
    { layer: base.body, name: v.ports, closed: 614, open: 876, anchor: [682, 43] },
  ];
  const leaders = parts.map(({ name, anchor: [x, y], open }) => {
    const top = open + y;
    const rule = svg(art, "g");
    line(rule, "M" + (168 + x) + " " + top + "H1350", white, 8);
    line(rule, "M" + (168 + x) + " " + top + "H1350", C.ink, 3);
    disk(rule, 168 + x, top, 13, white);
    disk(rule, 168 + x, top, 9, C.signal);
    const label = place(el(stage, "", name), {
      left: 1370, top, width: 440,
      font: "700 42px/1.1 Inter", overflowWrap: "anywhere",
    });
    label.dataset.text = name;
    fit(label, 104);
    return { rule, label };
  });

  const start = v.cue === undefined ? duration * 0.1 : at(v.cue);
  on((t) => {
    const p = clamp((t - start) / Math.max(0.1, duration - start));
    const lift = ease.inOut(p / 0.42);
    const lower = ease.inOut((p - 0.08) / 0.42);
    const shift = 220 * (1 - lift);
    const heights = parts.map(({ layer, closed, open }, i) => {
      const y = closed + (open - closed) * (i === 2 ? lower : lift);
      layer.setAttribute("transform", "translate(" + (168 + shift) + " " + y + ")");
      return y;
    });
    guides.setAttribute("opacity", 0.62 * lower);
    pins.forEach((pin, i) => {
      const [x, y] = holes[i];
      pin.setAttribute("d", "M" + (168 + shift + x + y * 0.7) + " " + (heights[0] - 0.4 * y) + "v" + (heights[2] - heights[0]));
    });
    leaders.forEach(({ rule, label }, i) => {
      const a = ease.inOut((p - 0.41 - i * 0.14) / 0.12);
      rule.setAttribute("opacity", a);
      label.style.opacity = a;
      label.style.transform = "translate(" + (22 * (1 - a)) + "px, -50%)";
    });
    traces.forEach((trace, i) => {
      const phase = (t * 0.72 + i * 0.18) % 1.18;
      trace.setAttribute("stroke-dashoffset", 0.18 - phase);
      lamps[i].setAttribute("opacity", phase < 0.4 ? 1 : 0.22);
    });
  });
};

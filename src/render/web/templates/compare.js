window.TEMPLATES.compare = (T) => {
  const { visual, stage, el, drawing, svg, place, at, enter, count, fit, header, footnote, on, tween, colour, ease } = T;
  // The columns start at 296: a long heading shrinks to end above them instead of running into them.
  fit(header(visual, { width: 1160 }).querySelector(".h1"), 137, 40);
  const unit = place(el(stage, "label", visual.unit), { left: 1360, top: 112, width: 440, textAlign: "right", color: "var(--ink-soft)" });
  unit.dataset.text = visual.unit;
  enter(unit, 0.6, { y: 0 });
  const art = drawing();
  const rule = place(el(stage, ""), { left: 958, top: 340, width: 4, height: 650, background: "var(--paper-deep)" });
  enter(rule, 0.5, { y: 0 });
  const COLUMNS = 10;
  visual.sides.forEach((side, s) => {
    const left = s === 0 ? 120 : 1060;
    const fill = s === 0 ? colour.muted : colour.signal;
    const head = place(el(stage, "column-head"), { left, top: 296 });
    const number = el(head, "number");
    number.style.color = fill;
    count(number, side.value, at(side.cue), 1.8);
    el(head, "label", side.label).dataset.text = side.label;
    enter(head, at(side.cue));
    for (let i = 0; i < side.value; i++) {
      const x = left + (i % COLUMNS) * 74;
      const y = 540 + Math.floor(i / COLUMNS) * 43;
      const ship = svg(art, "path", { d: "M 0 12 L 62 12 L 52 26 L 8 26 Z M 14 11 L 14 3 L 30 3 L 30 11 Z M 38 11 L 38 6 L 48 6 L 48 11 Z", fill });
      const p = tween(at(side.cue) + (i / side.value) * 1.8, 0.35, ease.out);
      on((t) => {
        ship.style.opacity = p(t);
        ship.setAttribute("transform", `translate(${x - (1 - p(t)) * 24} ${y}) scale(1.08)`);
      });
    }
  });
  footnote(visual.source);
};

window.TEMPLATES.counter = (T) => {
  const { visual, stage, el, drawing, svg, place, at, enter, count, fit, footnote, on, tween, colour, ease } = T;
  stage.classList.add("dark");
  const start = visual.cue === undefined ? 0.5 : at(visual.cue);
  const box = el(stage, "counter");
  el(box, "kicker", visual.kicker).dataset.text = visual.kicker;
  if (visual.prefix) place(el(box, "h2", visual.prefix), { marginTop: 60 }).dataset.text = visual.prefix;
  fit(count(el(box, "number"), visual.value, start, 3), 260, 100);
  place(el(box, "h2", visual.label), { marginTop: 12 }).dataset.text = visual.label;
  place(el(box, "label", visual.iconLabel), { marginTop: 56, color: "var(--mist)" }).dataset.text = visual.iconLabel;
  enter(box, 0.3);

  const icons = Math.min(400, Math.round(visual.value / visual.perIcon));
  const columns = Math.ceil(Math.sqrt(icons * 0.75));
  const rows = Math.ceil(icons / columns);
  const cell = { x: Math.min(76, 780 / columns), y: Math.min(60, 860 / rows) };
  const origin = { x: 1800 - columns * cell.x, y: (1080 - rows * cell.y) / 2 };
  const art = drawing();
  const scale = (cell.x * 0.82) / 62;
  for (let i = 0; i < icons; i++) {
    const x = origin.x + (i % columns) * cell.x;
    const y = origin.y + Math.floor(i / columns) * cell.y;
    const ship = svg(art, "path", {
      d: "M 0 12 L 62 12 L 52 26 L 8 26 Z M 14 11 L 14 3 L 30 3 L 30 11 Z M 38 11 L 38 6 L 48 6 L 48 11 Z",
      fill: colour.oceanLight, transform: `translate(${x} ${y}) scale(${scale})`,
    });
    // Icons appear in step with the number.
    const p = tween(start + ease.inOut((i + 1) / icons) * 2.7, 0.25);
    on((t) => (ship.style.opacity = 0.12 + 0.88 * p(t)));
  }
  footnote(visual.source);
};

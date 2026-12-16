// Timed rows. Leave future cells empty so the picture never asserts a temporary value.
window.TEMPLATES.ledger = (T) => {
  const { visual: v, stage, el, place, enter, at, duration, fit, tween, on, colour: C, footnote } = T;
  const board = v.look === "board";
  if (board) stage.classList.add("dark");
  const ink = board ? C.paper : C.ink;
  const accent = board ? C.highlight : C.signal;
  const box = (left, top, width, height, background) =>
    place(el(stage, ""), { left, top, width, height, background });
  const text = (value, left, top, width, height, font, color) => {
    const node = place(el(stage, "", value), { left, top, width, font, color, whiteSpace: "nowrap" });
    node.dataset.text = value;
    return fit(node, height, 24);
  };
  box(120, 91, 68, 14, accent);
  enter(text(v.heading, 120, 134, 1680, 105, board ? "900 76px/1.1 Inter" : "900 84px/1.1 DocSerif", ink), 0.1);
  const step = Math.min(208, 624 / v.rows.length);
  const y0 = 604 - step * v.rows.length / 2;
  v.rows.forEach(({ label, detail, cue }, i) => {
    const y = y0 + step * i;
    const start = cue === undefined ? 0.45 + (duration * 0.76 * i) / v.rows.length : at(cue);
    const p = tween(start, 0.55);
    const mid = y + step / 2;
    if (board) {
      const cell = box(120, y, 1680, step - 12, C.nightSoft);
      cell.style.borderRadius = "12px";
      box(688, y, 6, step - 12, C.night);
      for (const x of [135, 669, 705, 1773]) box(x, mid - 18, 12, 24, C.night);
    } else {
      box(120, y, 1680, 2, C.landLine);
      if (i === v.rows.length - 1) box(120, y + step, 1680, 2, C.landLine);
    }
    const key = text(label, 166, mid - 30, 480, 60, "700 42px/1.15 Inter", board ? C.mist : C.inkSoft);
    enter(key, start, { y: 12 });
    const mark = box(740, mid + 16, 0, 17, C.highlight);
    const fact = text(detail, 740, mid - 40, 1010, 80, board ? "700 58px/1.16 Inter" : "600 60px/1.16 DocSerif", board ? accent : ink);
    fact.style.width = "max-content";
    fact.style.maxWidth = "1010px";
    if (board) box(126, mid - 7, 1668, 3, "rgba(0,0,0,0.32)");
    on((t) => {
      const response = p(t - 0.23);
      fact.style.opacity = Math.min(1, response * 2);
      fact.style.transform = board
        ? "perspective(650px) rotateX(" + (-88 * (1 - response)) + "deg)"
        : "translateX(" + (26 * (1 - response)) + "px)";
      if (!board) mark.style.width = (fact.offsetWidth * p(t - 0.55)) + "px";
    });
  });
  footnote(v.source);
};

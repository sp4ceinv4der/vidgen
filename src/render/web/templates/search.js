window.TEMPLATES.search = (T) => {
  const { visual, stage, el, svg, drawing, place, at, enter, header, footnote, on, tween, ease, colour, clamp } = T;
  T.sheet();
  header({ kicker: visual.kicker }, { width: 1300 });
  // A generic search box: never a real company's interface or logo.
  const box = place(el(stage, ""), { left: 260, top: 200, width: 1400, height: 120, background: "#fffdf7", borderRadius: "60px", boxShadow: "0 10px 0 rgba(23,24,28,0.18), 0 0 0 5px #17181c" });
  const art = drawing(box);
  art.style.left = "0"; art.style.top = "0";
  svg(art, "circle", { cx: 84, cy: 58, r: 20, fill: "none", stroke: colour.ink, "stroke-width": 7 });
  svg(art, "line", { x1: 99, y1: 73, x2: 118, y2: 94, stroke: colour.ink, "stroke-width": 7, "stroke-linecap": "round" });
  const query = place(el(box, ""), { left: 150, top: 26, font: "600 58px Inter", color: "var(--ink)", whiteSpace: "pre" });
  const caret = place(el(box, ""), { top: 30, width: 4, height: 62, background: colour.signal });
  const typed = tween(0.5, Math.max(0.8, visual.query.length * 0.07), ease.linear);
  const measure = el(box, "");
  Object.assign(measure.style, { font: "600 58px Inter", visibility: "hidden", whiteSpace: "pre" });
  enter(box, 0.2);
  on((t) => {
    const n = Math.round(typed(t) * visual.query.length);
    query.textContent = visual.query.slice(0, n);
    measure.textContent = visual.query.slice(0, n);
    caret.style.left = `${152 + measure.offsetWidth}px`;
    caret.style.opacity = Math.floor(t * 2.2) % 2 === 0 || n < visual.query.length ? 1 : 0;
  });
  const after = 0.5 + Math.max(0.8, visual.query.length * 0.07) + 0.2;
  visual.results.forEach((r, i) => {
    // Each result is a card with a hard shadow; the one the story is about is yellow and tilted.
    const card = place(el(stage, ""), {
      left: 280, top: 380 + i * 150, width: 1360, height: 128, borderRadius: "14px", border: "4px solid var(--ink)",
      background: r.highlight ? "var(--highlight)" : "#fffdf7", boxShadow: "8px 10px 0 rgba(23,24,28,0.85)",
      transform: r.highlight ? "rotate(-0.6deg)" : "none",
    });
    const url = place(el(card, "label", r.site), { left: 30, top: 12, color: "var(--ink)", fontSize: "22px" });
    const title = place(el(card, ""), { left: 30, top: 38, font: "900 40px DocSerif, serif", color: r.highlight ? "var(--ink)" : "#12358a", whiteSpace: "nowrap" });
    title.textContent = r.title;
    const snippet = place(el(card, ""), { left: 30, top: 88, font: "600 26px Inter", color: "#2c2a26", whiteSpace: "nowrap" });
    snippet.textContent = r.snippet;
    url.dataset.text = r.site; title.dataset.text = r.title; snippet.dataset.text = r.snippet;
    enter(card, Math.max(after + i * 0.2, r.cue === undefined ? 0 : at(r.cue)), { y: 30 });
    if (r.highlight) {
      const badge = place(el(card, ""), { right: 24, top: 30, font: "900 30px Inter", color: "var(--signal)", letterSpacing: "0.06em" });
      badge.textContent = "#1";
      badge.dataset.text = "#1";
    }
  });
  footnote(visual.source);
};

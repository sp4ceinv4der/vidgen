// A news clipping, report page or official statement lying on the desk. The camera moves down the
// sheet while a yellow highlighter sweeps over the key phrases, each on the sentence that speaks
// it. The page is generic type set from the script's own quoted words: no outlet's masthead, logo
// or layout. Where the highlights fall is measured from the laid-out text, once fonts have loaded.
window.TEMPLATES.clipping = (T) => {
  const { visual, stage, el, place, at, tween, ease, clamp, on, settle, enter, backdrop, push, tape, chip, between, colour } = T;
  backdrop();
  const layer = push(el(stage, "fill"), 0.025);
  const SW = 1100, TOP = 90;
  const camera = el(layer, "");
  place(camera, { left: 0, top: 0, width: 1920, height: 1080 });
  const sheet = place(el(camera, ""), { left: (1920 - SW) / 2, top: TOP, width: SW });
  Object.assign(sheet.style, {
    background: "#f4efe3",
    padding: "64px 72px 80px",
    boxSizing: "border-box",
    boxShadow: "0 22px 40px rgba(20,14,4,0.38), 0 2px 6px rgba(20,14,4,0.25)",
    color: colour.ink,
    borderRadius: "2px",
  });
  // The paper has faint horizontal fibres, so it does not read as a flat white box.
  sheet.style.backgroundImage = "repeating-linear-gradient(0deg, rgba(120,100,60,0.05) 0 1px, transparent 1px 5px)";
  // It lies straight, so the highlights measured from the text line up: no tilt, only a slide in.
  enter(sheet, 0.1, { y: 120 });
  tape(sheet, { left: 70, top: -18 }, between(-5, -2));
  tape(sheet, { right: 70, top: -18 }, between(2, 5));

  // Everything on the stage is positioned absolutely unless told otherwise; the page's text flows.
  const flow = (element) => ((element.style.position = "relative"), element);
  const head = flow(el(sheet, ""));
  Object.assign(head.style, {
    display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: "24px",
    borderBottom: "3px double #17181c", paddingBottom: "14px", marginBottom: "30px",
    font: "700 24px/1.2 Inter, sans-serif", letterSpacing: "0.12em", textTransform: "uppercase",
  });
  const source = flow(el(head, "", visual.source));
  source.dataset.text = visual.source;
  if (visual.date) {
    const date = flow(el(head, "", visual.date));
    date.dataset.text = visual.date;
    Object.assign(date.style, { color: colour.inkSoft, textTransform: "none", letterSpacing: "0.02em", fontWeight: "600" });
  }
  const headline = flow(el(sheet, "", visual.headline));
  headline.dataset.text = visual.headline;
  Object.assign(headline.style, { font: `900 ${visual.headline.length > 60 ? 52 : 64}px/1.08 DocSerif, serif`, letterSpacing: "-0.01em", marginBottom: "34px" });
  const paragraphs = visual.paragraphs.map((text) => {
    const p = flow(el(sheet, "", text));
    p.dataset.text = text;
    Object.assign(p.style, { font: "500 37px/1.5 DocSerif, serif", marginBottom: "26px", isolation: "isolate" });
    return p;
  });
  if (visual.kicker) {
    const strip = chip(stage, visual.kicker);
    place(strip, { left: 120, top: 90, zIndex: 5, fontSize: 26 });
    enter(strip, 0.5, { x: -50, y: 0 });
  }

  // Highlights are measured once the type is set: one marker bar per line the phrase runs over.
  const marks = [...visual.marks].sort((a, b) => a.cue - b.cue);
  const stops = [];
  settle(() => {
    const sheetBox = sheet.getBoundingClientRect();
    const k = sheetBox.width / sheet.offsetWidth || 1;
    const maxScroll = Math.max(0, TOP + sheet.offsetHeight - 1020);
    marks.forEach((mark) => {
      for (const p of paragraphs) {
        const node = p.firstChild;
        const from = node ? node.textContent.toLowerCase().indexOf(mark.text.toLowerCase()) : -1;
        if (from < 0) continue;
        const range = document.createRange();
        range.setStart(node, from);
        range.setEnd(node, from + mark.text.length);
        const own = p.getBoundingClientRect();
        const rects = [...range.getClientRects()].filter((r) => r.width > 4);
        const total = rects.reduce((sum, r) => sum + r.width, 0) || 1;
        const start = at(mark.cue, 0.15);
        let begun = start;
        rects.forEach((r, i) => {
          const length = Math.max(0.15, 0.9 * (r.width / total));
          const bar = el(p, "");
          const slant = i % 2 ? -0.4 : 0.4;
          Object.assign(bar.style, {
            position: "absolute", zIndex: "-1", left: `${(r.left - own.left) / k - 4}px`, top: `${(r.top - own.top) / k + r.height / k * 0.1}px`,
            width: `${r.width / k + 8}px`, height: `${(r.height / k) * 0.82}px`, background: colour.highlight, opacity: "0.92",
            transformOrigin: "0 50%", borderRadius: "3px",
          });
          const sweep = tween(begun, length, ease.inOut);
          on((t) => (bar.style.transform = `rotate(${slant}deg) scaleX(${sweep(t)})`));
          begun += length;
          if (i === 0) stops.push({ start, y: (r.top - sheetBox.top) / k + TOP + r.height / 2 / k });
        });
        return;
      }
    });
    // The camera goes to each highlight a moment before it is drawn, never past the sheet.
    const targets = stops.map((s) => ({ start: s.start - 0.4, to: clamp(Math.max(0, s.y - 470) / Math.max(1, maxScroll)) * maxScroll }));
    on((t) => {
      let y = 0;
      for (const target of targets) y += (target.to - y) * ease.inOut(clamp((t - target.start) / 1.3));
      camera.style.transform = `translateY(${-y}px)`;
    });
  });
};

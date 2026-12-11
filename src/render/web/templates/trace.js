// An overlay for footage: an orange marker line drawn round the one object in view, and an optional
// label kept in the emptiest corner. The outline comes from the footage itself, in frame units.
window.TEMPLATES.trace = (T) => {
  const { visual, stage, drawing, el, at, torn, chip, drop, tape, place, between, stroke } = T;
  document.documentElement.style.background = "transparent";
  document.body.style.background = "transparent";
  stage.style.background = "transparent";
  T.settle(() => stage.querySelector(".grain")?.remove());

  const start = at(visual.cue, 0.1);
  const art = drawing();
  const points = visual.outline.map(([x, y]) => [x * 1920, y * 1080]);
  points.push(points[0], points[1]);
  const orange = "#ff8a1f";
  // A pale halo under the line keeps it readable on dark and light footage alike.
  const halo = stroke(art, points, start, { color: "rgba(23,24,28,0.55)", width: 17, seconds: 1.5 });
  halo.setAttribute("stroke-opacity", "0.6");
  stroke(art, points, start, { color: orange, width: 9, seconds: 1.5 });

  if (visual.title) {
    const corner = visual.corner || "bottom-left";
    const right = corner.endsWith("right");
    const top = corner.startsWith("top");
    const block = place(el(stage, "overlay-block"), {
      [right ? "right" : "left"]: 120, [top ? "top" : "bottom"]: 120, display: "flex", flexDirection: "column", alignItems: right ? "flex-end" : "flex-start",
    });
    if (visual.kicker) {
      const strip = chip(block, visual.kicker);
      place(strip, { marginBottom: -14, zIndex: 3, fontSize: 24 });
      drop(strip, start + 0.9, { x: right ? 60 : -60, y: 0, tilt: right ? 1.4 : -1.4 });
    }
    const scrap = torn(block, "detail");
    place(scrap, { position: "relative", maxWidth: 1100 });
    place(el(scrap, "body", visual.title), { position: "relative", font: `900 ${visual.title.length > 34 ? 52 : 68}px/1.08 DocSerif, serif`, letterSpacing: "-0.01em" });
    if (visual.sub) place(el(scrap, "body", visual.sub), { position: "relative", font: "600 32px/1.3 Inter", marginTop: 8, color: "var(--ink-soft)" });
    tape(scrap, { right: 40, top: -16 }, between(2, 6));
    drop(scrap, start + 1, { x: right ? 90 : -90, y: 30, tilt: right ? 1.2 : -1.2 });
  }
};

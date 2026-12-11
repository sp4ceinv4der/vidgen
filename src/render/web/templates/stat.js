// An overlay for footage: one large figure on a torn scrap with a caption, on a transparent frame.
window.TEMPLATES.stat = (T) => {
  const { visual, stage, el, at, torn, chip, drop, tape, place, between, colour } = T;
  document.documentElement.style.background = "transparent";
  document.body.style.background = "transparent";
  stage.style.background = "transparent";
  // The film grain is laid over the whole frame after the template runs; over a transparent frame it
  // would draw grey noise across the video, so it is taken out again.
  T.settle(() => stage.querySelector(".grain")?.remove());

  const right = (visual.corner || "top-right").endsWith("right");
  const top = (visual.corner || "top-right").startsWith("top");
  const start = at(visual.cue, 0.1);
  const block = place(el(stage, "overlay-block"), {
    [right ? "right" : "left"]: 120, [top ? "top" : "bottom"]: 130, display: "flex", flexDirection: "column", alignItems: right ? "flex-end" : "flex-start",
  });
  if (visual.kicker) {
    const strip = chip(block, visual.kicker);
    place(strip, { marginBottom: -14, zIndex: 3, fontSize: 24 });
    drop(strip, start, { x: right ? 60 : -60, y: 0, tilt: right ? 1.2 : -1.2 });
  }
  const scrap = torn(block, "detail");
  place(scrap, { position: "relative", maxWidth: 900, textAlign: "center" });
  const figure = el(scrap, "body", visual.figure);
  const size = visual.figure.length > 9 ? 104 : visual.figure.length > 6 ? 132 : 164;
  place(figure, { position: "relative", font: `900 ${size}px/1 Inter`, letterSpacing: "-0.04em", color: colour.signal });
  const caption = el(scrap, "body", visual.caption);
  place(caption, { position: "relative", font: "italic 600 38px/1.3 DocSerif, serif", marginTop: 10 });
  tape(scrap, { right: 50, top: -16 }, between(2, 6));
  drop(scrap, start + 0.1, { x: right ? 90 : -90, y: -20, tilt: right ? 1.6 : -1.6 });
};

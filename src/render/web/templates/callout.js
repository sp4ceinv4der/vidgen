// An overlay for footage: a torn label that drops onto a transparent frame, with a kicker strip
// above and a line under the name. The frame is transparent, so only the label shows over the video.
window.TEMPLATES.callout = (T) => {
  const { visual, stage, el, at, torn, chip, drop, tape, place, between } = T;
  document.documentElement.style.background = "transparent";
  document.body.style.background = "transparent";
  stage.style.background = "transparent";
  // The film grain is laid over the whole frame after the template runs; over a transparent frame it
  // would draw grey noise across the video, so it is taken out again.
  T.settle(() => stage.querySelector(".grain")?.remove());

  const right = (visual.corner || "bottom-left").endsWith("right");
  const top = (visual.corner || "bottom-left").startsWith("top");
  const start = at(visual.cue, 0.1);
  const block = place(el(stage, "overlay-block"), {
    [right ? "right" : "left"]: 120, [top ? "top" : "bottom"]: 120, display: "flex", flexDirection: "column", alignItems: right ? "flex-end" : "flex-start", gap: 0,
  });
  if (visual.kicker) {
    const strip = chip(block, visual.kicker);
    place(strip, { marginBottom: -14, zIndex: 3, fontSize: 24 });
    drop(strip, start, { x: right ? 60 : -60, y: 0, tilt: right ? 1.4 : -1.4 });
  }
  const scrap = torn(block, "detail");
  place(scrap, { position: "relative", maxWidth: 1100 });
  const title = el(scrap, "body", visual.title);
  place(title, { position: "relative", font: `900 ${visual.title.length > 34 ? 52 : 68}px/1.08 DocSerif, serif`, letterSpacing: "-0.01em" });
  if (visual.sub) {
    const sub = el(scrap, "body", visual.sub);
    place(sub, { position: "relative", font: "600 32px/1.3 Inter", marginTop: 8, color: "var(--ink-soft)" });
  }
  tape(scrap, { right: 40, top: -16 }, between(2, 6));
  drop(scrap, start + 0.1, { x: right ? 90 : -90, y: 30, tilt: right ? 1.2 : -1.2 });
};

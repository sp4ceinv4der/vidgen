// An overlay for footage that points at the one object in view, in one of four ways: a yellow
// marker fill over its shape, a red hand-drawn ring round it, an arrow from the label to it, or a
// pulsing marker on it. `outline` and `box` come from the footage (frame units, 0 to 1); an optional
// label sits in the emptiest corner. The frame is transparent: only the marks show over the video.
window.TEMPLATES.mark = (T) => {
  const { visual, stage, drawing, svg, el, at, torn, chip, drop, tape, place, between, on, tween, ease, circle, arrow } = T;
  const between3 = (v, low, high) => Math.min(high, Math.max(low, v));
  document.documentElement.style.background = "transparent";
  document.body.style.background = "transparent";
  stage.style.background = "transparent";
  T.settle(() => stage.querySelector(".grain")?.remove());

  const start = at(visual.cue, 0.1);
  const art = drawing();
  const [x0, y0, x1, y1] = [visual.box[0] * 1920, visual.box[1] * 1080, visual.box[2] * 1920, visual.box[3] * 1080];
  const box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  const centre = [x0 + box.w / 2, y0 + box.h / 2];
  const red = "#e8362b";
  const corner = visual.corner || "bottom-left";
  const right = corner.endsWith("right");
  const top = corner.startsWith("top");

  if (visual.style === "highlight") {
    const points = visual.outline.map(([x, y]) => `${(x * 1920).toFixed(1)},${(y * 1080).toFixed(1)}`).join(" ");
    const clipId = "wipe";
    const defs = svg(art, "defs");
    const clipPath = svg(defs, "clipPath", { id: clipId });
    const wipe = svg(clipPath, "rect", { x: x0 - 40, y: y0 - 40, width: 0, height: box.h + 80 });
    const group = svg(art, "g", { "clip-path": `url(#${clipId})` });
    svg(group, "polygon", { points, fill: "#ffd21f", "fill-opacity": 0.5, stroke: "#ffd21f", "stroke-width": 8, "stroke-linejoin": "round" });
    const swept = tween(start, 0.9, ease.inOut);
    on((t) => wipe.setAttribute("width", (box.w + 80) * swept(t)));
  }

  if (visual.style === "ring") {
    // Kept inside the frame: a ring that runs off the edge reads as a mistake.
    const w = Math.min(box.w * 1.15 + 50, 2 * Math.min(centre[0] - 40, 1880 - centre[0]));
    const h = Math.min(box.h * 1.1 + 50, 2 * Math.min(centre[1] - 40, 1040 - centre[1]));
    const cx = centre[0], cy = centre[1];
    const fill = svg(art, "ellipse", { cx, cy, rx: w / 2, ry: h / 2, fill: red, "fill-opacity": 0 });
    const shown = tween(start + 0.6, 0.6);
    on((t) => fill.setAttribute("fill-opacity", 0.16 * shown(t)));
    circle(art, { x: cx - w / 2, y: cy - h / 2, w, h }, start, { color: red, width: 11, seconds: 1.1 });
  }

  if (visual.style === "arrow") {
    // From the label's side of the frame to the nearest point of the object.
    // Starts at the inner end of the label, which is about 560 px wide and 110 px tall.
    const from = [right ? 1920 - 120 - 560 - 20 : 120 + 560 + 20, top ? 120 + 70 : 1080 - 120 - 60];
    const target = [between3(from[0], x0, x1), between3(from[1], y0, y1)];
    const away = Math.hypot(from[0] - target[0], from[1] - target[1]) || 1;
    const stop = [target[0] + ((from[0] - target[0]) / away) * 26, target[1] + ((from[1] - target[1]) / away) * 26];
    arrow(art, from, stop, start, { color: red, width: 12, seconds: 0.9, bend: (right === top ? -1 : 1) * 0.1 });
  }

  if (visual.style === "pulse") {
    const dot = svg(art, "circle", { cx: centre[0], cy: centre[1], r: 0, fill: red, stroke: "#fff", "stroke-width": 5 });
    const rings = [0, 1, 2].map(() => svg(art, "circle", { cx: centre[0], cy: centre[1], r: 0, fill: "none", stroke: red, "stroke-width": 8, opacity: 0 }));
    const popped = tween(start, 0.35, ease.out);
    const reach = Math.max(70, Math.min(170, Math.max(box.w, box.h) * 0.35));
    on((t) => {
      dot.setAttribute("r", 20 * popped(t));
      rings.forEach((ring, i) => {
        const phase = t < start ? 0 : (((t - start) / 1.8 + i / 3) % 1);
        ring.setAttribute("r", 20 + reach * phase);
        ring.setAttribute("opacity", t < start ? 0 : 0.9 * (1 - phase));
      });
    });
  }

  if (visual.title) {
    const block = place(el(stage, "overlay-block"), {
      [right ? "right" : "left"]: 120, [top ? "top" : "bottom"]: 120, display: "flex", flexDirection: "column", alignItems: right ? "flex-end" : "flex-start",
    });
    if (visual.kicker) {
      const strip = chip(block, visual.kicker);
      place(strip, { marginBottom: -14, zIndex: 3, fontSize: 24 });
      drop(strip, start + 0.5, { x: right ? 60 : -60, y: 0, tilt: right ? 1.4 : -1.4 });
    }
    const scrap = torn(block, "detail");
    place(scrap, { position: "relative", maxWidth: 1100 });
    place(el(scrap, "body", visual.title), { position: "relative", font: `900 ${visual.title.length > 34 ? 52 : 68}px/1.08 DocSerif, serif`, letterSpacing: "-0.01em" });
    if (visual.sub) place(el(scrap, "body", visual.sub), { position: "relative", font: "600 32px/1.3 Inter", marginTop: 8, color: "var(--ink-soft)" });
    tape(scrap, { right: 40, top: -16 }, between(2, 6));
    drop(scrap, start + 0.6, { x: right ? 90 : -90, y: 30, tilt: right ? 1.2 : -1.2 });
  }
};

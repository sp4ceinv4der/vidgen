// A piece of period hardware shown as a print on crumpled graph paper: the headline on yellow
// marker strips, the object halftoned on a coloured block, and its specifications typed out
// beside it. For computers, devices and documents of their time.
window.TEMPLATES.artifact = (T) => {
  const { visual, stage, el, svg, drawing, place, at, fit, on, tween, ease, colour, clamp, settle, duration } = T;
  const { paper, arrow, stroke, drop, random, between } = T;
  paper();
  const art = drawing();
  const ink = colour.ink;

  // Crop marks and register lines, as on a layout board.
  const [fx, fy] = [1010, 150];
  for (const [x1, y1, x2, y2] of [[fx, 0, fx, 1080], [fx + 880, 0, fx + 880, 1080], [0, fy, 1920, fy], [0, 930, 1920, 930]]) {
    const line = svg(art, "line", { x1, y1, x2, y2, stroke: "rgba(23,24,28,0.45)", "stroke-width": 2 });
    const p = tween(0.2, 0.9);
    on((t) => (line.style.opacity = p(t)));
  }

  // Headline: one yellow marker strip per line, wiped on from the left.
  const lines = visual.lines;
  const size = Math.max(...lines.map((l) => l.length)) > 15 ? 84 : 104;
  const strips = lines.map((text, i) => {
    const top = 215 + i * (size * 1.22 + 14);
    const strip = place(el(stage, ""), {
      left: 110 + (i % 2) * 30, top, padding: "0 20px", background: colour.highlight, font: `900 ${size}px/1.2 DocSerif, serif`,
      color: ink, whiteSpace: "nowrap", transform: `rotate(${[-0.8, 0.6, -0.4][i]}deg)`,
    });
    strip.textContent = text;
    strip.dataset.text = text;
    const wipe = tween(0.25 + i * 0.22, 0.5, ease.out);
    on((t) => (strip.style.clipPath = `inset(0 ${100 - 100 * wipe(t)}% 0 0)`));
    return { strip, top, size };
  });
  const kick = visual.kicker ? place(el(stage, "kicker", visual.kicker), { left: 114, top: 160 }) : null;
  if (kick) kick.dataset.text = visual.kicker;
  const endY = strips.at(-1).top + size * 1.22;

  // The object.
  const image = visual.picture;
  const [w, h] = T.scene.sizes[image.file];
  const AREA = { w: 840, h: 780, cx: 1450, cy: 545 };
  const k = Math.min(AREA.w / w, AREA.h / h);
  const iw = Math.round(w * k), ih = Math.round(h * k);
  const ix = AREA.cx - iw / 2, iy = AREA.cy - ih / 2 + 12;
  const BLOCK = { blue: "#3ba3dc", yellow: colour.highlight, coral: colour.signal, green: "#59b88a" }[visual.block];
  const pic = visual.start === undefined ? at(visual.cue, 0.1) : visual.start;
  const cutout = image.cutout;
  const pad = cutout ? { x: 0.07, y: 0.1, w: 0.86, h: 0.8 } : { x: 0.06, y: 0.06, w: 1, h: 1 };
  const block = place(el(stage, ""), cutout
    ? { left: ix + iw * pad.x, top: iy - ih * 0.04, width: iw * pad.w, height: ih * 0.88, background: BLOCK }
    : { left: ix + 30, top: iy + 30, width: iw, height: ih, background: BLOCK });
  const box = place(el(stage, ""), { left: ix, top: iy, width: iw, height: ih });
  if (!cutout) Object.assign(box.style, { boxShadow: "0 18px 30px rgba(20,16,8,0.35)", border: "10px solid #f7f2e6", boxSizing: "content-box", left: `${ix - 10}px`, top: `${iy - 10}px` });
  const img = document.createElement("img");
  img.src = T.scene.images[image.file];
  Object.assign(img.style, { display: "block", width: "100%", height: "100%" });
  box.appendChild(img);
  // Printed in halftone: grey, high contrast, with a dot screen over the object only.
  const screen = place(el(box, ""), { left: 0, top: 0, width: iw, height: ih });
  Object.assign(screen.style, {
    background: "radial-gradient(circle, rgba(20,18,14,0.5) 1.3px, transparent 1.9px) 0 0 / 5px 5px", mixBlendMode: "multiply",
    ...(cutout ? { maskImage: `url(${img.src})`, webkitMaskImage: `url(${img.src})`, maskSize: "100% 100%", webkitMaskSize: "100% 100%" } : {}),
  });
  settle(() => (img.style.filter = `grayscale(1) sepia(0.18) contrast(1.18) brightness(1.04)${cutout ? " drop-shadow(0 16px 18px rgba(0,0,0,0.4))" : ""}`));
  const rise = tween(pic, 0.8, ease.out);
  const grow = tween(pic - 0.15, 0.6, ease.out);
  on((t) => {
    block.style.opacity = clamp((t - pic + 0.15) / 0.15);
    block.style.clipPath = `inset(${100 - 100 * grow(t)}% 0 0 0)`;
    box.style.opacity = clamp((t - pic) / 0.2);
    box.style.transform = `translateY(${(1 - rise(t)) * 160}px) rotate(${(1 - rise(t)) * 3}deg)`;
  });

  // Specifications, typed out one after another.
  const specs = visual.specs ?? [];
  const rows = specs.map((spec, i) => {
    const row = place(el(stage, ""), { left: 118, top: Math.max(endY + 90, 560) + i * 58, font: "600 36px/1.2 Inter", color: ink, letterSpacing: "0.01em", whiteSpace: "nowrap" });
    row.dataset.text = spec.text;
    return { row, text: spec.text, start: at(spec.cue, 0.1) };
  });
  on((t) => {
    for (const { row, text, start } of rows) {
      const n = Math.round(clamp((t - start) / Math.max(0.5, text.length * 0.035)) * text.length);
      row.textContent = text.slice(0, n);
      row.style.opacity = n > 0 ? 1 : 0;
    }
  });
  if (specs.length) {
    // Underline stroke for the specs and an arrow from them to the object.
    const top = Math.max(endY + 90, 560);
    arrow(art, [560, top + specs.length * 58 + 8], [ix + iw * 0.12, iy + ih * 0.95], rows[0].start + 0.6, { color: ink, width: 6, bend: -0.28, seconds: 1 });
  }
  if (visual.year) {
    const year = place(el(stage, ""), { left: 1500, top: 78, font: "900 64px/1 DocSerif, serif", color: ink, padding: "0 14px", background: colour.highlight });
    year.textContent = visual.year;
    year.dataset.text = visual.year;
    const p = tween(0.6, 0.4);
    on((t) => (year.style.opacity = p(t)));
  }
  if (visual.credit) {
    // Credits live in the description; the picture itself carries no label.
  }
};

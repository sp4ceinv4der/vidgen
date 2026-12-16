// A company's logo, large on the paper page: the card drops in, a hand-drawn frame in the logo's
// own colour goes round it, and the name is printed on a torn strip under it.
window.TEMPLATES.brand = (T) => {
  const { visual, stage, el, drawing, place, at, fit, words, colour, backdrop, torn, chip, drop, stroke, push, between } = T;
  backdrop();
  const layer = push(el(stage, "fill"), 0.035);
  const start = at(visual.cue, 0.1);

  const W = 880, H = 470;
  const x = (1920 - W) / 2, y = 170;
  if (visual.kicker) drop(place(chip(layer, visual.kicker), { left: x, top: 52, fontSize: 30 }), 0.15, { x: -70, y: 0 });

  const card = place(el(layer, "logo-card"), { left: x, top: y, width: W, height: H, background: visual.card === "dark" ? "#1b1d22" : "#fffdf8", borderRadius: 6, boxShadow: "0 18px 50px rgba(0,0,0,0.3)" });
  const img = document.createElement("img");
  img.src = T.scene.images[visual.picture.file];
  Object.assign(img.style, { position: "absolute", left: "70px", top: "50px", width: `${W - 140}px`, height: `${H - 100}px`, objectFit: "contain" });
  card.appendChild(img);
  drop(card, start, { x: 0, y: -120, tilt: -1.4 });

  // The frame goes round the card a little loosely, and overshoots where it began.
  const art = drawing(layer);
  const PAD = 26;
  const l = x - PAD, r = x + W + PAD, t = y - PAD, b = y + H + PAD;
  const wobble = () => between(-5, 5);
  const points = [[l, t], [r, t], [r, b], [l, b], [l, t - 8], [r + 10, t - 3]].flatMap(([px, py], i, all) => {
    const next = all[i + 1];
    if (!next) return [];
    return Array.from({ length: 14 }, (_, k) => [px + ((next[0] - px) * k) / 14 + wobble(), py + ((next[1] - py) * k) / 14 + wobble()]);
  });
  points.push([r + 10, t - 3]);
  stroke(art, points, start + 0.5, { color: visual.frame, width: 12, seconds: 1.4 });

  const top = y + H + 70;
  let next = top;
  if (visual.showName) {
    const strip = place(torn(layer, "line"), { left: x - 20, top });
    const text = words(strip, "display", visual.name, { start: start + 1.3 });
    place(text, { fontSize: 96 });
    fit(text, W - 60, 48);
    drop(strip, start + 1.2, { x: -90, y: 20, tilt: -1 });
    next = top + 180;
  }
  // The line under the name wraps inside the card's width, so a long one never runs off the frame.
  if (visual.sub) {
    const line = place(chip(layer, visual.sub), { left: x - 20, top: next, fontSize: 30, maxWidth: W + 40 });
    line.style.whiteSpace = "normal";
    drop(line, start + 1.9, { x: -60, y: 0 });
  }
};

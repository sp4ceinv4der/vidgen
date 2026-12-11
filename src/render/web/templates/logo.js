// An overlay for footage: a company's logo on a white card, framed by hand in a colour taken from
// the logo, with the name under it. The frame is transparent beyond the card.
window.TEMPLATES.logo = (T) => {
  const { visual, stage, drawing, el, at, chip, drop, place, on, tween, ease, stroke, between } = T;
  document.documentElement.style.background = "transparent";
  document.body.style.background = "transparent";
  stage.style.background = "transparent";
  T.settle(() => stage.querySelector(".grain")?.remove());

  const start = at(visual.cue, 0.1);
  const corner = visual.corner || "top-right";
  const right = corner.endsWith("right");
  const top = corner.startsWith("top");
  const W = 520, H = 320, EDGE = 130, PAD = 16;
  const x = right ? 1920 - EDGE - W : EDGE;
  const y = top ? EDGE : 1080 - EDGE - H - (visual.name ? 70 : 0);

  const card = place(el(stage, "logo-card"), { left: x, top: y, width: W, height: H, background: "#fffdf8", borderRadius: 6, boxShadow: "0 14px 40px rgba(0,0,0,0.35)" });
  const img = document.createElement("img");
  img.src = T.scene.images[visual.picture.file];
  Object.assign(img.style, { position: "absolute", left: "40px", top: "30px", width: `${W - 80}px`, height: `${H - 60}px`, objectFit: "contain" });
  card.appendChild(img);
  drop(card, start, { x: right ? 80 : -80, y: 0, tilt: right ? 1.2 : -1.2 });

  // The frame goes round the card a little loosely, and overshoots where it began.
  const art = drawing();
  const l = x - PAD, r = x + W + PAD, t = y - PAD, b = y + H + PAD;
  const wobble = () => between(-4, 4);
  const points = [[l, t], [r, t], [r, b], [l, b], [l, t - 6], [r + 8, t - 2]].flatMap(([px, py], i, all) => {
    const next = all[i + 1];
    if (!next) return [];
    return Array.from({ length: 12 }, (_, k) => [px + ((next[0] - px) * k) / 12 + wobble(), py + ((next[1] - py) * k) / 12 + wobble()]);
  });
  points.push([r + 8, t - 2]);
  stroke(art, points, start + 0.5, { color: visual.frame, width: 10, seconds: 1.3 });

  if (visual.name) {
    const label = chip(stage, visual.kicker ? `${visual.kicker}: ${visual.name}` : visual.name);
    place(label, { left: x, top: y + H + PAD + 22, fontSize: 28 });
    drop(label, start + 1.4, { x: 0, y: 20, tilt: right ? 1 : -1 });
  }
};

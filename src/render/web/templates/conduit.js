// A schematic, never a reconstruction of packet paths. Draw the path and the
// travelling marks from the same curve so positions agree on every seek.
window.TEMPLATES.conduit = (T) => {
  const { visual: v, stage, el, place, fit, header, footnote, at, duration, canvas, tween, ease, on, colour: C } = T;
  const dark = v.look === "night";
  if (dark) stage.classList.add("dark");
  const bg = dark ? C.night : C.paper;
  const ink = dark ? C.paper : C.ink;
  const line = dark ? C.oceanLight : C.ocean;
  const accent = dark ? C.highlight : C.signal;
  const c = canvas();
  header({ kicker: "Illustration", heading: v.heading }, { width: 1680 });
  // The two endpoint labels sit directly under the heading, even when it wraps.
  fit(stage.querySelector(".header .h1"), 162, 46);
  footnote(v.source);
  const label = (left, top, width, text, size) => {
    const node = place(el(stage, "", text), {
      left, top, width, color: ink, font: "700 " + size + "px/1.1 Inter", textAlign: "center", whiteSpace: "nowrap",
    });
    node.dataset.text = text;
    return fit(node, size * 1.18);
  };
  label(120, 329, 560, v.left, 42);
  label(1240, 329, 560, v.right, 42);
  const caption = label(120, 846, 1680, v.before, 58);
  const change = v.cue === undefined ? duration * 0.45 : at(v.cue);
  const shift = tween(change, 1.2, ease.inOut);
  const branch = v.mode === "branch";
  const splice = v.mode === "splice";
  const disk = (x, y, r, colour) => {
    c.fillStyle = colour;
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fill();
  };
  on((t) => {
    const p = shift(t);
    const text = p < 0.5 ? v.before : v.after;
    if (caption.textContent !== text) {
      caption.textContent = caption.dataset.text = text;
      caption.style.fontSize = "58px";
      for (let s = 56; s >= 28 && caption.scrollWidth > 1680; s -= 2) caption.style.fontSize = s + "px";
    }
    caption.style.opacity = Math.abs(1 - 2 * p);
    c.clearRect(0, 0, 1920, 1080);
    c.save();
    c.translate(960, 572);
    c.globalAlpha = 0.26;
    c.fillStyle = line;
    for (let x = -828; x <= 828; x += 36) for (let y = -162; y <= 162; y += 36) c.fillRect(x, y, 3, 3);
    c.globalAlpha = 1;
    const gap = splice ? 108 * (1 - p) : 0;
    const lanes = branch ? [-1, 0, 1] : [0];
    const pathY = (x, lane) => lane * 154 * ease.inOut((x + 50) / 510) * p;
    for (const lane of lanes) {
      if (lane && p === 0) continue;
      const path = new Path2D();
      for (let x = lane ? 0 : -716; x <= 716; x += 4) {
        if (Math.abs(x) < gap) continue;
        if (x - 4 < gap && x >= gap) path.moveTo(x, pathY(x, lane));
        else path.lineTo(x, pathY(x, lane));
      }
      c.lineCap = "round";
      for (const [width, colour] of [[76, line], [65, bg]]) {
        c.strokeStyle = colour;
        c.lineWidth = width;
        c.stroke(path);
      }
      disk(716, pathY(716, lane), 49, line);
      disk(716, pathY(716, lane), 35, bg);
    }
    disk(-716, 0, 49, line);
    disk(-716, 0, 35, bg);
    if (splice) {
      for (const sign of [-1, 1]) {
        c.fillStyle = sign < 0 ? line : accent;
        c.fillRect(sign * (gap + 21) - 17, -65, 34, 130);
      }
    }
    if (v.mode === "bottleneck") {
      c.fillStyle = accent;
      for (const y of [-1, 1]) c.fillRect(-42, y * 90, 84, -y * (41 + 33 * p));
      for (let i = 0; i < Math.floor(18 * p); i++) c.fillRect(-79 - i * 30, -18, 14, 36);
    }
    for (let i = 0; i < 10; i++) {
      const x = (t * 285 + i * 144) % 1440 - 720;
      if (Math.abs(x) < gap || (splice && x > 0 && p < 0.98)) continue;
      if (v.mode === "bottleneck" && x > -72 - Math.floor(18 * p) * 30 && x < 50) continue;
      if (v.mode === "bottleneck" && x > 0 && i % 3 && p > 0.5) continue;
      for (const lane of x < 0 ? [0] : lanes) {
        disk(x, pathY(x, lane), 12, accent);
      }
    }
    c.globalAlpha = 0.6 * (1 - Math.abs(p * 2 - 1));
    c.strokeStyle = accent;
    c.lineWidth = 6;
    c.beginPath();
    c.arc(0, 0, 75 + p * 155, 0, Math.PI * 2);
    c.stroke();
    c.restore();
  });
};

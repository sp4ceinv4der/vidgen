// A real photograph of a place: the camera moves in on one spot, a target closes round it and a
// pin drops with a name tag. The marker follows the picture as it moves.
window.TEMPLATES.place = (T) => {
  const { visual, stage, el, svg, drawing, place, at, enter, fit, on, tween, ease, colour, clamp, picture, duration } = T;
  const { chip } = T;
  const image = visual.picture;
  const start = at(visual.cue, 0);
  const f = visual.focus;
  const frame = picture(stage, image, { left: 0, top: 0, width: 1920, height: 1080 }, [
    { x: 0.5, y: 0.5, zoom: 1.02 },
    { x: f.x, y: f.y, zoom: visual.zoom, cue: visual.cue, seconds: 2.4 },
  ]);
  frame.classList.add("sepia");
  const scrim = el(stage, "scrim");
  scrim.style.background = "radial-gradient(ellipse at 50% 55%, rgba(15,21,30,0) 45%, rgba(15,21,30,0.55) 100%)";

  const art = drawing();
  const target = svg(art, "g", { fill: "none", stroke: colour.highlight, "stroke-width": 9, "stroke-linecap": "round", "stroke-linejoin": "round" });
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => ({ sx, sy, path: svg(target, "path") }));
  const rings = [0, 1, 2].map(() => svg(art, "circle", { fill: "none", stroke: colour.signal, "stroke-width": 6 }));
  const pin = svg(art, "g");
  svg(pin, "ellipse", { cx: 0, cy: 4, rx: 22, ry: 8, fill: "rgba(0,0,0,0.35)" });
  svg(pin, "path", { d: "M 0 0 C -34 -42 -44 -62 -44 -86 A 44 44 0 1 1 44 -86 C 44 -62 34 -42 0 0 Z", fill: colour.signal, stroke: "#fff", "stroke-width": 7, "stroke-linejoin": "round" });
  svg(pin, "circle", { cx: 0, cy: -86, r: 15, fill: "#fff" });

  const tag = place(el(stage, ""), { width: 700 });
  const name = chip(tag, visual.label);
  place(name, { position: "relative" });
  let sub;
  if (visual.sub) {
    sub = place(el(tag, "note", visual.sub), { left: 4, top: 74, width: 700, color: "var(--paper)", textShadow: "0 2px 8px #000" });
    sub.dataset.text = visual.sub;
  }
  const kick = visual.kicker ? place(el(stage, "kicker", visual.kicker), { left: 120, top: 90, color: "var(--highlight)", textShadow: "0 2px 8px #000" }) : null;
  if (kick) { kick.dataset.text = visual.kicker; enter(kick, 0.3, { y: 14 }); }

  const back = (p) => { const q = clamp(p) - 1; return 1 + 2.70158 * q * q * q + 1.70158 * q * q; };
  on((t) => {
    const [px, py] = frame.project ? frame.project(f.x, f.y) : [960, 540];
    const u = t - start;
    // The target closes from wide to snug round the spot.
    const close = ease.out(clamp((u - 0.5) / 0.7));
    const half = 190 - 70 * close, arm = 46;
    corners.forEach(({ sx, sy, path }) => {
      const x = px + sx * half, y = py + sy * half;
      path.setAttribute("d", `M ${x - sx * arm} ${y} L ${x} ${y} L ${x} ${y - sy * arm}`);
    });
    target.style.opacity = u > 0.5 ? 1 : 0;
    // The pin falls onto the spot and bounces once.
    const fall = clamp((u - 1.1) / 0.5);
    const drop = (1 - ease.out(fall)) * -420 - (fall >= 1 ? Math.abs(Math.sin((u - 1.6) * 9)) * 22 * Math.exp(-(u - 1.6) * 5) : 0);
    pin.setAttribute("transform", `translate(${px} ${py + drop})`);
    pin.style.opacity = u > 1.1 ? 1 : 0;
    rings.forEach((r, i) => {
      const q = ((u - 1.6 - i * 0.5) / 1.5) % 1;
      const live = u > 1.6 + i * 0.5;
      r.setAttribute("cx", px); r.setAttribute("cy", py); r.setAttribute("r", 14 + (q < 0 ? q + 1 : q) * 110);
      r.style.opacity = live ? 1 - (q < 0 ? q + 1 : q) : 0;
    });
    const tagStart = start + 1.6;
    const s = back((t - tagStart) / 0.5);
    const left = Math.min(1200, Math.max(120, px + 80));
    tag.style.left = `${left}px`; tag.style.top = `${Math.max(150, Math.min(820, py - 160))}px`;
    tag.style.opacity = t > tagStart ? clamp((t - tagStart) / 0.2) : 0;
    tag.style.transform = `translateX(${(1 - s) * -60}px) scale(${0.9 + 0.1 * s})`;
  });
};

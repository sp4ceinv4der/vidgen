// A real photograph with a hand-drawn marker outline round its subject, a label on a leader line
// and up to two more callouts, each on its own sentence. The outline is the subject's own edge,
// found by the system and given in picture units; every line follows the picture as the camera
// moves, so it stays glued to what it marks.
window.TEMPLATES.outline = (T) => {
  const { visual, stage, el, svg, drawing, place, at, enter, on, tween, ease, clamp, colour, picture, torn, chip, tape, between, push } = T;
  const [bx0, by0, bx1, by1] = visual.box;
  const cx = (bx0 + bx1) / 2, cy = (by0 + by1) / 2;
  const start = at(visual.cue, 0.2);

  // A photograph that is not widescreen is shown whole, on a blurred copy of itself, so the
  // subject is never cropped away; a widescreen one fills the frame as before.
  const [pw, ph] = T.scene.sizes?.[visual.picture.file] ?? [16, 9];
  const shape = pw / ph;
  let ox = 0, oy = 0, frame;
  if (shape < 1.7) {
    const back = picture(stage, visual.picture, { left: 0, top: 0, width: 1920, height: 1080 }, [{ x: 0.5, y: 0.5, zoom: 1.25 }]);
    back.querySelector("img").style.filter = "blur(34px) brightness(0.6)";
    const height = 1010, width = Math.min(1860, Math.round(height * shape));
    const fitted = Math.round(width / shape);
    ox = Math.round((1920 - width) / 2);
    oy = Math.round((1080 - fitted) / 2);
    frame = picture(stage, visual.picture, { left: ox, top: oy, width, height: fitted }, [
      { x: 0.5, y: 0.5, zoom: 1 },
      { x: 0.5 + (cx - 0.5) * 0.3, y: 0.5 + (cy - 0.5) * 0.3, zoom: 1.06, cue: visual.cue, seconds: 5 },
    ]);
    Object.assign(frame.style, { boxShadow: "0 24px 70px rgba(0,0,0,0.45)" });
  } else {
    frame = picture(stage, visual.picture, { left: 0, top: 0, width: 1920, height: 1080 }, [
      { x: 0.5, y: 0.5, zoom: 1.02 },
      { x: 0.5 + (cx - 0.5) * 0.6, y: 0.5 + (cy - 0.5) * 0.6, zoom: 1.16, cue: visual.cue, seconds: 5 },
    ]);
  }
  el(stage, "scrim").style.background = "radial-gradient(ellipse at 50% 55%, rgba(15,21,30,0) 50%, rgba(15,21,30,0.5) 100%)";

  // The line round the subject: its real edge, or a loose hand-drawn loop round its box, overshooting where it started.
  let loop = visual.outline;
  if (loop.length < 8) {
    const wobble = [between(0, 6.28), between(0, 6.28), between(0, 6.28)];
    loop = Array.from({ length: 49 }, (_, i) => {
      const a = (i / 48) * Math.PI * 2 - Math.PI / 2;
      const r = 1 + 0.05 * Math.sin(a * 2 + wobble[0]) + 0.03 * Math.sin(a * 3 + wobble[1]) + 0.012 * i / 48;
      return [cx + ((bx1 - bx0) / 2) * 0.98 * r * Math.cos(a), cy + ((by1 - by0) / 2) * 0.98 * r * Math.sin(a)];
    });
  } else {
    loop = [...loop, loop[0], loop[1], loop[2]];
  }
  const art = drawing();
  const halo = svg(art, "path", { fill: "none", stroke: "rgba(23,24,28,0.55)", "stroke-width": 17, "stroke-linecap": "round", "stroke-linejoin": "round" });
  const line = svg(art, "path", { fill: "none", stroke: "#ff8a1f", "stroke-width": 9, "stroke-linecap": "round", "stroke-linejoin": "round" });
  const leaders = svg(art, "g", { fill: "none", stroke: colour.paper, "stroke-width": 5, "stroke-linecap": "round" });
  const dots = svg(art, "g", { fill: colour.signal, stroke: "#fff", "stroke-width": 4 });

  // The main label: a torn scrap with the name, on the side the subject is not.
  const block = place(el(stage, ""), { display: "flex", flexDirection: "column" });
  if (visual.kicker) place(chip(block, visual.kicker), { marginBottom: -14, zIndex: 3, fontSize: 24, alignSelf: "flex-start" });
  const scrap = torn(block, "detail");
  place(scrap, { position: "relative", maxWidth: 800 });
  place(el(scrap, "body", visual.label), { position: "relative", font: `900 ${visual.label.length > 26 ? 52 : 66}px/1.08 DocSerif, serif`, letterSpacing: "-0.01em" }).dataset.text = visual.label;
  if (visual.sub) place(el(scrap, "body", visual.sub), { position: "relative", font: "600 30px/1.3 Inter", marginTop: 8, color: "var(--ink-soft)" }).dataset.text = visual.sub;
  tape(scrap, { right: 36, top: -16 }, between(2, 6));
  const labelAt = start + 1.2;

  const notes = visual.callouts.map((c) => {
    const note = place(chip(stage, c.label), { fontSize: 28, zIndex: 4 });
    return { note, c, start: at(c.cue, 0.1) };
  });

  const nearest = (points, [x, y]) => points.reduce((best, p) => (Math.hypot(p[0] - x, p[1] - y) < Math.hypot(best[0] - x, best[1] - y) ? p : best), points[0]);
  const bend = ([x1, y1], [x2, y2]) => `M ${x1} ${y1} Q ${(x1 + x2) / 2 + (y2 - y1) * 0.12} ${(y1 + y2) / 2 - (x2 - x1) * 0.12} ${x2} ${y2}`;
  const grow = tween(start, 1.8, ease.inOut);
  const label = tween(labelAt, 0.5, ease.out);
  const rise = (p) => 1 + 2.70158 * (clamp(p) - 1) ** 3 + 1.70158 * (clamp(p) - 1) ** 2;
  const mine = svg(leaders, "path"), spots = notes.map(() => ({ path: svg(leaders, "path"), dot: svg(dots, "circle", { r: 13 }) }));
  void push;

  on((t) => {
    const project = frame.project ? (x, y) => { const [a, b] = frame.project(x, y); return [a + ox, b + oy]; } : (x, y) => [x * 1920, y * 1080];
    const pts = loop.map(([x, y]) => project(x, y));
    // The line is drawn along its length; the points drawn so far, and a partial last segment.
    const along = grow(t) * (pts.length - 1), whole = Math.floor(along);
    const shown = pts.slice(0, whole + 1);
    if (whole < pts.length - 1) {
      const [ax, ay] = pts[whole], [nx, ny] = pts[whole + 1], f = along - whole;
      shown.push([ax + (nx - ax) * f, ay + (ny - ay) * f]);
    }
    const d = shown.length > 1 ? `M ${shown.map((p) => p.join(" ")).join(" L ")}` : "";
    halo.setAttribute("d", d); halo.setAttribute("stroke-opacity", "0.6");
    line.setAttribute("d", d);

    // The label goes to the side of the frame the subject is not on, and a line joins it to the nearest edge.
    const [sx, sy] = project(cx, cy);
    const onRight = sx < 960;
    const w = block.offsetWidth, h = block.offsetHeight;
    const left = onRight ? 1920 - 110 - w : 110;
    const top = sy < 540 ? 1080 - 130 - h : 130;
    const s = rise((t - labelAt) / 0.5);
    block.style.left = `${left}px`; block.style.top = `${top}px`;
    block.style.opacity = label(t);
    block.style.transform = `translateX(${(1 - s) * (onRight ? 70 : -70)}px)`;
    const anchor = [onRight ? left : left + w, top + h / 2];
    const edge = nearest(pts.slice(0, -3), anchor);
    mine.setAttribute("d", bend(anchor, edge));
    mine.style.opacity = clamp((t - labelAt) / 0.4);

    notes.forEach(({ note, c, start: s0 }, i) => {
      const [px, py] = project(c.at.x, c.at.y);
      const right = px < 960 ? false : true;
      const nw = note.offsetWidth, nh = note.offsetHeight;
      const nl = right ? Math.max(60, px - 150 - nw) : Math.min(1920 - 60 - nw, px + 150);
      const nt = Math.max(110, Math.min(930, py + (i ? 120 : -120) - nh / 2));
      const u = clamp((t - s0) / 0.5);
      note.style.left = `${nl}px`; note.style.top = `${nt}px`;
      note.style.opacity = u;
      note.style.transform = `translateY(${(1 - ease.out(u)) * 24}px)`;
      const from = [right ? nl + nw : nl, nt + nh / 2];
      spots[i].path.setAttribute("d", bend(from, [px, py]));
      spots[i].path.style.opacity = u;
      spots[i].dot.setAttribute("cx", px); spots[i].dot.setAttribute("cy", py);
      spots[i].dot.style.opacity = u;
    });
  });
};

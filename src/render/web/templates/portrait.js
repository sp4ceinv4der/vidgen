// A real portrait with an emotion drawn on it: a lamp for an idea, question marks for confusion,
// and so on. Everything added is vector line art over the photograph; the person is never altered.
window.TEMPLATES.portrait = (T) => {
  const { visual, stage, el, svg, drawing, place, at, fit, words, on, ease, colour, clamp, duration, settle } = T;
  const { backdrop, torn, chip, drop, tape, stroke, push, random, between, cutting } = T;
  backdrop();
  const layer = push(el(stage, "fill"), 0.035);
  const image = visual.picture;
  const [w, h] = T.scene.sizes[image.file];
  const start = at(visual.cue, 0.05);

  // The words, on torn strips on the left, as on a kinetic card.
  const block = el(layer, "kinetic collage beside");
  if (visual.kicker) drop(chip(block, visual.kicker), 0.15, { x: -70, y: 0 });
  const lines = visual.lines ?? [];
  lines.forEach((line, i) => {
    const point = lines.length > 1 && i === lines.length - 1;
    const strip = torn(block, "line", point ? colour.highlight : undefined);
    strip.style.marginLeft = `${[0, 60][i]}px`;
    const text = words(strip, "display", line.text, { start: at(line.cue, 0.2), highlight: point ? undefined : line.highlight });
    place(text, { fontSize: line.text.length > 30 ? 78 : 100 });
    fit(text, 300, 44);
    drop(strip, at(line.cue, 0.05), { x: -110, y: 20, tilt: [-1.1, 0.9][i] });
  });
  if (visual.name) drop(chip(block, visual.name), at(visual.cue, 0.4), { x: -70, y: 0 });

  // The portrait. A cut-out stands on the bottom edge on a coloured disc; a print is taped down
  // and ringed with marker pen.
  const MOOD = visual.mood;
  const disc = { idea: colour.highlight, confusion: colour.highlight, shock: colour.signal, thinking: colour.oceanLight, anger: colour.signal, money: colour.highlight }[MOOD];
  const CX = 1360;
  let box, iw, ih, ix, iy;
  if (image.cutout) {
    const k = Math.min(620 / w, 720 / h);
    iw = Math.round(w * k); ih = Math.round(h * k);
    ix = CX - iw / 2; iy = 1080 - ih;
    const across = Math.max(iw, ih) * 0.9;
    const spot = place(el(layer, "spot"), { left: CX - across / 2, top: iy + ih / 2 - across / 2 + 40, width: across, height: across });
    spot.style.background = disc;
    drop(spot, 0.2, { y: 0, tilt: 0 });
    box = place(el(layer, "figure-cut"), { left: ix, top: iy, width: iw, height: ih });
    const img = document.createElement("img");
    img.src = T.scene.images[image.file];
    box.appendChild(img);
    const edge = [[7, 0], [-7, 0], [0, 7], [0, -7]].map(([x, y]) => `drop-shadow(${x}px ${y}px 0 ${colour.highlight})`);
    settle(() => (img.style.filter = `grayscale(1) contrast(1.15) ${edge.join(" ")} drop-shadow(0 18px 22px rgba(0, 0, 0, 0.45))`));
  } else {
    // The same print as a collage card, so the geometry below follows cutting().
    // The mount is as wide as the photo, so a tall portrait does not sit on a wide white card.
    const top = 250;
    const width = Math.round((Math.min(620, (660 * h) / w) * w) / h);
    const height = Math.round(Math.min(620, (width * h) / w));
    iw = width; ih = height;
    ix = CX - (width + 36) / 2 + 18; iy = top + 18;
    box = cutting(layer, image, { right: CX + (width + 36) / 2, top, width }, 0.3, between(-1.5, 1.5));
    const pen = [[ix - 40, iy - 30], [ix + iw + 40, iy - 36], [ix + iw + 44, iy + ih + 36], [ix - 44, iy + ih + 30], [ix - 40, iy - 28]];
    stroke(drawing(layer), pen, 0.5, { color: colour.highlight, width: 11, seconds: 0.9 });
  }
  const finish = image.cutout ? 0.8 : 0.6;
  const rise = ease.out;
  const hd = visual.head ?? (image.cutout ? { x: 0.5, y: 0.04 } : { x: 0.5, y: 0.1 });
  const hx = ix + hd.x * iw, hy = iy + hd.y * ih, S = iw;

  const art = drawing(layer);
  const defs = svg(art, "defs");
  const glow = svg(defs, "radialGradient", { id: "glow" });
  svg(glow, "stop", { offset: "0%", "stop-color": "#fff6c4", "stop-opacity": 0.95 });
  svg(glow, "stop", { offset: "100%", "stop-color": colour.highlight, "stop-opacity": 0 });
  const back = (p) => { const q = clamp(p) - 1; return 1 + 2.70158 * q * q * q + 1.70158 * q * q; };
  const group = (parent = art) => svg(parent, "g");
  const set = (g, x, y, s = 1, rot = 0, o = 1) => {
    g.setAttribute("transform", `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${rot.toFixed(1)}) scale(${Math.max(0.0001, s).toFixed(3)})`);
    g.style.opacity = o;
  };
  const ink = colour.ink;
  const mood = {
    idea() {
      const R = S * 0.19, g = group();
      svg(g, "circle", { r: R * 2.6, fill: "url(#glow)" });
      const rays = Array.from({ length: 12 }, (_, i) => {
        const a = (i / 12) * Math.PI * 2;
        return { a, line: svg(g, "line", { stroke: ink, "stroke-width": 8, "stroke-linecap": "round" }) };
      });
      svg(g, "polygon", { points: `${-R * 0.5},${R * 0.85} ${R * 0.5},${R * 0.85} ${R * 0.42},${R * 1.3} ${-R * 0.42},${R * 1.3}`, fill: "#cfc9b8", stroke: ink, "stroke-width": 6, "stroke-linejoin": "round" });
      svg(g, "line", { x1: -R * 0.36, y1: R * 1.12, x2: R * 0.36, y2: R * 1.12, stroke: ink, "stroke-width": 5 });
      const glass = svg(g, "circle", { r: R, fill: colour.highlight, stroke: ink, "stroke-width": 8 });
      svg(g, "path", { d: `M ${-R * 0.3} ${R * 0.75} L ${-R * 0.3} ${R * 0.05} Q ${-R * 0.15} ${-R * 0.4} 0 ${R * 0.05} Q ${R * 0.15} ${-R * 0.4} ${R * 0.3} ${R * 0.05} L ${R * 0.3} ${R * 0.75}`, fill: "none", stroke: ink, "stroke-width": 5, "stroke-linecap": "round" });
      svg(g, "path", { d: `M ${-R * 0.62} ${-R * 0.15} Q ${-R * 0.55} ${-R * 0.58} ${-R * 0.18} ${-R * 0.7}`, fill: "none", stroke: "rgba(255,255,255,0.85)", "stroke-width": 9, "stroke-linecap": "round" });
      const ping = svg(art, "circle", { fill: "none", stroke: colour.highlight, "stroke-width": 12 });
      on((t) => {
        const u = t - start, p = clamp(u / 0.5);
        const pulse = 1 + 0.07 * Math.sin(u * 7);
        set(g, hx, hy - S * (image.cutout ? 0.3 : 0.42) - (1 - rise(p)) * 60, back(p) * pulse, Math.sin(u * 2.4) * 3, u < 0 ? 0 : 1);
        glass.setAttribute("fill", u < 0.5 && Math.floor(u * 14) % 2 ? "#fff3b8" : colour.highlight);
        rays.forEach(({ a, line }, i) => {
          const len = (i % 2 ? 0.22 : 0.34) * R * (1 + 0.35 * Math.sin(u * 8 + i));
          line.setAttribute("x1", Math.cos(a) * R * 1.45); line.setAttribute("y1", Math.sin(a) * R * 1.45);
          line.setAttribute("x2", Math.cos(a) * (R * 1.45 + len + R * 0.25)); line.setAttribute("y2", Math.sin(a) * (R * 1.45 + len + R * 0.25));
        });
        const q = clamp((u - 0.4) / 0.8);
        ping.setAttribute("cx", hx); ping.setAttribute("cy", hy - S * (image.cutout ? 0.3 : 0.42)); ping.setAttribute("r", q * S * 0.7);
        ping.style.opacity = u > 0.4 ? (1 - q) * 0.8 : 0;
      });
    },
    confusion() {
      const marks = [0, 1, 2].map((i) => {
        const g = group();
        const t = svg(g, "text", { "font-family": "DocSerif, serif", "font-weight": 900, "font-size": S * 0.3, "text-anchor": "middle", fill: ink, stroke: colour.highlight, "stroke-width": 14, "paint-order": "stroke", "stroke-linejoin": "round" });
        t.textContent = "?";
        return g;
      });
      const squiggle = svg(art, "path", { fill: "none", stroke: ink, "stroke-width": 7, "stroke-linecap": "round", pathLength: 1, "stroke-dasharray": "1 1" });
      on((t) => {
        const u = t - start;
        marks.forEach((g, i) => {
          const a = u * 1.5 + i * 2.094;
          const pop = back((u - i * 0.14) / 0.35);
          set(g, hx + Math.cos(a) * S * 0.42, hy - S * 0.18 + Math.sin(a) * S * 0.1 - Math.abs(Math.sin(u * 3 + i)) * 14, pop, Math.sin(u * 3 + i * 1.7) * 20, u < i * 0.14 ? 0 : 1);
        });
        // A scribble over the head, drawn once.
        const pts = Array.from({ length: 40 }, (_, k) => [hx - S * 0.2 + (k / 39) * S * 0.4, hy - S * 0.04 - Math.abs(Math.sin(k * 0.9)) * S * 0.05 - (k % 2) * 6]);
        squiggle.setAttribute("d", `M ${pts.map((q) => q.join(" ")).join(" L ")}`);
        squiggle.setAttribute("stroke-dashoffset", 1 - ease.inOut(clamp((u - 0.2) / 0.8)));
        squiggle.style.opacity = u > 0.2 ? 1 : 0;
        if (image.cutout) box.style.transform = `rotate(${Math.sin(u * 2.2) * 2.4 * clamp(u / 0.5)}deg) translateY(${(1 - rise(clamp((t - 0.3) / 0.8))) * 220}px)`;
      });
    },
    shock() {
      const burst = Array.from({ length: 16 }, (_, i) => svg(art, "line", { stroke: colour.signal, "stroke-width": i % 2 ? 7 : 11, "stroke-linecap": "round" }));
      const bang = [-1, 1].map((side) => {
        const g = group();
        const t = svg(g, "text", { "font-family": "Inter", "font-weight": 900, "font-size": S * 0.42, "text-anchor": "middle", fill: colour.signal, stroke: ink, "stroke-width": 12, "paint-order": "stroke", "stroke-linejoin": "round" });
        t.textContent = "!";
        return { g, side };
      });
      on((t) => {
        const u = t - start, p = clamp(u / 0.35);
        const cy = hy + S * 0.28;
        burst.forEach((line, i) => {
          const a = (i / burst.length) * Math.PI * 2 + 0.2, near = S * 0.5, far = near + S * (0.1 + 0.1 * (i % 2)) * Math.sin(Math.min(1, u / 0.5) * Math.PI);
          line.setAttribute("x1", hx + Math.cos(a) * near); line.setAttribute("y1", cy + Math.sin(a) * near * 0.9);
          line.setAttribute("x2", hx + Math.cos(a) * (near + (far - near) * p)); line.setAttribute("y2", cy + Math.sin(a) * (near + (far - near) * p) * 0.9);
          line.style.opacity = u > 0 ? 1 : 0;
        });
        bang.forEach(({ g, side }) => set(g, hx + side * S * 0.52, hy + S * 0.12 + Math.sin(u * 20) * 3, back(p) * (1 + 0.05 * Math.sin(u * 9)), side * 14, u < 0 ? 0 : 1));
        const jolt = Math.sin(u * 55) * 9 * clamp(1 - u / 0.7) * (u > 0 ? 1 : 0);
        if (image.cutout) box.style.transform = `translateX(${jolt}px) translateY(${(1 - rise(clamp((t - 0.3) / 0.8))) * 220}px)`;
      });
    },
    thinking() {
      const dir = 1;
      const trail = [[0.2, 0.0, 0.025], [0.32, -0.12, 0.04], [0.45, -0.26, 0.06]].map(([x, y, r]) => ({ x, y, r, c: svg(art, "circle", { fill: "#fffdf7", stroke: ink, "stroke-width": 6 }) }));
      const cloud = group();
      const cx0 = S * 0.46, cy0 = -S * 0.34;
      const blobs = [[0, 0, 1], [-0.95, 0.15, 0.7], [0.95, 0.15, 0.7], [-0.45, -0.55, 0.65], [0.5, -0.55, 0.65]].map(([x, y, r]) => [x * S * 0.14, y * S * 0.14, r * S * 0.15]);
      blobs.forEach(([x, y, r]) => svg(cloud, "circle", { cx: x, cy: y, r, fill: ink, stroke: ink, "stroke-width": 12 }));
      blobs.forEach(([x, y, r]) => svg(cloud, "circle", { cx: x, cy: y, r, fill: "#fffdf7" }));
      const gear = svg(cloud, "g");
      const R = S * 0.1, teeth = 8;
      const outline = Array.from({ length: teeth * 4 }, (_, i) => {
        const a = (i / (teeth * 4)) * Math.PI * 2, tooth = Math.floor(i / 2) % 2 === 0;
        return `${Math.cos(a) * R * (tooth ? 1.32 : 1)},${Math.sin(a) * R * (tooth ? 1.32 : 1)}`;
      }).join(" ");
      svg(gear, "polygon", { points: outline, fill: ink });
      svg(gear, "circle", { r: R * 0.42, fill: "#fffdf7" });
      on((t) => {
        const u = t - start;
        trail.forEach(({ x, y, r, c }, i) => {
          const p = back((u - i * 0.14) / 0.3);
          c.setAttribute("cx", hx + x * S * dir); c.setAttribute("cy", hy + y * S - S * 0.04);
          c.setAttribute("r", Math.max(0.01, r * S * p)); c.style.opacity = u > i * 0.14 ? 1 : 0;
        });
        const p = back((u - 0.4) / 0.5);
        set(cloud, hx + cx0, hy + cy0 + Math.sin(u * 2) * 5, p, 0, u < 0.4 ? 0 : 1);
        gear.setAttribute("transform", `rotate(${u * 70})`);
      });
    },
    anger() {
      const puffs = [-1, 1].flatMap((side) => [0, 1].map((k) => ({ side, k, c: svg(art, "circle", { fill: "rgba(228,73,46,0.18)", stroke: colour.signal, "stroke-width": 6 }) })));
      const vein = group();
      for (const a of [0, 90, 180, 270]) svg(vein, "path", { d: "M 0 -7 Q 18 -8 24 -30", fill: "none", stroke: colour.signal, "stroke-width": 11, "stroke-linecap": "round", transform: `rotate(${a + 20})` });
      on((t) => {
        const u = t - start;
        puffs.forEach(({ side, k, c }) => {
          const q = ((u * 0.8 + k * 0.5) % 1 + 1) % 1;
          c.setAttribute("cx", hx + side * S * (0.3 + 0.1 * q) + Math.sin(u * 5 + k) * 8); c.setAttribute("cy", hy + S * 0.12 - q * S * 0.42);
          c.setAttribute("r", S * (0.03 + 0.07 * q)); c.style.opacity = u > 0 ? Math.sin(q * Math.PI) : 0;
        });
        set(vein, hx + S * 0.2, hy + S * 0.08, back(u / 0.3) * (1 + 0.2 * Math.max(0, Math.sin(u * 8))) * (S / 520), 0, u < 0 ? 0 : 1);
        const shake = Math.sin(u * 40) * 4 * (u > 0 ? 1 : 0);
        if (image.cutout) box.style.transform = `translateX(${shake}px) translateY(${(1 - rise(clamp((t - 0.3) / 0.8))) * 220}px)`;
      });
    },
    money() {
      const coins = Array.from({ length: 8 }, (_, i) => {
        const g = group();
        svg(g, "circle", { r: S * 0.06, fill: colour.highlight, stroke: ink, "stroke-width": 6 });
        svg(g, "circle", { r: S * 0.042, fill: "none", stroke: ink, "stroke-width": 3 });
        const t = svg(g, "text", { "font-family": "Inter", "font-weight": 900, "font-size": S * 0.07, "text-anchor": "middle", y: S * 0.025, fill: ink });
        t.textContent = "$";
        return g;
      });
      on((t) => {
        const u = t - start;
        coins.forEach((g, i) => {
          const q = ((u * 0.55 + i * 0.131) % 1 + 1) % 1;
          const spin = Math.cos(u * 6 + i);
          set(g, hx + (i - 3.5) * S * 0.14 + Math.sin(u * 2 + i) * 12, hy + S * 0.04 - q * S * 0.55, 1, 0, u > 0 ? Math.sin(Math.min(1, q * 1.6) * Math.PI / 2) * (1 - q * q) : 0);
          g.setAttribute("transform", `${g.getAttribute("transform")} scale(${Math.max(0.15, Math.abs(spin)).toFixed(2)} 1)`);
        });
      });
    },
  };
  mood[MOOD]();
};

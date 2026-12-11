// A crumpled ball of paper drops on a desk and opens out into a sheet with the text on it. The
// sheet is a mesh of small triangles: each one carries a piece of the printed page and a piece of
// a baked fold map (flat facets with a lit side, a dark crease where two meet, and a soft shadow
// cast into the lower facet), and the mesh is pulled between a lumpy ball and a flat page. The
// folds therefore shrink, flatten and slide with the paper, and the text is warped by them.
window.TEMPLATES.unfold = (T) => {
  const { visual, canvas, on, settle, at, tween, ease, clamp, colour, random, between, duration } = T;
  const g = canvas();
  const dpr = window.devicePixelRatio;
  const SW = 1760, SH = 990, OX = (1920 - SW) / 2, OY = (1080 - SH) / 2;
  const HALF = 2; // the fold map is baked at half size
  const scale = Math.max(1, dpr);

  const COLS = 66, ROWS = 37;
  const BALL = { x: 960, y: 590, r: 255 };
  // The ball is tossed in from the left and bounces. It starts to open as its last bounce dies
  // away, or on its sentence if that comes later, rocking a little while it waits. It loosens
  // quickly and then relaxes slowly flat, so nothing stalls and nothing snaps.
  const TOSS = 1.5;
  const OPEN = 2.7;
  const begin = Math.max(TOSS - 0.25, visual.start ?? (visual.cue === undefined ? 0 : at(visual.cue, 0)));
  const open = tween(begin, OPEN, (p) => 1 - Math.pow(1 - p, 2.3));
  const toss = tween(0, TOSS, ease.out);
  const settleDown = tween(begin + OPEN, 2.2, ease.out);
  // Once flat, the view moves in a little for the rest of the scene, so the page is never a still.
  const flatAt = begin + OPEN * 0.85;
  const push = (t) => 1 + 0.04 * ease.inOut(clamp((t - flatAt) / Math.max(1, duration - flatAt)));

  // Smooth value noise from the scene's own seeded random numbers.
  const table = Float32Array.from({ length: 256 * 256 }, () => random());
  const vn = (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const fx = x - xi, fy = y - yi;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const at2 = (i, j) => table[((j & 255) << 8) | (i & 255)];
    const top = at2(xi, yi) + (at2(xi + 1, yi) - at2(xi, yi)) * sx;
    const bottom = at2(xi, yi + 1) + (at2(xi + 1, yi + 1) - at2(xi, yi + 1)) * sx;
    return top + (bottom - top) * sy;
  };

  // Corner distances of the ball's outline: pushed towards the extremes so the corners are sharp.
  const CORNERS = 17;
  const corners = Array.from({ length: CORNERS }, () => { const r = random(); return r < 0.5 ? r * r * 2 : 1 - (1 - r) * (1 - r) * 2; });
  const outline = (angle) => {
    const k = ((angle / (Math.PI * 2)) % 1 + 1) % 1 * CORNERS;
    const i = Math.floor(k) % CORNERS;
    return corners[i] + (corners[(i + 1) % CORNERS] - corners[i]) * (k - Math.floor(k)); // straight between corners
  };

  const desk = document.createElement("canvas");
  desk.width = 1920; desk.height = 1080;
  {
    const d = desk.getContext("2d");
    const base = d.createLinearGradient(0, 0, 1920, 1080);
    base.addColorStop(0, "#2a2a34");
    base.addColorStop(1, "#15161b");
    d.fillStyle = base;
    d.fillRect(0, 0, 1920, 1080);
    for (let i = 0; i < 9000; i++) {
      d.fillStyle = `rgba(255,255,255,${between(0.008, 0.03)})`;
      d.fillRect(between(0, 1920), between(0, 1080), between(1, 3), between(1, 2));
    }
    const vignette = d.createRadialGradient(960, 540, 420, 960, 540, 1250);
    vignette.addColorStop(0, "rgba(0,0,0,0)");
    vignette.addColorStop(1, "rgba(0,0,0,0.55)");
    d.fillStyle = vignette;
    d.fillRect(0, 0, 1920, 1080);
  }

  /** The printed page, at full size. */
  function printPage() {
    const page = document.createElement("canvas");
    page.width = SW; page.height = SH;
    const c = page.getContext("2d");
    c.fillStyle = "#f1ecde";
    c.fillRect(0, 0, SW, SH);
    for (let i = 0; i < 40; i++) {
      const blot = c.createRadialGradient(0, 0, 0, 0, 0, 1);
      blot.addColorStop(0, `rgba(120,95,50,${between(0.02, 0.05)})`);
      blot.addColorStop(1, "rgba(120,95,50,0)");
      c.save();
      c.translate(between(0, SW), between(0, SH));
      c.scale(between(120, 340), between(80, 240));
      c.fillStyle = blot;
      c.beginPath(); c.arc(0, 0, 1, 0, Math.PI * 2); c.fill();
      c.restore();
    }
    c.fillStyle = "rgba(60, 74, 96, 0.10)";
    for (let x = 22; x < SW; x += 44) c.fillRect(x, 0, 1.5, SH);
    for (let y = 22; y < SH; y += 44) c.fillRect(0, y, SW, 1.5);

    const ink = colour.ink;
    const lines = visual.lines;
    const size = Math.max(...lines.map((l) => l.length)) > 16 ? 110 : 136;
    let y = 150;
    if (visual.kicker) {
      c.font = "800 30px Inter";
      c.letterSpacing = "5px";
      c.fillStyle = colour.signal;
      c.fillText(visual.kicker.toUpperCase(), 130, y);
      c.letterSpacing = "0px";
      y += 40;
    }
    lines.forEach((line, i) => {
      c.font = `900 ${size}px DocSerif, serif`;
      const w = c.measureText(line).width;
      c.save();
      c.translate(130 + (i % 2) * 34, y + size * 0.1);
      c.rotate([-0.012, 0.01, -0.006][i]);
      c.fillStyle = colour.highlight;
      c.fillRect(-20, 0, w + 40, size * 1.2);
      c.fillStyle = ink;
      c.textBaseline = "alphabetic";
      c.fillText(line, 0, size * 0.92);
      c.restore();
      y += size * 1.2 + 18;
    });
    y += 54;
    c.font = "600 46px Inter";
    c.fillStyle = ink;
    for (const text of visual.body ?? []) {
      c.fillStyle = colour.highlight;
      c.fillRect(134, y - 30, 26, 26);
      c.fillStyle = ink;
      c.fillText(text, 188, y);
      y += 74;
    }
    if (visual.year) {
      c.font = "900 84px DocSerif, serif";
      const w = c.measureText(visual.year).width;
      c.fillStyle = colour.highlight;
      c.fillRect(SW - 130 - w - 24, 70, w + 48, 104);
      c.fillStyle = ink;
      c.fillText(visual.year, SW - 130 - w, 150);
    }
    return page;
  }

  // The mesh: where each vertex lies on the flat page, in a ball, and how it buckles between.
  const N = (COLS + 1) * (ROWS + 1);
  const flatX = new Float32Array(N), flatY = new Float32Array(N), ballX = new Float32Array(N), ballY = new Float32Array(N);
  const buckleX = new Float32Array(N), buckleY = new Float32Array(N), delay = new Float32Array(N);
  for (let j = 0; j <= ROWS; j++) {
    for (let i = 0; i <= COLS; i++) {
      const n = j * (COLS + 1) + i;
      const u = (i / COLS) * 2 - 1, v = (j / ROWS) * 2 - 1;
      flatX[n] = (i / COLS) * SW; flatY[n] = (j / ROWS) * SH;
      const dx = u * Math.sqrt(1 - (v * v) / 2), dy = v * Math.sqrt(1 - (u * u) / 2);
      // Crumpled paper has an angular outline: straight edges that meet in corners, not a smooth
      // blob. The outline is a polygon with random corner distances, strongest at the rim.
      const rho = Math.hypot(dx, dy);
      const rim = clamp((rho - 0.45) / 0.55);
      const lump = 1 + 0.07 * (vn(u * 2.1 + 5, v * 2.1 + 2) - 0.5) * 2 + 0.2 * (outline(Math.atan2(dy, dx)) - 0.5) * 2 * rim * rim
        + 0.05 * (vn(u * 6.5 + 31, v * 6.5 + 7) - 0.5) * 2 * rim;
      ballX[n] = BALL.x + dx * BALL.r * lump;
      ballY[n] = BALL.y + dy * BALL.r * lump;
      buckleX[n] = (vn(u * 2.6 + 11, v * 2.6) - 0.5) * 2 * 150;
      buckleY[n] = (vn(u * 2.6, v * 2.6 + 23) - 0.5) * 2 * 120;
      delay[n] = 0.62 * (1 - clamp(Math.hypot(u * 0.75, v)));
    }
  }
  const px = new Float32Array(N), py = new Float32Array(N), crumple = new Float32Array(N);

  const C = document.createElement("canvas");
  C.width = Math.round(1920 * scale); C.height = Math.round(1080 * scale);
  const mesh = C.getContext("2d");
  mesh.imageSmoothingQuality = "high";
  // The folds go on their own canvases and replace what lies under each triangle, so the sliver
  // where two triangles overlap is not darkened twice and no grid shows in the paper.
  const shade = [0, 1].map(() => {
    const layer = document.createElement("canvas");
    layer.width = C.width; layer.height = C.height;
    const context = layer.getContext("2d");
    context.imageSmoothingQuality = "high";
    return { layer, context };
  });

  let page = null, folds = null;
  settle(() => { page = printPage(); folds = T.foldMaps(Math.round(SW / HALF), Math.round(SH / HALF)); });

  /** Draws the source triangle `s` of `image` onto the destination triangle `d`. */
  function triangle(ctx, image, sc, s, d, grow) {
    const [s0x, s0y, s1x, s1y, s2x, s2y] = s;
    const [d0x, d0y, d1x, d1y, d2x, d2y] = d;
    const det = (s1x - s0x) * (s2y - s0y) - (s2x - s0x) * (s1y - s0y);
    if (!det) return;
    const a = ((d1x - d0x) * (s2y - s0y) - (d2x - d0x) * (s1y - s0y)) / det;
    const c = ((d2x - d0x) * (s1x - s0x) - (d1x - d0x) * (s2x - s0x)) / det;
    const b = ((d1y - d0y) * (s2y - s0y) - (d2y - d0y) * (s1y - s0y)) / det;
    const dd = ((d2y - d0y) * (s1x - s0x) - (d1y - d0y) * (s2x - s0x)) / det;
    const cx = (d0x + d1x + d2x) / 3, cy = (d0y + d1y + d2y) / 3;
    ctx.save();
    ctx.beginPath();
    for (const [x, y, first] of [[d0x, d0y, true], [d1x, d1y], [d2x, d2y]]) {
      const l = Math.hypot(x - cx, y - cy) || 1;
      const ex = x + ((x - cx) / l) * grow, ey = y + ((y - cy) / l) * grow;
      if (first) ctx.moveTo(ex, ey); else ctx.lineTo(ex, ey);
    }
    ctx.closePath();
    ctx.clip();
    ctx.transform(a, b, c, dd, d0x - a * s0x - c * s0y, d0y - b * s0x - dd * s0y);
    ctx.drawImage(image, 0, 0, image.width * sc, image.height * sc);
    ctx.restore();
  }

  /** Lying flat: the page itself, at full sharpness, with the faint folds it keeps. */
  function lieFlat(settling) {
    g.save();
    g.shadowColor = "rgba(0,0,0,0.5)";
    g.shadowBlur = 46 * dpr; g.shadowOffsetY = 22 * dpr;
    g.drawImage(page, OX, OY);
    g.restore();
    const keep = 0.65 * settling;
    g.globalAlpha = Math.min(1, keep);
    g.drawImage(folds.dark, OX, OY, SW, SH);
    g.globalAlpha = Math.min(1, keep * 0.85);
    g.drawImage(folds.bright, OX, OY, SW, SH);
    g.globalAlpha = 1;
  }

  function render(t) {
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, 1920, 1080);
    const zoom = push(t);
    g.translate(960, 540); g.scale(zoom, zoom); g.translate(-960, -540);
    g.drawImage(desk, -40, -24, 2000, 1128);
    if (!page) return;
    const c = 1 - open(t);
    const settling = 1 - 0.3 * settleDown(t);
    if (c <= 0.0005) return lieFlat(settling);
    const flight = clamp(t / TOSS);
    const along = toss(t);
    const hop = 300 * Math.abs(Math.sin(Math.PI * 2.5 * flight)) * Math.pow(1 - flight, 1.5);
    const shiftX = -(1 - along) * 1250, shiftY = -hop;
    // Rocking on the desk while it waits for its sentence.
    const rock = t > TOSS * 0.8 ? 0.05 * Math.sin((t - TOSS * 0.8) * 2.4) * clamp((t - TOSS * 0.8) / 0.4) * c * c : 0;
    const turn = -0.55 * c + -(1 - along) * 11 * c + rock;
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
    let ballness = 0, loosest = 0;
    for (let n = 0; n < N; n++) {
      // Each part of the sheet moves over most of the opening: the middle loosens first and the
      // edges unfurl last, but all of it is moving from the start.
      const k = clamp((c - 0.5 * delay[n]) / 0.69);
      const m = k * k * (3 - 2 * k);
      crumple[n] = m;
      if (m > loosest) loosest = m;
      ballness += m;
      const fx = OX + flatX[n], fy = OY + flatY[n];
      const bump = Math.sin(Math.PI * m);
      let x = fx + (ballX[n] - fx) * m + buckleX[n] * bump;
      let y = fy + (ballY[n] - fy) * m + buckleY[n] * bump;
      // The ball turns as it opens.
      const rx = x - BALL.x, ry = y - BALL.y;
      x = BALL.x + (rx * cos - ry * sin) * m + rx * (1 - m);
      y = BALL.y + (rx * sin + ry * cos) * m + ry * (1 - m);
      px[n] = x + shiftX * m; py[n] = y + shiftY * m;
    }
    // Once the sheet is within a pixel of flat, hand over to the exact flat drawing.
    if (loosest < 0.001) return lieFlat(settling);
    ballness /= N;

    for (const ctx of [mesh, shade[0].context, shade[1].context]) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, C.width, C.height);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
    }
    shade[0].context.globalCompositeOperation = "copy";
    shade[1].context.globalCompositeOperation = "copy";
    const quads = [];
    for (let j = 0; j < ROWS; j++) {
      for (let i = 0; i < COLS; i++) {
        const a = j * (COLS + 1) + i, b = a + 1, d = a + COLS + 1, e = d + 1;
        quads.push([a, b, d], [b, e, d]);
      }
    }
    const pass = (ctx, image, sc, alphaAt, grow) => {
      for (const [a, b, d] of quads) {
        const alpha = alphaAt((crumple[a] + crumple[b] + crumple[d]) / 3);
        if (alpha <= 0.002) continue;
        ctx.globalAlpha = alpha;
        triangle(
          ctx, image, sc,
          [flatX[a], flatY[a], flatX[b], flatY[b], flatX[d], flatY[d]],
          [px[a], py[a], px[b], py[b], px[d], py[d]],
          grow,
        );
      }
      ctx.globalAlpha = 1;
    };
    pass(mesh, page, 1, () => 1, 0.6);
    const keep = 0.65 * settling;
    pass(shade[0].context, folds.dark, HALF, (m) => Math.min(1, (keep + (1 - keep) * m) * (1 + 0.9 * m)), 0.5);
    pass(shade[1].context, folds.bright, HALF, (m) => Math.min(1, (keep + (1 - keep) * m) * (1 + 0.9 * m) * 0.85), 0.5);
    mesh.setTransform(1, 0, 0, 1, 0, 0);
    mesh.drawImage(shade[0].layer, 0, 0);
    mesh.drawImage(shade[1].layer, 0, 0);
    mesh.setTransform(scale, 0, 0, scale, 0, 0);
    // A ball is round: darker toward its lower right rim.
    mesh.globalCompositeOperation = "source-atop";
    const sphere = mesh.createRadialGradient(BALL.x - 80, BALL.y - 100, 20, BALL.x, BALL.y, BALL.r * 1.25);
    sphere.addColorStop(0, "rgba(0,0,0,0)");
    sphere.addColorStop(0.55, `rgba(40,28,14,${0.1 * ballness})`);
    sphere.addColorStop(1, `rgba(30,20,10,${0.62 * ballness})`);
    mesh.fillStyle = sphere;
    mesh.fillRect(0, 0, 1920, 1080);
    mesh.globalCompositeOperation = "source-over";

    g.save();
    g.shadowColor = "rgba(0,0,0,0.55)";
    g.shadowBlur = (24 + 30 * (1 - ballness) - shiftY * 0.07) * dpr;
    g.shadowOffsetY = (16 + 8 * (1 - ballness) - shiftY * 0.12) * dpr;
    g.drawImage(C, 0, 0, 1920, 1080);
    g.restore();
  }
  on(render);
};

// The collage look shared by the drawn templates: printed paper, torn scraps, tape, pins,
// hand-drawn marks and faint printed matter in the margins. All of it is drawn here, and seeded
// from the scene's own parameters, so a scene looks the same on every render and unlike its
// neighbours.
(() => {
  const T = window.TOOLKIT;
  const { visual, duration, stage, colour, ease, clamp, el, svg, drawing, canvas, place, on, tween } = T;
  const SCRAP = "#fbf8f1";

  let seed = 2166136261;
  for (const c of JSON.stringify(visual)) seed = Math.imul(seed ^ c.charCodeAt(0), 16777619) >>> 0;
  /** Mulberry32: the next number from 0 to 1. */
  function random() {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let v = Math.imul(seed ^ (seed >>> 15), seed | 1);
    v ^= v + Math.imul(v ^ (v >>> 7), v | 61);
    return ((v ^ (v >>> 14)) >>> 0) / 4294967296;
  }
  const between = (a, b) => a + (b - a) * random();

  /** A random-number generator private to the scene, so shading never disturbs the layout's own sequence. */
  function seeded() {
    let state = 2166136261;
    for (const c of JSON.stringify(visual)) state = Math.imul(state ^ c.charCodeAt(0), 16777619) >>> 0;
    return () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296);
  }
  /** Smooth value noise. */
  function noise(rnd) {
    const table = Float32Array.from({ length: 256 * 256 }, rnd);
    return (x, y) => {
      const xi = Math.floor(x), yi = Math.floor(y);
      const fx = x - xi, fy = y - yi;
      const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
      const at = (i, j) => table[((j & 255) << 8) | (i & 255)];
      const top = at(xi, yi) + (at(xi + 1, yi) - at(xi, yi)) * sx;
      const bottom = at(xi, yi + 1) + (at(xi + 1, yi + 1) - at(xi, yi + 1)) * sx;
      return top + (bottom - top) * sy;
    };
  }

  /**
   * The height of a crumpled sheet `width` by `height` pixels, as a function of position, in
   * pixels. Real crumpled paper is cut up by long, nearly straight creases that cross each other
   * and fade out at their ends, leaving broad panels that tilt each their own way, with small
   * crinkles between. So the height is a sum of crease lines at three sizes (each a valley or a
   * ridge, sharp along its line and easing out to either side), low-relief faceted crinkles, and a
   * broad swell. `fine` false leaves out what is too small for a mesh to show.
   */
  function creases(width, height = width * 0.5625, rnd = seeded()) {
    const vn = noise(rnd);
    const W = width;
    const lines = [];
    for (const [count, L0, L1, R0, R1, a0, a1] of [
      [30, 0.14, 0.5, 0.045, 0.1, 0.1, 0.2],
      [110, 0.04, 0.16, 0.016, 0.04, 0.08, 0.17],
      [300, 0.012, 0.045, 0.006, 0.014, 0.06, 0.13],
    ]) {
      for (let n = 0; n < count; n++) {
        const angle = rnd() * Math.PI;
        const half = W * (L0 + (L1 - L0) * rnd()) / 2;
        const reach = W * (R0 + (R1 - R0) * rnd());
        lines.push({
          cx: (rnd() * 1.2 - 0.1) * W, cy: (rnd() * 1.2 - 0.1) * height,
          dx: Math.cos(angle), dy: Math.sin(angle), half, reach,
          depth: (a0 + (a1 - a0) * rnd()) * reach * (rnd() < 0.6 ? -1 : 1),
          small: R1 < 0.02,
        });
      }
    }
    // Each line is listed in the cells its reach covers, so a point looks only at lines near it.
    const B = W * 0.05, cols = Math.ceil(W / B) + 1, rows = Math.ceil(height / B) + 1;
    const cells = Array.from({ length: cols * rows }, () => []);
    lines.forEach((line, index) => {
      const ex = Math.abs(line.dx) * line.half + line.reach, ey = Math.abs(line.dy) * line.half + line.reach;
      for (let j = Math.max(0, Math.floor((line.cy - ey) / B)); j <= Math.min(rows - 1, Math.floor((line.cy + ey) / B)); j++) {
        for (let i = Math.max(0, Math.floor((line.cx - ex) / B)); i <= Math.min(cols - 1, Math.floor((line.cx + ex) / B)); i++) cells[j * cols + i].push(index);
      }
    });
    // Crinkles: two triangulated grids of random heights, at a low relief.
    const facets = [0.03, 0.014].map((scale, o) => {
      const G = W * scale;
      const angle = rnd() * Math.PI;
      const span = Math.ceil((3.2 * W) / G) + 6;
      const heights = Float32Array.from({ length: span * span }, () => (rnd() * 2 - 1) * G * [0.05, 0.045][o]);
      const flips = Uint8Array.from({ length: span * span }, () => (rnd() < 0.5 ? 1 : 0));
      return { G, cos: Math.cos(angle), sin: Math.sin(angle), span, heights, flips, ox: rnd(), oy: rnd(), bend: G * 0.2, f: 1 / (1.8 * G) };
    });
    const swell = W * 0.012, broad = 1 / (W * 0.35);
    return (x, y, fine = true) => {
      let total = swell * (vn(x * broad + 3, y * broad + 5) - 0.5) * 2;
      const cell = cells[Math.min(rows - 1, Math.max(0, Math.floor(y / B))) * cols + Math.min(cols - 1, Math.max(0, Math.floor(x / B)))];
      for (const index of cell) {
        const line = lines[index];
        if (!fine && line.small) continue;
        const px = x - line.cx, py = y - line.cy;
        const across = Math.abs(px * line.dy - py * line.dx);
        if (across >= line.reach) continue;
        const along = Math.abs(px * line.dx + py * line.dy);
        if (along >= line.half) continue;
        const end = Math.min(1, (line.half - along) / (0.4 * line.half));
        const u = 1 - across / line.reach;
        total += line.depth * u * u * end * end * (3 - 2 * end);
      }
      if (!fine) return total;
      for (let o = 0; o < facets.length; o++) {
        const { G, cos, sin, span, heights, flips, ox, oy, bend, f } = facets[o];
        const wx = x + bend * (vn(x * f + o * 17, y * f) - 0.5) * 2;
        const wy = y + bend * (vn(x * f, y * f + o * 29) - 0.5) * 2;
        const qx = (wx * cos + wy * sin) / G + ox + span / 2, qy = (wy * cos - wx * sin) / G + oy + span / 2;
        const i = Math.floor(qx), j = Math.floor(qy), fx = qx - i, fy = qy - j;
        const k = j * span + i;
        const h00 = heights[k], h10 = heights[k + 1], h01 = heights[k + span], h11 = heights[k + span + 1];
        if (flips[k]) {
          total += fx + fy < 1 ? h00 + (h10 - h00) * fx + (h01 - h00) * fy : h11 + (h01 - h11) * (1 - fx) + (h10 - h11) * (1 - fy);
        } else {
          total += fx > fy ? h00 + (h10 - h00) * fx + (h11 - h10) * fy : h00 + (h11 - h01) * fx + (h01 - h00) * fy;
        }
      }
      return total;
    };
  }

  /**
   * The folds, as two maps in sheet space: shadow (warm dark, with alpha) and light (cream, with
   * alpha). Facets of the crease field are lit from the top left, so each takes one flat tone and
   * the tone changes sharply at a crease; valleys also carry a thin dark line and ridges a thin
   * light one, as the creases of a real sheet do.
   */
  function foldMaps(w, h) {
    const height = creases(w, h);
    const clamp = (v) => Math.min(1, Math.max(0, v));
    const field = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) field[y * w + x] = height(x, y);
    const light = (() => { const v = [-0.55, -0.62, 0.56]; const n = Math.hypot(...v); return v.map((q) => q / n); })();
    const lit = new Float32Array(w * h), bend = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const gx = (field[i + 1] - field[i - 1]) * 0.5, gy = (field[i + w] - field[i - w]) * 0.5;
        lit[i] = (-gx * light[0] - gy * light[1] + light[2]) / Math.sqrt(1 + gx * gx + gy * gy);
        bend[i] = field[i + 1] + field[i - 1] + field[i + w] + field[i - w] - 4 * field[i];
      }
    }
    let mean = 0;
    for (const v of lit) mean += v;
    mean /= lit.length;
    let spread = 0;
    for (const v of lit) spread += (v - mean) ** 2;
    spread = Math.sqrt(spread / lit.length) || 1;
    const sharp = w / 1920;
    const dark = new ImageData(w, h), bright = new ImageData(w, h);
    for (let i = 0; i < lit.length; i++) {
      const z = (lit[i] - mean) / spread;
      const valley = clamp(bend[i] * 0.9 / sharp), ridge = clamp(-bend[i] * 0.7 / sharp);
      const shadow = clamp(0.03 + 0.2 * Math.max(0, -z) + 0.4 * valley);
      const glow = clamp(0.2 * Math.max(0, z) + 0.45 * ridge);
      const k = i * 4;
      dark.data[k] = 46; dark.data[k + 1] = 34; dark.data[k + 2] = 22; dark.data[k + 3] = Math.round(shadow * 255 * 0.85);
      bright.data[k] = 255; bright.data[k + 1] = 253; bright.data[k + 2] = 246; bright.data[k + 3] = Math.round(glow * 255 * 0.9);
    }
    const make = (data) => {
      const canvasElement = document.createElement("canvas");
      canvasElement.width = w; canvasElement.height = h;
      canvasElement.getContext("2d").putImageData(data, 0, 0);
      return canvasElement;
    };
    return { dark: make(dark), bright: make(bright) };
  }

  /**
   * Lays the crumpled shading over `parent`, which is `width` by `height` stage pixels. The paper
   * starts tightly crumpled and relaxes over the first second and a half, as the text arrives;
   * it never goes fully flat.
   */
  function wrinkle(parent, width, height, { rest = 0.65 } = {}) {
    // Full size, so the creases stay sharp.
    const maps = foldMaps(Math.round(width), Math.round(height));
    const layers = [maps.dark, maps.bright].map((texture, i) => {
      Object.assign(texture.style, { position: "absolute", left: "0", top: "0", width: `${width}px`, height: `${height}px` });
      parent.appendChild(texture);
      return { texture, strength: i ? 0.85 : 1 };
    });
    const relax = tween(0.15, 1.5, ease.inOut);
    on((t) => {
      const p = relax(t);
      for (const { texture, strength } of layers) {
        texture.style.opacity = strength * (1 - (1 - rest) * p);
        // The sheet is pulled very slightly out of shape while it is still crumpled.
        texture.style.transform = `scale(${1 + 0.035 * (1 - p)})`;
      }
    });
    return layers;
  }

  /** A choice private to the scene: the same scene always gets the same one, and drawing it never moves the layout. */
  function choose(salt, options) {
    let state = 2166136261;
    for (const c of salt + JSON.stringify(visual)) state = Math.imul(state ^ c.charCodeAt(0), 16777619) >>> 0;
    state = Math.imul(state ^ (state >>> 13), 0x5bd1e995) >>> 0;
    return options[((state ^ (state >>> 15)) >>> 0) % options.length];
  }

  const PAPERS = ["graph", "plain", "dots", "lined", "sepia"];
  /**
   * A creased sheet of paper filling the frame: graph paper, plain, a dot grid, a ruled notebook
   * page or aged sepia newsprint, chosen per scene. Call before anything else is added.
   */
  function paper(parent = stage, kind = choose("paper", PAPERS)) {
    const g = canvas(parent);
    g.fillStyle = kind === "sepia" ? "#e3d3b0" : kind === "plain" ? "#f2ece0" : colour.paper;
    g.fillRect(0, 0, 1920, 1080);
    // Warm stains; the folds themselves come from wrinkle().
    for (let i = 0; i < (kind === "sepia" ? 70 : 40); i++) {
      const blot = g.createRadialGradient(0, 0, 0, 0, 0, 1);
      const tone = kind === "sepia" ? between(0.04, 0.1) : between(0.02, 0.05);
      blot.addColorStop(0, `rgba(120, 95, 50, ${tone})`);
      blot.addColorStop(1, "rgba(120, 95, 50, 0)");
      g.save();
      g.translate(between(0, 1920), between(0, 1080));
      g.scale(between(120, 340), between(80, 240));
      g.fillStyle = blot;
      g.beginPath();
      g.arc(0, 0, 1, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
    g.filter = "none";
    if (kind === "graph") {
      g.fillStyle = "rgba(60, 74, 96, 0.1)";
      for (let x = 24; x < 1920; x += 48) g.fillRect(x, 0, 1.5, 1080);
      for (let y = 12; y < 1080; y += 48) g.fillRect(0, y, 1920, 1.5);
    } else if (kind === "dots") {
      g.fillStyle = "rgba(60, 74, 96, 0.28)";
      for (let x = 30; x < 1920; x += 40) for (let y = 30; y < 1080; y += 40) g.fillRect(x - 1.5, y - 1.5, 3, 3);
    } else if (kind === "lined") {
      g.fillStyle = "rgba(70, 110, 170, 0.22)";
      for (let y = 96; y < 1080; y += 54) g.fillRect(0, y, 1920, 2);
      g.fillStyle = "rgba(220, 80, 70, 0.32)";
      g.fillRect(150, 0, 2, 1080);
    } else if (kind === "sepia") {
      // Old newsprint: faint columns of type, printed and faded.
      const r = seeded();
      g.fillStyle = "rgba(70, 50, 25, 0.07)";
      for (let column = 0; column < 7; column++) {
        for (let y = 40; y < 1060; y += 15) {
          if (r() < 0.06) continue;
          g.fillRect(40 + column * 270, y, column === 6 ? 200 : 200 + 40 * r(), 5);
        }
      }
    }
    const shade = g.createRadialGradient(960, 540, 500, 960, 540, 1200);
    shade.addColorStop(0, "rgba(80, 60, 30, 0)");
    shade.addColorStop(1, `rgba(80, 60, 30, ${kind === "sepia" ? 0.38 : 0.22})`);
    g.fillStyle = shade;
    g.fillRect(0, 0, 1920, 1080);
    wrinkle(parent, 1920, 1080);
    return kind;
  }

  const SURFACES = ["dusk", "navy", "yellow", "coral", "sepia", "wood", "cork", "concrete", "mat", "kraft"];
  /**
   * What the paper lies on, as a canvas `w` by `h`: a dusk gradient; a flat colour field (navy,
   * warm yellow, coral) with a halftone sweep; aged sepia newsprint; or a real surface (a wooden
   * desk, a cork board, concrete, a green cutting mat, kraft paper). Chosen per scene.
   */
  function surface(kind = choose("surface", SURFACES), w = 1920, h = 1080) {
    const out = document.createElement("canvas");
    out.width = w; out.height = h;
    const g = out.getContext("2d");
    const rnd = seeded();
    const vn = noise(rnd);
    const fbm = (x, y) => 0.55 * vn(x, y) + 0.3 * vn(x * 2.1 + 7, y * 2.1) + 0.15 * vn(x * 4.3, y * 4.3 + 3);
    /** Fills the canvas pixel by pixel at half size, then scales it up: these are out-of-focus backgrounds. */
    const pixels = (shade) => {
      const sw = Math.ceil(w / 2), sh = Math.ceil(h / 2);
      const small = document.createElement("canvas");
      small.width = sw; small.height = sh;
      const c = small.getContext("2d");
      const image = c.createImageData(sw, sh);
      for (let y = 0; y < sh; y++) {
        for (let x = 0; x < sw; x++) {
          const [r, gr, b] = shade(x * 2, y * 2);
          const k = (y * sw + x) * 4;
          image.data[k] = r; image.data[k + 1] = gr; image.data[k + 2] = b; image.data[k + 3] = 255;
        }
      }
      c.putImageData(image, 0, 0);
      g.imageSmoothingQuality = "high";
      g.drawImage(small, 0, 0, w, h);
    };
    const mix = (a, b, p) => a.map((v, i) => v + (b[i] - v) * p);
    const halftone = (ink, alpha) => {
      // Dots that swell towards one corner, as in a printed gradient.
      const [fx, fy] = [rnd() < 0.5 ? 0 : w, rnd() < 0.5 ? 0 : h];
      g.fillStyle = ink;
      g.globalAlpha = alpha;
      for (let y = 0; y < h + 24; y += 22) {
        for (let x = (y / 22) % 2 ? 11 : 0; x < w + 24; x += 22) {
          const r = 9 * Math.max(0, 1 - Math.hypot(x - fx, y - fy) / (w * 0.8));
          if (r < 0.6) continue;
          g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
        }
      }
      g.globalAlpha = 1;
    };
    const flat = (base, ink) => {
      g.fillStyle = base;
      g.fillRect(0, 0, w, h);
      halftone(ink, 0.5);
    };
    if (kind === "dusk") {
      const sky = g.createLinearGradient(0, 0, w, h);
      sky.addColorStop(0, "#3b1240"); sky.addColorStop(0.48, "#141b3d"); sky.addColorStop(1, "#0b2a52");
      g.fillStyle = sky;
      g.fillRect(0, 0, w, h);
    } else if (kind === "navy") flat("#1d2b4f", "#2c3f6b");
    else if (kind === "yellow") flat(colour.highlight, "#e0a722");
    else if (kind === "coral") flat("#ef7f62", "#d9664a");
    else if (kind === "sepia") {
      pixels((x, y) => mix([196, 170, 124], [228, 211, 172], fbm(x / 260, y / 260)).map((v) => v * (0.94 + 0.06 * vn(x / 9, y / 9))));
      g.fillStyle = "rgba(60, 40, 20, 0.09)";
      for (let column = 0; column < 8; column++) for (let y = 60; y < h; y += 16) g.fillRect(30 + column * 250, y, 180 + 45 * rnd(), 5);
    } else if (kind === "wood") {
      const boards = Array.from({ length: Math.ceil(h / 190) + 1 }, () => ({ tint: rnd() * 0.5 - 0.25, phase: rnd() * 40 }));
      pixels((x, y) => {
        const row = Math.floor(y / 190), board = boards[row];
        const local = y - row * 190;
        const grain = local * 0.09 + 9 * fbm(x / 520 + board.phase, local / 60) + board.phase;
        const ring = 0.5 + 0.5 * Math.sin(grain * 2.2);
        const streak = vn(x / 140 + board.phase, y / 2.5);
        const base = mix([58, 34, 20], [118, 74, 42], 0.35 + 0.35 * ring * ring + 0.2 * streak + board.tint);
        return local < 3 ? base.map((v) => v * 0.45) : base;
      });
    } else if (kind === "cork") {
      pixels((x, y) => {
        const grit = vn(x / 3.1, y / 3.1), clump = fbm(x / 40, y / 40);
        const base = mix([132, 92, 52], [196, 150, 98], 0.25 + 0.5 * grit + 0.25 * clump);
        return grit > 0.86 ? base.map((v) => v * 0.6) : base;
      });
    } else if (kind === "concrete") {
      pixels((x, y) => {
        const v = 0.55 * fbm(x / 300, y / 300) + 0.3 * vn(x / 12, y / 12) + 0.15 * vn(x / 3, y / 3);
        const pit = vn(x / 5 + 40, y / 5) > 0.93 ? 0.7 : 1;
        return mix([112, 110, 106], [170, 167, 160], v).map((c) => c * pit);
      });
    } else if (kind === "mat") {
      pixels((x, y) => mix([34, 92, 70], [50, 118, 90], fbm(x / 400, y / 400)));
      g.strokeStyle = "rgba(190, 235, 210, 0.28)";
      for (let x = 0; x < w; x += 36) { g.lineWidth = x % 180 ? 1 : 2.5; g.beginPath(); g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, h); g.stroke(); }
      for (let y = 0; y < h; y += 36) { g.lineWidth = y % 180 ? 1 : 2.5; g.beginPath(); g.moveTo(0, y + 0.5); g.lineTo(w, y + 0.5); g.stroke(); }
      g.lineWidth = 1.5;
      g.strokeStyle = "rgba(190, 235, 210, 0.18)";
      for (let x = -h; x < w; x += 360) { g.beginPath(); g.moveTo(x, h); g.lineTo(x + h, 0); g.stroke(); }
    } else {
      pixels((x, y) => mix([150, 108, 64], [196, 150, 100], 0.6 * fbm(x / 180, y / 180) + 0.4 * vn(x / 4, y / 1.2)));
      g.lineWidth = 1;
      for (let i = 0; i < 2600; i++) {
        const [x, y, a, l] = [rnd() * w, rnd() * h, rnd() * Math.PI, 6 + rnd() * 22];
        g.strokeStyle = rnd() < 0.5 ? "rgba(90, 55, 25, 0.18)" : "rgba(235, 205, 160, 0.2)";
        g.beginPath(); g.moveTo(x, y); g.lineTo(x + l * Math.cos(a), y + l * Math.sin(a)); g.stroke();
      }
    }
    // Light falls off towards the edges of the desk.
    const vignette = g.createRadialGradient(w / 2, h / 2, h * 0.35, w / 2, h / 2, w * 0.68);
    vignette.addColorStop(0, "rgba(0, 0, 0, 0)");
    vignette.addColorStop(1, `rgba(0, 0, 0, ${["yellow", "coral"].includes(kind) ? 0.18 : 0.42})`);
    g.fillStyle = vignette;
    g.fillRect(0, 0, w, h);
    out.dataset.kind = kind;
    return out;
  }

  /** The outline of a piece torn from a sheet, as a clip path that follows the box's size. */
  function tornEdge() {
    const points = [];
    for (let i = 0; i <= 28; i++) points.push(`${(i / 28) * 100}% ${between(0, 9)}px`);
    for (let i = 1; i < 6; i++) points.push(`calc(100% - ${between(0, 11)}px) ${(i / 6) * 100}%`);
    for (let i = 28; i >= 0; i--) points.push(`${(i / 28) * 100}% calc(100% - ${between(0, 9)}px)`);
    for (let i = 5; i > 0; i--) points.push(`${between(0, 11)}px ${(i / 6) * 100}%`);
    return `polygon(${points.join(", ")})`;
  }

  /** A torn scrap that is as large as what is put inside it. */
  function torn(parent, className = "", fill = SCRAP) {
    const box = el(parent, `scrap ${className}`);
    const sheet = el(el(box, "scrap-shadow"), "scrap-paper");
    sheet.style.background = fill;
    sheet.style.clipPath = tornEdge();
    return box;
  }

  /** White capitals on a black strip, printed slightly out of register. */
  function chip(parent, text) {
    const element = el(parent, "chip", text);
    element.dataset.text = text;
    return element;
  }

  function tape(parent, style, angle) {
    const strip = place(el(parent, "tape"), style);
    strip.style.transform = `rotate(${angle}deg)`;
    return strip;
  }

  /** Puts something down on the page: quick, from the side, then settling into its tilt. */
  function drop(element, start, { x = 0, y = 40, tilt = 0 } = {}) {
    const land = tween(start, 0.55);
    on((t) => {
      const p = land(t);
      const rest = clamp((t - start) / Math.max(1, duration - start));
      element.style.opacity = clamp((t - start) / 0.18);
      element.style.transform =
        `translate(${x * (1 - p)}px, ${y * (1 - p)}px) rotate(${tilt + (1 - p) * 5 * Math.sign(tilt || 1) + rest * 0.5}deg) ` +
        `scale(${1.07 - 0.07 * p})`;
    });
    return element;
  }

  /**
   * Camera drift at the same pace in every scene, whatever its length: it starts at a fixed speed
   * and eases off towards `reach`, so a long scene neither races nor runs away, and a short one
   * does not crawl. `seconds` is how long it takes to cover most of the way.
   */
  const drift = (reach, seconds = 14) => (t) => reach * (1 - Math.exp(-Math.max(0, t) / seconds));

  /** A slow push into the whole composition, so a settled frame never stands still. */
  function push(layer, amount = 0.04) {
    layer.style.willChange = "transform";
    const grow = drift(amount * 1.6);
    on((t) => (layer.style.transform = `scale(${1 + grow(t)})`));
    return layer;
  }

  const boiling = new WeakSet();
  /** Marks redrawn a few times a second, as in stop motion. */
  function boil(art) {
    if (boiling.has(art)) return;
    boiling.add(art);
    const offsets = Array.from({ length: 5 }, () => [between(-2.2, 2.2), between(-2.2, 2.2)]);
    on((t) => (art.style.transform = `translate(${offsets[Math.floor(t * 4) % 5].join("px, ")}px)`));
  }

  /** A line drawn by hand, appearing stroke first. */
  function stroke(art, points, start, { color = colour.signal, width = 7, seconds = 0.8 } = {}) {
    boil(art);
    const path = svg(art, "path", {
      d: `M ${points.map((p) => p.map((v) => v.toFixed(1)).join(" ")).join(" L ")}`,
      fill: "none", stroke: color, "stroke-width": width, "stroke-linecap": "round", "stroke-linejoin": "round",
      pathLength: 1, "stroke-dasharray": "1 1",
    });
    const drawn = tween(start, seconds, ease.inOut);
    on((t) => {
      const p = drawn(t);
      path.style.display = p > 0 ? "" : "none";
      path.setAttribute("stroke-dashoffset", 1 - p);
    });
    return path;
  }

  /** A loop round a box, overshooting where it started. */
  function circle(art, { x, y, w, h }, start, options) {
    const from = between(-2.8, -2.2);
    const points = Array.from({ length: 71 }, (_, i) => {
      const angle = from + (i / 70) * Math.PI * 2.18;
      const swell = 1 + (i / 70) * 0.07 + Math.sin(angle * 3) * 0.015;
      return [x + w / 2 + (w / 2) * swell * Math.cos(angle), y + h / 2 + (h / 2) * swell * Math.sin(angle)];
    });
    stroke(art, points, start, options);
  }

  function underline(art, { x, y, w }, start, options) {
    const line = (offset, from, to) =>
      Array.from({ length: 21 }, (_, i) => {
        const along = from + ((to - from) * i) / 20;
        return [x + w * along, y + offset + Math.sin(along * Math.PI * 1.6) * 7 - along * 8];
      });
    stroke(art, line(0, 0, 1), start, options);
    stroke(art, line(16, 0.18, 0.86), start + 0.5, options);
  }

  /** A curved arrow from one point to another. */
  function arrow(art, from, to, start, { bend = 0.3, ...options } = {}) {
    const middle = [(from[0] + to[0]) / 2 - (to[1] - from[1]) * bend, (from[1] + to[1]) / 2 + (to[0] - from[0]) * bend];
    const curve = (p) => [0, 1].map((i) => (1 - p) ** 2 * from[i] + 2 * (1 - p) * p * middle[i] + p ** 2 * to[i]);
    stroke(art, Array.from({ length: 31 }, (_, i) => curve(i / 30)), start, options);
    const heading = Math.atan2(to[1] - middle[1], to[0] - middle[0]);
    const barb = (side) => [to[0] - 34 * Math.cos(heading + side), to[1] - 34 * Math.sin(heading + side)];
    stroke(art, [barb(0.55), to, barb(-0.55)], start + (options.seconds ?? 0.8), { ...options, seconds: 0.25 });
  }

  /** Red string between pins, as on an investigator's board. The string goes on `under`. */
  function pins(art, under, points, start) {
    points.slice(1).forEach((point, i) => stroke(under, [points[i], point], start + i * 0.6, { width: 4, seconds: 0.6 }));
    points.forEach(([x, y], i) => {
      const pin = svg(art, "g");
      svg(pin, "circle", { cx: x + 5, cy: y + 7, r: 15, fill: "rgba(40, 20, 10, 0.3)" });
      svg(pin, "circle", { cx: x, cy: y, r: 16, fill: colour.signal });
      svg(pin, "circle", { cx: x - 5, cy: y - 5, r: 5, fill: "rgba(255, 255, 255, 0.65)" });
      const land = tween(start + i * 0.6 - 0.1, 0.3);
      on((t) => (pin.style.opacity = land(t)));
    });
  }

  // Printed matter in the margins. Columns are bars, not words: decoration must claim nothing.
  const KINDS = {
    columns(box) {
      const sheet = torn(box, "", "#f7f2e6");
      place(sheet, { left: -170, top: -150, width: 340, height: 300 });
      const art = drawing(sheet);
      svg(art, "rect", { x: 30, y: 28, width: 250, height: 18, fill: "rgba(23, 24, 28, 0.55)" });
      for (let column = 0; column < 3; column++) {
        for (let row = 0; row < 19; row++) {
          svg(art, "rect", {
            x: 30 + column * 98, y: 66 + row * 11, width: row % 7 === 6 ? between(30, 60) : between(74, 86), height: 4,
            fill: "rgba(23, 24, 28, 0.3)",
          });
        }
      }
      return between(-0.25, 0.25);
    },
    dial(box) {
      const art = drawing(box);
      const ink = "rgba(23, 24, 28, 0.35)";
      for (const r of [190, 150, 62]) svg(art, "circle", { cx: 0, cy: 0, r, fill: "none", stroke: ink, "stroke-width": 2.5 });
      for (let i = 0; i < 72; i++) {
        const a = (i / 72) * Math.PI * 2;
        const inner = i % 9 ? 176 : 62;
        svg(art, "line", {
          x1: inner * Math.cos(a), y1: inner * Math.sin(a), x2: 190 * Math.cos(a), y2: 190 * Math.sin(a),
          stroke: ink, "stroke-width": 2,
        });
      }
      return 3;
    },
    burst(box) {
      const art = drawing(box);
      for (let i = 0; i < 4; i++) {
        svg(art, "rect", { x: -130, y: -24, width: 260, height: 48, fill: colour.signal, transform: `rotate(${i * 45})` });
      }
      return 6;
    },
    dots(box) {
      const art = drawing(box);
      for (let x = -9; x <= 9; x++) {
        for (let y = -9; y <= 9; y++) {
          const r = 8 * (1 - Math.hypot(x, y) / 10);
          if (r > 0.8) svg(art, "circle", { cx: x * 22, cy: y * 22, r, fill: colour.ink, opacity: 0.35 });
        }
      }
      return 0.4;
    },
    sun(box) {
      const art = drawing(box);
      svg(art, "circle", { cx: 0, cy: 0, r: 190, fill: colour.highlight });
      return 0;
    },
  };

  /** Three pieces in the corners the text leaves free, each drifting at its own pace. */
  function ornaments(parent = stage) {
    const kinds = Object.keys(KINDS);
    for (let i = kinds.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [kinds[i], kinds[j]] = [kinds[j], kinds[i]];
    }
    [[1810, 90], [1800, 1010], [70, 1030]].forEach(([x, y], i) => {
      const box = place(el(parent, "ornament"), { left: x, top: y });
      const spin = KINDS[kinds[i]](box);
      const turn = between(-12, 12);
      const [vx, vy] = [between(-5, 5), between(-5, 5)];
      on((t) => (box.style.transform = `translate(${vx * t}px, ${vy * t}px) rotate(${turn + spin * t}deg)`));
    });
  }

  /** Columns of type: the documentary's own narration, or bars where there is none. */
  function newsprint(parent, copy, columns) {
    const sheet = el(parent, "columns");
    sheet.style.columnCount = columns;
    if (copy) {
      sheet.textContent = Array(Math.ceil(9000 / copy.length)).fill(copy).join(" ¶ ");
    } else {
      sheet.classList.add("bars");
    }
    return sheet;
  }

  const TONES = ["paper", "ink", "desk"];
  /**
   * What lies behind a card: a page of the paper, a dark one, or cuttings on a coloured desk.
   * It drifts and turns slowly, so there is depth behind what is being read.
   */
  function backdrop(press = visual.press, tone = TONES[Math.floor(random() * 3)]) {
    paper();
    const layer = el(stage, `backdrop ${tone}`);
    const tilt = between(1.2, 2.8) * (random() < 0.5 ? -1 : 1);
    // Only the direction differs between scenes; the speed is the same everywhere.
    // Two draws, as before, so the rest of each scene's layout stays as it was.
    const [aim] = [random(), random()];
    const heading = -Math.PI * (0.15 + 0.7 * aim);
    const travel = drift(80);
    const grow = drift(0.08);
    on((t) => {
      const d = travel(t);
      layer.style.transform = `translate(${d * Math.cos(heading)}px, ${d * Math.sin(heading)}px) rotate(${tilt}deg) scale(${1.02 + grow(t)})`;
    });
    layer.style.willChange = "transform";
    const page = (box, columns, masthead) => {
      const sheet = place(el(layer, "page"), box);
      if (masthead && press) {
        el(sheet, "masthead", press.masthead);
        el(sheet, "dateline", press.section ?? "");
      } else {
        el(sheet, "banner");
      }
      newsprint(sheet, press?.copy, columns);
      return sheet;
    };
    if (tone === "desk") {
      const desk = surface(undefined, 2080, 1240);
      desk.className = "surface";
      layer.prepend(desk);
      page({ left: -90, top: -60, width: 760, height: 520, transform: "rotate(-5deg)" }, 3, true);
      page({ left: 1330, top: 640, width: 700, height: 560, transform: "rotate(6deg)" }, 3, false);
      page({ left: 1450, top: -150, width: 560, height: 420, transform: "rotate(9deg)" }, 2, false);
    } else {
      page({ left: -60, top: -20, width: 2040, height: 1200 }, 6, true);
      el(layer, "wash");
    }
    return tone;
  }

  /** A sheet that has been crumpled and smoothed out: shaded folds, and sometimes a turned-up corner. */
  function crumple(paper) {
    const W = 1808, H = 1008;
    wrinkle(paper, W, H);
    if (random() < 0.6) {
      const art = svg(paper, "svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}` });
      Object.assign(art.style, { position: "absolute", left: "0", top: "0", overflow: "hidden" });
      const corner = Math.floor(random() * 4);
      const size = between(110, 190);
      const [x, y] = [corner % 2 ? W : 0, corner < 2 ? 0 : H];
      const [sx, sy] = [corner % 2 ? -1 : 1, corner < 2 ? 1 : -1];
      svg(art, "polygon", { points: `${x},${y} ${x + sx * size},${y} ${x},${y + sy * size * 0.85}`, fill: "#d9cfb8" });
      svg(art, "line", { x1: x + sx * size, y1: y, x2: x, y2: y + sy * size * 0.85, stroke: "rgba(40,30,10,0.35)", "stroke-width": 3 });
    }
  }

  /** A clean sheet laid over the newspaper, for what has to be read closely: charts and dates. */
  function sheet() {
    backdrop(visual.press, "desk");
    const page = torn(stage, "chart-sheet");
    crumple(page.querySelector(".scrap-paper"));
    tape(page, { left: 60, top: -20 }, -4);
    tape(page, { right: 60, top: -20 }, 5);
    drop(page, 0, { y: 30 });
  }

  /** How much a dim picture has to be brightened to print; transparent parts do not count. */
  function lift(img) {
    const sample = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    sample.drawImage(img, 0, 0, 40, 24);
    const { data } = sample.getImageData(0, 0, 40, 24);
    let light = 0;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      light += (data[i] + data[i + 1] + data[i + 2]) / 3;
      count++;
    }
    return Math.min(3, Math.max(1.05, 120 / (light / (count || 1) + 1)));
  }

  /** A subject cut out of its picture, black and white with a yellow edge, standing on the page. */
  function figure(parent, image, right, start) {
    const [w, h] = T.scene.sizes[image.file];
    // A person or a volcano stands on the bottom edge; a ship floats in the middle.
    const tall = w / h < 1.4;
    const scale = Math.min(660 / w, (tall ? 880 : 560) / h);
    const size = { width: Math.round(w * scale), height: Math.round(h * scale) };
    const left = right - size.width;
    const top = tall ? 1080 - size.height : Math.round((1080 - size.height) / 2);
    const across = Math.max(size.width, size.height) * 0.78;
    const spot = place(el(parent, "spot"), {
      left: left + (size.width - across) / 2, top: top + (size.height - across) / 2, width: across, height: across,
    });
    spot.style.background = random() < 0.5 ? colour.signal : colour.highlight;
    drop(spot, start - 0.2, { y: 0, tilt: 0 });
    const box = place(el(parent, "figure-cut"), { left, top, ...size });
    const img = document.createElement("img");
    img.src = T.scene.images[image.file];
    box.appendChild(img);
    const edge = [[7, 0], [-7, 0], [0, 7], [0, -7]].map(([x, y]) => `drop-shadow(${x}px ${y}px 0 ${colour.highlight})`);
    T.settle(() => {
      img.style.filter = `grayscale(1) brightness(${lift(img).toFixed(2)}) contrast(1.15) ${edge.join(" ")} drop-shadow(0 18px 22px rgba(0, 0, 0, 0.45))`;
    });
    const rise = tween(start, 0.8);
    on((t) => {
      box.style.opacity = clamp((t - start) / 0.2);
      box.style.transform = `translateY(${(1 - rise(t)) * 220}px) scale(${1 + 0.06 * clamp((t - start) / duration)})`;
    });
    return box;
  }

  /** A photograph cut from the page: black and white, screened in dots, taped down. */
  function cutting(parent, image, { right, top, width }, start, tilt) {
    if (image.cutout) return figure(parent, image, right, start);
    const [w, h] = T.scene.sizes[image.file];
    const height = Math.round(Math.min(620, (width * h) / w));
    const box = place(el(parent, "cutting"), { left: right - width - 36, top, width: width + 36, height: height + 36 });
    place(el(box, "behind"), { left: 34, top: 30, width: width + 36, height: height + 36 });
    const mount = torn(box, "mount");
    place(mount, { left: 0, top: 0, width: width + 36, height: height + 36 });
    const frame = T.picture(mount, image, { left: 18, top: 18, width: (height * w) / h < width ? (height * w) / h : width, height }, [
      { x: 0.5, y: 0.5, zoom: 1.02 },
      { x: 0.52, y: 0.47, zoom: 1.2, seconds: duration },
    ]);
    frame.classList.add("halftone");
    // Much footage is dim; print it so that it can still be made out.
    const img = frame.querySelector("img");
    el(frame, "screen");
    T.settle(() => (img.style.filter = `grayscale(1) brightness(${lift(img).toFixed(2)}) contrast(1.15)`));
    tape(box, { left: -48, top: -4 }, -40);
    tape(box, { right: -62, top: -4 }, 36);
    drop(box, start, { x: 160, y: 50, tilt });
    return box;
  }

  const framed = T.framed;
  /** A framed print is taped to the page. */
  T.framed = (parent, image, size) => {
    const mount = framed(parent, image, size);
    tape(mount, { left: -62, top: -6 }, -38);
    tape(mount, { right: -62, top: -6 }, 38);
    return mount;
  };

  /**
   * Shaded relief of the whole Earth from an equirectangular picture (longitude -180 to 180 across,
   * latitude 90 to -90 down), drawn for a globe or a flat Mercator view. Each frame is worked out at
   * half the output size, pixel by pixel, and handed back as a canvas to lay over the frame.
   */
  function relief(file) {
    const image = T.scene.decoded?.[file];
    if (!image) return null;
    const W = image.naturalWidth;
    const H = image.naturalHeight;
    const source = document.createElement("canvas");
    source.width = W;
    source.height = H;
    const sc = source.getContext("2d", { willReadFrequently: true });
    sc.drawImage(image, 0, 0);
    const data = sc.getImageData(0, 0, W, H).data;
    const OW = 960;
    const OH = 540;
    const S = 1920 / OW;
    const out = document.createElement("canvas");
    out.width = OW;
    out.height = OH;
    const oc = out.getContext("2d");
    const frame = oc.createImageData(OW, OH);
    const px = frame.data;
    const RAD = Math.PI / 180;

    /** Writes the picture's colour at a place into pixel i, scaled by light. */
    function sample(lon, lat, i, light, alpha) {
      let u = ((lon / (2 * Math.PI) + 0.5) % 1 + 1) % 1 * W - 0.5;
      const v = Math.min(H - 1.001, Math.max(0, (0.5 - lat / Math.PI) * H - 0.5));
      if (u < 0) u += W;
      const x0 = Math.floor(u);
      const y0 = Math.floor(v);
      const fx = u - x0;
      const fy = v - y0;
      const x1 = (x0 + 1) % W;
      const y1 = Math.min(H - 1, y0 + 1);
      const a = (y0 * W + x0) * 4;
      const b = (y0 * W + x1) * 4;
      const c = (y1 * W + x0) * 4;
      const d = (y1 * W + x1) * 4;
      for (let k = 0; k < 3; k++) {
        const top = data[a + k] + (data[b + k] - data[a + k]) * fx;
        const bottom = data[c + k] + (data[d + k] - data[c + k]) * fx;
        px[i + k] = (top + (bottom - top) * fy) * light;
      }
      px[i + 3] = alpha;
    }

    return {
      canvas: out,
      /**
       * view: the centre [lon, lat] in degrees, the screen centre and the radius in pixels (the
       * projection's scale). night darkens the side away from a sun at the upper left.
       */
      draw({ flat = false, centre, at, radius }, { night = false } = {}) {
        px.fill(0);
        const [lon0, lat0] = [centre[0] * RAD, centre[1] * RAD];
        const sinF0 = Math.sin(lat0);
        const cosF0 = Math.cos(lat0);
        const yc = Math.log(Math.tan(Math.PI / 4 + lat0 / 2));
        // Sun direction in view space: from the upper left, a little towards the viewer.
        const sun = [-0.55, 0.5, 0.67];
        for (let j = 0; j < OH; j++) {
          const sy = (j + 0.5) * S;
          for (let i = 0; i < OW; i++) {
            const sx = (i + 0.5) * S;
            const p = (j * OW + i) * 4;
            if (flat) {
              const lon = lon0 + (sx - at[0]) / radius;
              const lat = 2 * Math.atan(Math.exp(yc - (sy - at[1]) / radius)) - Math.PI / 2;
              sample(lon, lat, p, 1, 255);
              continue;
            }
            const x = (sx - at[0]) / radius;
            const y = (at[1] - sy) / radius;
            const rho = x * x + y * y;
            if (rho > 1) continue;
            const z = Math.sqrt(1 - rho);
            const lat = Math.asin(z * sinF0 + y * cosF0);
            const lon = lon0 + Math.atan2(x, z * cosF0 - y * sinF0);
            // Darker towards the rim, so the globe reads as round; at night, a terminator too.
            let light = 0.62 + 0.38 * z;
            if (night) light *= 0.28 + 0.9 * Math.max(0, x * sun[0] + y * sun[1] + z * sun[2]);
            // A soft edge, a pixel wide.
            const edge = Math.min(1, (1 - Math.sqrt(rho)) * radius / S);
            sample(lon, lat, p, light, 255 * edge);
          }
        }
        oc.putImageData(frame, 0, 0);
        return out;
      },
    };
  }

  Object.assign(T, { relief, foldMaps, creases, surface, choose, random, between, paper, torn, chip, tape, drop, push, stroke, circle, underline, arrow, pins, ornaments, backdrop, sheet, cutting });
})();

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

  /** Creased off-white paper, ruled as graph paper. Call before anything else is added. */
  function paper(parent = stage) {
    const g = canvas(parent);
    g.fillStyle = colour.paper;
    g.fillRect(0, 0, 1920, 1080);
    g.filter = "blur(14px)";
    for (let i = 0; i < 16; i++) {
      const width = between(40, 130);
      g.save();
      g.translate(between(0, 1920), between(0, 1080));
      g.rotate(between(0, Math.PI));
      const fold = g.createLinearGradient(0, -width, 0, width);
      fold.addColorStop(0, "rgba(255, 255, 255, 0)");
      fold.addColorStop(0.45, "rgba(255, 255, 255, 0.2)");
      fold.addColorStop(0.55, "rgba(90, 70, 40, 0.05)");
      fold.addColorStop(1, "rgba(90, 70, 40, 0)");
      g.fillStyle = fold;
      g.beginPath();
      g.ellipse(0, 0, between(200, 600), width, 0, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
    g.filter = "none";
    g.fillStyle = "rgba(60, 74, 96, 0.1)";
    for (let x = 24; x < 1920; x += 48) g.fillRect(x, 0, 1.5, 1080);
    for (let y = 12; y < 1080; y += 48) g.fillRect(0, y, 1920, 1.5);
    const shade = g.createRadialGradient(960, 540, 500, 960, 540, 1200);
    shade.addColorStop(0, "rgba(80, 60, 30, 0)");
    shade.addColorStop(1, "rgba(80, 60, 30, 0.22)");
    g.fillStyle = shade;
    g.fillRect(0, 0, 1920, 1080);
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

  /** A slow push into the whole composition, so a settled frame never stands still. */
  function push(layer, amount = 0.04) {
    layer.style.willChange = "transform";
    on((t) => (layer.style.transform = `scale(${1 + amount * clamp(t / duration)})`));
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
    const [dx, dy] = [between(-3, 3), between(-5, -2)];
    on((t) => (layer.style.transform = `translate(${dx * t}px, ${dy * t}px) rotate(${tilt}deg) scale(${1.02 + 0.05 * clamp(t / duration)})`));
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
      page({ left: -90, top: -60, width: 760, height: 520, transform: "rotate(-5deg)" }, 3, true);
      page({ left: 1330, top: 640, width: 700, height: 560, transform: "rotate(6deg)" }, 3, false);
      page({ left: 1450, top: -150, width: 560, height: 420, transform: "rotate(9deg)" }, 2, false);
    } else {
      page({ left: -60, top: -20, width: 2040, height: 1200 }, 6, true);
      el(layer, "wash");
    }
    return tone;
  }

  /** A clean sheet laid over the newspaper, for what has to be read closely: charts and dates. */
  function sheet() {
    backdrop(visual.press, "desk");
    const page = torn(stage, "chart-sheet");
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
    const credit = place(el(parent, "cut-source", image.credit), { right: 1920 - right, bottom: 30 });
    credit.dataset.text = image.credit;
    drop(credit, start + 0.4, { y: 20 });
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
    const credit = place(el(box, "source", image.credit), { left: 24, top: height + 52, maxWidth: width });
    credit.dataset.text = image.credit;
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

  Object.assign(T, { random, between, paper, torn, chip, tape, drop, push, stroke, circle, underline, arrow, pins, ornaments, backdrop, sheet, cutting });
})();

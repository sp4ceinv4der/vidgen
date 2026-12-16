// Cut-out paper animation, frame by frame: puppets made of paper pieces joined at pins walk, run,
// wave, point, cheer, shrug or hold up a sign; cars, buses, trucks and bicycles pass; airliners
// taxi, wait at the stand or fly, climbing or descending, with a dashed paper trail; library photo
// cut-outs walk, drive, fly, wave or pop in. Every piece has a white cut edge, a drop shadow and a printed
// texture. Poses change only twelve (or eight) times a second, each held frame nudged a little as
// if placed by hand, while travel, flight, clouds and the camera glide at the video's own rate,
// over a drawn street or a library photograph turned into a duotone print.
window.TEMPLATES.stopmotion = (T) => {
  const { visual, stage, el, canvas, header, footnote, on, at, duration, scene, clamp } = T;
  const c = canvas();
  const W = 1920;
  const H = 1080;
  const track = visual.windowTrack;
  const RATE = visual.rate === "threes" ? 8 : 12;
  const EDGE = "#fbf8f1";
  const TONES = {
    blue: { dark: [14, 30, 64], light: [226, 233, 242], accent: "#e4492e" },
    red: { dark: [70, 14, 16], light: [246, 228, 214], accent: "#1d4b5c" },
    sepia: { dark: [52, 34, 18], light: [240, 226, 196], accent: "#e4492e" },
    green: { dark: [14, 48, 40], light: [228, 238, 222], accent: "#e4492e" },
    natural: { dark: [22, 26, 34], light: [244, 241, 234], accent: "#e4492e" },
  };
  const natural = visual.tone === "natural";
  const tone = TONES[visual.tone || "blue"];
  const COLOURS = { signal: "#d9432b", navy: "#24386b", ochre: "#d99a2b", teal: "#2f7f7a", ink: "#26272c", cream: "#efe4cc" };
  // Over a photograph the lanes lie on the strip of road laid along its foot (see the backdrop),
  // so nobody stands on a wall or a tree.
  const LANES = visual.picture
    ? { back: { y: 884, s: 0.62 }, middle: { y: 962, s: 0.8 }, front: { y: 1052, s: 1 } }
    : { back: { y: 812, s: 0.56 }, middle: { y: 925, s: 0.76 }, front: { y: 1048, s: 1 } };

  const hash = (...values) => (values.reduce((h, v) => Math.imul(h ^ Math.round(v * 1000), 2654435761) >>> 0, 2166136261) % 100003) / 100003;
  const rng = (seed) => () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);

  function tile(size, draw) {
    const t = document.createElement("canvas");
    t.width = t.height = size;
    draw(t.getContext("2d"), size);
    return c.createPattern(t, "repeat");
  }
  // A printed dot screen and paper fibres, laid over every piece.
  const halftone = tile(10, (g) => {
    g.fillStyle = "rgba(0, 0, 0, 1)";
    g.beginPath();
    g.arc(5, 5, 1.7, 0, Math.PI * 2);
    g.fill();
  });
  const grain = tile(160, (g, n) => {
    const r = rng(77);
    for (let i = 0; i < 2600; i++) {
      g.fillStyle = r() < 0.5 ? "rgba(0,0,0,0.5)" : "rgba(255,255,255,0.7)";
      g.fillRect(r() * n, r() * n, 1 + r() * 1.5, 1);
    }
  });

  function shade(hex, f) {
    const n = parseInt(hex.slice(1), 16);
    const ch = (v) => Math.max(0, Math.min(255, Math.round(v * f)));
    return `rgb(${ch(n >> 16)}, ${ch((n >> 8) & 255)}, ${ch(n & 255)})`;
  }

  /** One paper piece: a white cut edge with a shadow under it, the colour, then the print. */
  function piece(g, path, fill, edge = 4) {
    g.save();
    g.shadowColor = "rgba(20, 14, 8, 0.38)";
    g.shadowBlur = 7;
    g.shadowOffsetX = 4;
    g.shadowOffsetY = 6;
    g.lineJoin = "round";
    g.lineWidth = edge * 2;
    g.strokeStyle = EDGE;
    g.stroke(path);
    g.fillStyle = EDGE;
    g.fill(path);
    g.restore();
    g.fillStyle = fill;
    g.fill(path);
    g.save();
    g.clip(path);
    g.globalAlpha = 0.09;
    g.fillStyle = halftone;
    g.fill(path);
    g.globalAlpha = 0.12;
    g.fillStyle = grain;
    g.fill(path);
    g.restore();
  }
  const pin = (g, [x, y], r = 3.2) => {
    g.fillStyle = "#b8923d";
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "rgba(255, 240, 200, 0.8)";
    g.beginPath();
    g.arc(x - r * 0.3, y - r * 0.3, r * 0.4, 0, Math.PI * 2);
    g.fill();
  };

  /** A tapered strip from A to B with round ends: a limb, a tube or a torso. */
  function slab(A, B, wa, wb) {
    const dx = B[0] - A[0];
    const dy = B[1] - A[1];
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const a = Math.atan2(dy, dx);
    const p = new Path2D();
    p.moveTo(A[0] + nx * wa / 2, A[1] + ny * wa / 2);
    p.lineTo(B[0] + nx * wb / 2, B[1] + ny * wb / 2);
    p.arc(B[0], B[1], wb / 2, a + Math.PI / 2, a - Math.PI / 2, true);
    p.lineTo(A[0] - nx * wa / 2, A[1] - ny * wa / 2);
    p.arc(A[0], A[1], wa / 2, a - Math.PI / 2, a + Math.PI / 2, true);
    p.closePath();
    return p;
  }
  const circle = ([x, y], r) => {
    const p = new Path2D();
    p.arc(x, y, r, 0, Math.PI * 2);
    return p;
  };
  const rect = (x, y, w, h, r = 6) => {
    const p = new Path2D();
    p.roundRect(x, y, w, h, r);
    return p;
  };
  const poly = (points) => {
    const p = new Path2D();
    points.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)));
    p.closePath();
    return p;
  };
  /** Angle 0 points down, positive swings forward (to +x). */
  const reach = ([x, y], angle, length) => [x + length * Math.sin(angle), y + length * Math.cos(angle)];

  // ---- People ----
  const SKIN = ["#f0c8a4", "#d9a27b", "#b07650", "#7a4a33", "#e6b48e", "#5c3a2a"];
  const HAIR = ["#2a1d16", "#5a3a22", "#c99a52", "#1b1b1e", "#8a8a8a", "#7a2e1c"];
  const PANTS = ["#2c3550", "#3d3a36", "#4a5a6a", "#24272c", "#6b5a44"];
  const JACKETS = ["#d9432b", "#24386b", "#d99a2b", "#2f7f7a", "#7d5aa6", "#e8e2d4", "#3e6b3a"];

  function lookOf(i, colour) {
    const r = rng(1000 + i * 977);
    return {
      skin: SKIN[Math.floor(r() * SKIN.length)],
      hair: HAIR[Math.floor(r() * HAIR.length)],
      pants: PANTS[Math.floor(r() * PANTS.length)],
      jacket: colour ? COLOURS[colour] : JACKETS[Math.floor(r() * JACKETS.length)],
      style: Math.floor(r() * 3),
      shoes: r() < 0.5 ? "#1e1e22" : "#6b3b22",
      /** How high this person holds a placard above their hands. */
      stick: r() * 90,
    };
  }

  const THIGH = 70;
  const SHIN = 66;
  const UPPER = 62;
  const FORE = 56;
  const BODY = 112;
  /** People are drawn a little smaller than the lane's scale, so they stand right beside cars. */
  const FIGURE = 0.82;

  /**
   * A pose: legs and arms as [back, front] angles (thigh and upper arm absolute, shin and forearm
   * relative to them), a lean, the head's tilt and how high the shoulders are pulled.
   */
  function posePerson(action, phase, t) {
    const s = Math.sin(phase);
    const pose = { thigh: [0.04, -0.04], shin: [0, 0], upper: [0.1, -0.06], fore: [0.2, 0.25], lean: 0.02, tilt: 0, shrug: 0, hop: 0, finger: false, sign: false };
    if (action === "walk" || action === "run") {
      const run = action === "run";
      const swing = run ? 0.62 : 0.42;
      pose.thigh = [swing * Math.sin(phase + Math.PI), swing * s];
      const knee = (q) => -(run ? 1.3 : 0.75) * Math.max(0, Math.sin(q - 0.9)) - 0.06;
      pose.shin = [knee(phase + Math.PI), knee(phase)];
      pose.upper = [(run ? 0.7 : 0.38) * s, (run ? 0.7 : 0.38) * Math.sin(phase + Math.PI)];
      pose.fore = run ? [1.5, 1.5] : [0.25 + 0.2 * Math.max(0, s), 0.25 + 0.2 * Math.max(0, -s)];
      pose.lean = run ? 0.2 : 0.05;
      pose.hop = run ? 12 * Math.abs(Math.cos(phase)) : 0;
    } else if (action === "wave") {
      pose.upper = [0.08, 2.5];
      pose.fore = [0.2, 0.15 + 0.55 * Math.sin(t * 9)];
      pose.tilt = 0.08;
    } else if (action === "point") {
      pose.upper = [0.05, 1.55];
      pose.fore = [0.25, 0.04];
      pose.lean = 0.07;
      pose.finger = true;
    } else if (action === "cheer") {
      const pump = Math.sin(t * 7);
      pose.upper = [2.75 + 0.18 * pump, 2.85 - 0.18 * pump];
      pose.fore = [0.25, 0.2];
      pose.hop = 10 * Math.max(0, pump);
      pose.tilt = -0.12;
    } else if (action === "shrug") {
      const up = 0.5 + 0.5 * Math.sin(t * 2.6);
      pose.upper = [-0.35 * up - 0.05, 0.35 * up + 0.05];
      pose.fore = [1.7 * up + 0.2, 1.7 * up + 0.2];
      pose.shrug = 12 * up;
      pose.tilt = 0.14 * up;
    } else if (action === "sign") {
      const pump = Math.sin(t * 4.5);
      pose.upper = [2.55, 2.75];
      pose.fore = [0.35 + 0.08 * pump, 0.25 + 0.08 * pump];
      pose.sign = true;
      pose.hop = 5 * Math.max(0, pump);
    } else if (action === "megaphone") {
      // One hand on the hip, the other holding a megaphone up to the mouth.
      pose.upper = [-0.55, 0.75 + 0.05 * Math.sin(t * 3)];
      pose.fore = [2.0, 1.75];
      pose.lean = 0.1 + 0.04 * Math.sin(t * 3);
      pose.tilt = -0.12;
      pose.megaphone = true;
      pose.beat = t;
    } else {
      pose.upper = [0.08 + 0.03 * Math.sin(t * 1.4), -0.06];
      pose.tilt = 0.04 * Math.sin(t * 1.1);
    }
    return pose;
  }

  /** A placard: white card, a printed border and the words in heavy capitals, centred on 0, 0. */
  const INKS = [[COLOURS.navy, "#f6f1e6"], [COLOURS.signal, "#f6f1e6"], ["#f6f1e6", COLOURS.navy], [COLOURS.ink, "#f2c14e"]];
  function card(g, sign, style = 0) {
    const [ink, paper] = INKS[style % INKS.length];
    piece(g, rect(-170, -105, 340, 210, 4), paper, 5);
    g.strokeStyle = ink;
    g.lineWidth = 7;
    g.strokeRect(-152, -88, 304, 176);
    const words = String(sign || "").toUpperCase().split(/\s+/).filter(Boolean);
    const lines = [];
    for (const word of words) {
      const last = lines[lines.length - 1];
      if (last && (last + " " + word).length <= 10) lines[lines.length - 1] = `${last} ${word}`;
      else lines.push(word);
    }
    const size = Math.min(62, 150 / Math.max(1, lines.length));
    g.fillStyle = ink;
    g.font = `900 ${size}px Inter, sans-serif`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    lines.slice(0, 3).forEach((line, k) => {
      const y = (k - (Math.min(3, lines.length) - 1) / 2) * size * 1.02;
      const width = g.measureText(line).width;
      g.save();
      g.translate(0, y);
      if (width > 280) g.scale(280 / width, 1);
      g.fillText(line, 0, 2);
      g.restore();
    });
    g.save();
    g.globalAlpha = 0.1;
    g.fillStyle = grain;
    g.fillRect(-170, -105, 340, 210);
    g.restore();
  }

  function drawPerson(g, pose, look, sign, facing = 1) {
    const ext = (i) => THIGH * Math.cos(pose.thigh[i]) + SHIN * Math.cos(pose.thigh[i] + pose.shin[i]);
    const hip = [0, -Math.max(ext(0), ext(1)) - 14 - pose.hop];
    const knee = (i) => reach(hip, pose.thigh[i], THIGH);
    const foot = (i) => reach(knee(i), pose.thigh[i] + pose.shin[i], SHIN);
    const shoulder = [hip[0] + BODY * Math.sin(pose.lean), hip[1] - BODY * Math.cos(pose.lean) - pose.shrug * 0.4];
    const neck = [shoulder[0] + 8 * Math.sin(pose.lean), shoulder[1] - 18];
    const head = [neck[0] + 36 * Math.sin(pose.lean + pose.tilt), neck[1] - 36 * Math.cos(pose.tilt) + pose.shrug * 0.6];
    const elbow = (i) => reach(shoulder, pose.upper[i], UPPER);
    const hand = (i) => reach(elbow(i), pose.upper[i] + pose.fore[i], FORE);

    const leg = (i, f) => {
      piece(g, slab(hip, knee(i), 46, 40), shade(look.pants, f));
      piece(g, slab(knee(i), foot(i), 40, 34), shade(look.pants, f));
      const [x, y] = foot(i);
      piece(g, rect(x - 18, y - 8, 56, 22, 9), shade(look.shoes, f), 3);
      pin(g, knee(i));
    };
    const arm = (i, f) => {
      piece(g, slab(shoulder, elbow(i), 34, 30), shade(look.jacket, f));
      piece(g, slab(elbow(i), hand(i), 29, 25), shade(look.jacket, f));
      const h = hand(i);
      piece(g, circle(h, 15), shade(look.skin, f), 3);
      if (pose.finger && i === 1) {
        const a = pose.upper[i] + pose.fore[i];
        piece(g, slab(h, reach(h, a, 24), 8, 6), look.skin, 2);
      }
      pin(g, elbow(i));
    };

    if (pose.sign) {
      // The placard, held above the head on a stick between both hands.
      const top = [(hand(0)[0] + hand(1)[0]) / 2, Math.min(hand(0)[1], hand(1)[1])];
      piece(g, slab([top[0], top[1] + 40], [top[0], top[1] - 120 - look.stick], 10, 10), "#b88a52", 3);
      g.save();
      g.translate(top[0], top[1] - 210 - look.stick);
      g.rotate(-0.05 + 0.04 * Math.sin(pose.hop));
      // The figure may be flipped to face left; the placard's words still read left to right.
      g.scale(facing, 1);
      card(g, sign);
      g.restore();
    }
    arm(0, 0.8);
    leg(0, 0.82);
    // The torso: a jacket tapering to the hips, a shirt collar and the belt line.
    piece(g, slab([hip[0], hip[1] + 8], shoulder, 92, 100), look.jacket);
    g.fillStyle = "rgba(255, 255, 255, 0.85)";
    g.beginPath();
    g.moveTo(shoulder[0] - 4, shoulder[1] - 4);
    g.lineTo(shoulder[0] + 16, shoulder[1] - 4);
    g.lineTo(shoulder[0] + 8 + 18 * Math.sin(pose.lean), shoulder[1] + 26);
    g.closePath();
    g.fill();
    leg(1, 1);
    pin(g, hip, 4);
    piece(g, slab(neck, [neck[0], neck[1] + 16], 20, 20), shade(look.skin, 0.9), 3);
    // Head in profile: face, nose, ear, hair; the eye looks the way it walks.
    piece(g, circle(head, 44), look.skin);
    piece(g, circle([head[0] + 42, head[1] + 6], 10), look.skin, 2);
    const hair = new Path2D();
    if (look.style === 0) {
      hair.arc(head[0] - 2, head[1] - 4, 45, Math.PI * 0.95, Math.PI * 1.95);
      hair.lineTo(head[0] - 36, head[1] + 4);
    } else if (look.style === 1) {
      hair.arc(head[0] - 2, head[1] - 4, 46, Math.PI * 0.8, Math.PI * 1.9);
      hair.lineTo(head[0] - 44, head[1] + 50);
      hair.lineTo(head[0] - 26, head[1] + 50);
    } else {
      hair.arc(head[0] - 2, head[1] - 6, 45, Math.PI * 1.0, Math.PI * 1.85);
      hair.moveTo(head[0] - 22, head[1] - 40);
      hair.arc(head[0] - 40, head[1] - 36, 18, 0, Math.PI * 2);
    }
    piece(g, hair, look.hair, 3);
    g.fillStyle = "#1b1b1e";
    g.beginPath();
    g.arc(head[0] + 22, head[1] - 7, 5, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "rgba(0, 0, 0, 0.15)";
    g.beginPath();
    g.arc(head[0] - 5, head[1] + 2, 10, 0, Math.PI * 2);
    g.fill();
    arm(1, 1);
    pin(g, shoulder, 4);
    if (pose.megaphone) {
      // The cone from the hand towards the mouth's line, and its sound in waves.
      // Pointing forward and a little up, from the mouth; the hand holds its narrow end.
      const a = Math.PI / 2 + 0.18 + 0.05 * Math.sin(pose.beat * 3);
      const d = [Math.sin(a), Math.cos(a)];
      const n = [-d[1], d[0]];
      const base = [head[0] + 46, head[1] + 14];
      const bell = [base[0] + d[0] * 96, base[1] + d[1] * 96];
      piece(g, poly([[base[0] + n[0] * 10, base[1] + n[1] * 10], [bell[0] + n[0] * 36, bell[1] + n[1] * 36], [bell[0] - n[0] * 36, bell[1] - n[1] * 36], [base[0] - n[0] * 10, base[1] - n[1] * 10]]), "#f2efe6", 4);
      piece(g, slab([bell[0] + n[0] * 36, bell[1] + n[1] * 36], [bell[0] - n[0] * 36, bell[1] - n[1] * 36], 12, 12), COLOURS.signal, 3);
      piece(g, slab([base[0] + d[0] * 18, base[1] + d[1] * 18 + 10], [base[0] + d[0] * 18, base[1] + d[1] * 18 + 34], 12, 12), "#3b3c41", 3);
      const facingAngle = Math.atan2(d[1], d[0]);
      for (let k = 0; k < 3; k++) {
        const p = (pose.beat * 1.6 + k / 3) % 1;
        g.strokeStyle = `rgba(251, 248, 241, ${0.95 * (1 - p)})`;
        g.lineWidth = 9;
        g.lineCap = "round";
        g.beginPath();
        g.arc(bell[0], bell[1], 30 + p * 110, facingAngle - 0.55, facingAngle + 0.55);
        g.stroke();
        g.strokeStyle = `rgba(217, 67, 43, ${0.9 * (1 - p)})`;
        g.lineWidth = 4;
        g.stroke();
      }
    }
  }

  // ---- Vehicles ----
  function wheel(g, [x, y], r, turn) {
    piece(g, circle([x, y], r), "#232327", 4);
    g.fillStyle = "#c9c6bd";
    g.beginPath();
    g.arc(x, y, r * 0.5, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#55575d";
    for (let k = 0; k < 5; k++) {
      const a = turn + (k * Math.PI * 2) / 5;
      g.beginPath();
      g.arc(x + Math.cos(a) * r * 0.3, y + Math.sin(a) * r * 0.3, r * 0.07, 0, Math.PI * 2);
      g.fill();
    }
    pin(g, [x, y], r * 0.1);
  }

  function drawCar(g, travelled, colour) {
    const turn = travelled / 44;
    piece(g, poly([[-250, -46], [-250, -128], [-220, -150], [-150, -158], [-100, -232], [90, -232], [150, -158], [236, -140], [254, -96], [254, -46]]), colour);
    piece(g, poly([[-88, -220], [-8, -220], [-8, -164], [-128, -164]]), "#b9d3df", 3);
    piece(g, poly([[6, -220], [82, -220], [130, -164], [6, -164]]), "#b9d3df", 3);
    g.strokeStyle = "rgba(0, 0, 0, 0.35)";
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(0, -158);
    g.lineTo(0, -60);
    g.moveTo(30, -120);
    g.lineTo(52, -120);
    g.stroke();
    piece(g, rect(232, -128, 22, 18, 4), "#ffd75a", 2);
    piece(g, rect(-250, -126, 16, 16, 3), "#d9432b", 2);
    piece(g, rect(-262, -66, 520, 20, 6), "#3b3c41", 3);
    wheel(g, [-150, -44], 46, turn);
    wheel(g, [150, -44], 46, turn);
  }

  function drawBus(g, travelled, colour) {
    const turn = travelled / 52;
    piece(g, rect(-410, -330, 820, 280, 26), colour);
    piece(g, rect(-410, -330, 820, 26, 14), shade(colour, 0.8), 3);
    for (let k = 0; k < 6; k++) piece(g, rect(-370 + k * 112, -284, 94, 92, 8), "#b9d3df", 3);
    piece(g, rect(310, -284, 74, 210, 8), "#9fbac8", 3);
    piece(g, rect(-410, -128, 820, 16, 4), "#f1ede2", 2);
    piece(g, rect(386, -110, 24, 22, 4), "#ffd75a", 2);
    wheel(g, [-250, -48], 52, turn);
    wheel(g, [250, -48], 52, turn);
  }

  /** A fuel truck: a cab, a silver tank with a coloured band, and three axles. */
  function drawTruck(g, travelled, colour) {
    const turn = travelled / 42;
    piece(g, rect(-360, -96, 690, 26, 6), "#3b3c41", 3);
    piece(g, rect(-340, -250, 470, 156, 70), "#d4d8db", 5);
    piece(g, rect(-340, -196, 470, 22, 0), colour, 2);
    piece(g, rect(-300, -270, 70, 24, 6), "#b9bdc0", 3);
    piece(g, rect(150, -272, 190, 190, 22), colour, 4);
    piece(g, poly([[234, -252], [318, -252], [330, -180], [234, -180]]), "#b9d3df", 3);
    piece(g, rect(322, -128, 22, 22, 4), "#ffd75a", 2);
    wheel(g, [-250, -44], 44, turn);
    wheel(g, [-150, -44], 44, turn);
    wheel(g, [240, -44], 44, turn);
  }

  /**
   * An airliner side on, nose to the right: tail fin and fuselage in the livery's colour band,
   * a row of windows, wings either side of the body and an engine under the near one. Its wheels
   * show only on the ground.
   */
  function drawPlane(g, colour, gear, model = 0) {
    // Three types, so a fleet is not one plane over and over: a twin-jet, a longer jumbo with its
    // hump and a second engine, and a short regional jet.
    if (model === 1) g.scale(1.2, 1.1);
    if (model === 2) g.scale(0.8, 0.92);
    const body = "#f2efe8";
    piece(g, poly([[-40, -150], [-170, -232], [-120, -236], [60, -150]]), shade("#d8d4ca", 0.9), 3);
    piece(g, poly([[-260, -150], [-330, -188], [-296, -190], [-220, -150]]), shade("#d8d4ca", 0.9), 3);
    if (gear) {
      for (const x of [-30, 40, 230]) {
        piece(g, slab([x, -90], [x, -22], 10, 10), "#55575d", 2);
        wheel(g, [x, -20], 20, 0);
      }
    }
    const hull = new Path2D();
    hull.moveTo(-330, -186);
    hull.lineTo(-300, -170);
    hull.lineTo(200, -176);
    hull.bezierCurveTo(270, -176, 316, -150, 320, -122);
    hull.bezierCurveTo(316, -100, 284, -88, 220, -86);
    hull.lineTo(-230, -86);
    hull.quadraticCurveTo(-300, -92, -330, -186);
    hull.closePath();
    piece(g, poly([[-336, -184], [-302, -300], [-250, -300], [-200, -172]]), colour, 4);
    piece(g, hull, body, 4);
    g.save();
    g.clip(hull);
    g.fillStyle = colour;
    g.fillRect(-340, -118, 700, 14);
    g.fillStyle = shade("#d8d4ca", 0.92);
    g.fillRect(-340, -100, 700, 20);
    g.restore();
    g.fillStyle = "#2c3a48";
    for (let x = -240; x < 200; x += 22) {
      g.beginPath();
      g.arc(x, -142, 5.5, 0, Math.PI * 2);
      g.fill();
    }
    piece(g, poly([[246, -152], [282, -150], [298, -134], [252, -134]]), "#2c3a48", 2);
    piece(g, poly([[-250, -128], [-340, -88], [-304, -86], [-200, -126]]), shade(body, 0.93), 3);
    piece(g, poly([[60, -112], [-110, -30], [-60, -30], [120, -112]]), shade(body, 0.9), 3);
    piece(g, rect(-20, -98, 110, 44, 22), "#c9ccd0", 3);
    piece(g, rect(66, -94, 26, 36, 12), "#55575d", 2);
    if (model === 1) {
      piece(g, rect(-110, -70, 100, 40, 20), "#c9ccd0", 3);
      piece(g, rect(-30, -66, 24, 32, 11), "#55575d", 2);
      const hump = new Path2D();
      hump.moveTo(60, -172);
      hump.bezierCurveTo(110, -214, 230, -206, 262, -160);
      hump.closePath();
      piece(g, hump, body, 3);
      g.fillStyle = "#2c3a48";
      for (let x = 120; x < 220; x += 22) g.fillRect(x - 4, -192, 8, 8);
    }
  }

  function drawBicycle(g, travelled, look) {
    const turn = travelled / 70;
    const rear = [-110, -70];
    const front = [118, -70];
    const crank = [-8, -66];
    const seat = [-44, -196];
    const bars = [92, -214];
    const pedal = (k) => [crank[0] + 30 * Math.cos(turn + k * Math.PI), crank[1] + 30 * Math.sin(turn + k * Math.PI)];
    const hip = [seat[0] - 4, seat[1] - 14];
    // A two-bone leg reaching from the hip down to a pedal, the knee forward.
    const legTo = (target) => {
      const dx = target[0] - hip[0];
      const dy = target[1] - hip[1];
      const d = Math.min(THIGH + SHIN - 2, Math.hypot(dx, dy));
      const base = Math.atan2(dy, dx);
      const bend = Math.acos((THIGH * THIGH + d * d - SHIN * SHIN) / (2 * THIGH * d));
      const knee = [hip[0] + THIGH * Math.cos(base - bend), hip[1] + THIGH * Math.sin(base - bend)];
      return knee;
    };
    const leg = (k, f) => {
      const p = pedal(k);
      const knee = legTo(p);
      piece(g, slab(hip, knee, 42, 36), shade(look.pants, f));
      piece(g, slab(knee, p, 36, 30), shade(look.pants, f));
      piece(g, rect(p[0] - 16, p[1] - 8, 44, 16, 7), shade(look.shoes, f), 3);
      pin(g, knee);
    };
    const spokes = (centre) => {
      g.strokeStyle = "rgba(40, 40, 44, 0.6)";
      g.lineWidth = 2;
      for (let k = 0; k < 6; k++) {
        const a = turn + (k * Math.PI) / 6;
        g.beginPath();
        g.moveTo(centre[0] - Math.cos(a) * 64, centre[1] - Math.sin(a) * 64);
        g.lineTo(centre[0] + Math.cos(a) * 64, centre[1] + Math.sin(a) * 64);
        g.stroke();
      }
    };
    leg(1, 0.8);
    for (const centre of [rear, front]) {
      const ring = new Path2D();
      ring.arc(centre[0], centre[1], 70, 0, Math.PI * 2);
      ring.arc(centre[0], centre[1], 60, 0, Math.PI * 2, true);
      piece(g, ring, "#232327", 3);
      spokes(centre);
      pin(g, centre, 5);
    }
    const tube = "#2f7f7a";
    for (const [a, b] of [[rear, crank], [crank, seat], [seat, rear], [crank, [bars[0] - 10, bars[1] + 30]], [[seat[0] + 6, seat[1] + 10], [bars[0] - 10, bars[1] + 30]], [[bars[0] - 10, bars[1] + 30], front]]) {
      piece(g, slab(a, b, 10, 10), tube, 3);
    }
    piece(g, rect(seat[0] - 24, seat[1] - 10, 44, 12, 6), "#1e1e22", 3);
    piece(g, slab([bars[0] - 10, bars[1] + 30], bars, 8, 8), "#55575d", 2);
    // The rider, leaning to the bars.
    const shoulder = [hip[0] + 62, hip[1] - 104];
    piece(g, slab(hip, shoulder, 84, 92), look.jacket);
    leg(0, 1);
    pin(g, hip, 4);
    const head = [shoulder[0] + 34, shoulder[1] - 40];
    piece(g, circle(head, 34), look.skin);
    piece(g, circle([head[0] + 32, head[1] + 6], 7), look.skin, 2);
    const helmet = new Path2D();
    helmet.arc(head[0] - 2, head[1] - 4, 38, Math.PI * 0.95, Math.PI * 2.05);
    helmet.closePath();
    piece(g, helmet, "#d99a2b", 3);
    g.fillStyle = "#1b1b1e";
    g.beginPath();
    g.arc(head[0] + 17, head[1] - 4, 4, 0, Math.PI * 2);
    g.fill();
    const elbow = [shoulder[0] + 40, shoulder[1] + 50];
    piece(g, slab(shoulder, elbow, 25, 22), look.jacket);
    piece(g, slab(elbow, bars, 22, 20), look.jacket);
    piece(g, circle(bars, 11), look.skin, 3);
    pin(g, elbow);
    pin(g, shoulder, 4);
  }

  // ---- Photo cut-outs: the library picture, given a white paper edge once. ----
  /**
   * A photo cut-out as printed paper: in colour, as black-and-white newsprint (mono) or in the
   * scene's two inks (duotone), with a dot screen, cut out with a white edge. Made once per look.
   */
  const edgedCache = new Map();
  // A moving cut-out's sheet keeps its full size, one frame per cell; a still is printed at 900.
  function edged(file, treatment = "colour", sheet = false) {
    const key = `${file}|${treatment}`;
    if (edgedCache.has(key)) return edgedCache.get(key);
    const image = scene.decoded?.[file];
    if (!image) return null;
    const silhouette = treatment === "silhouette";
    const scale = sheet ? 1 : Math.min(1, (silhouette ? 1800 : 900) / Math.max(image.naturalWidth, image.naturalHeight));
    const w = Math.round(image.naturalWidth * scale);
    const h = Math.round(image.naturalHeight * scale);
    const inked = document.createElement("canvas");
    inked.width = w;
    inked.height = h;
    const ic = inked.getContext("2d", { willReadFrequently: true });
    ic.drawImage(image, 0, 0, w, h);
    if (silhouette) {
      // Backlight the actual outline. Even a monochrome conversion would retain logos.
      const light = ic.createLinearGradient(0, 0, 0, h);
      light.addColorStop(0, "#647f90");
      light.addColorStop(0.55, "#243f53");
      light.addColorStop(1, "#101c2a");
      ic.globalCompositeOperation = "source-in";
      ic.fillStyle = light;
      ic.fillRect(0, 0, w, h);
    } else if (treatment !== "colour") {
      const data = ic.getImageData(0, 0, w, h);
      const d = data.data;
      // Stretch the picture's own tones first, so a backlit figure prints with its folds and
      // seams rather than as a black shape.
      const counts = new Uint32Array(256);
      let opaque = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] < 200) continue;
        counts[Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2])]++;
        opaque++;
      }
      const level = (share) => {
        let seen = 0;
        for (let v = 0; v < 256; v++) if ((seen += counts[v]) >= opaque * share) return v;
        return 255;
      };
      const low = opaque ? level(0.02) : 0;
      const high = Math.max(low + 60, opaque ? level(0.98) : 255);
      for (let i = 0; i < d.length; i += 4) {
        const y = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] - low) / (high - low);
        const l = clamp((y - 0.5) * 1.15 + 0.52);
        if (treatment === "mono") {
          d[i] = 22 + 222 * l;
          d[i + 1] = 20 + 216 * l;
          d[i + 2] = 18 + 200 * l;
        } else {
          for (let k = 0; k < 3; k++) d[i + k] = tone.dark[k] + (tone.light[k] - tone.dark[k]) * l;
        }
      }
      ic.putImageData(data, 0, 0);
    }
    ic.globalCompositeOperation = "source-atop";
    ic.globalAlpha = treatment === "colour" ? 0.08 : 0.2;
    ic.fillStyle = halftone;
    ic.fillRect(0, 0, w, h);
    ic.globalAlpha = 0.15;
    ic.fillStyle = grain;
    ic.fillRect(0, 0, w, h);
    const b = silhouette && !sheet ? Math.max(2, Math.round(w * 0.005)) : 9;
    const out = document.createElement("canvas");
    out.width = w + b * 2;
    out.height = h + b * 2;
    const g = out.getContext("2d");
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      g.drawImage(inked, b + Math.cos(a) * b, b + Math.sin(a) * b, w, h);
    }
    g.globalCompositeOperation = "source-in";
    g.fillStyle = EDGE;
    g.fillRect(0, 0, out.width, out.height);
    g.globalCompositeOperation = "source-over";
    g.drawImage(inked, b, b, w, h);
    out.margin = b;
    edgedCache.set(key, out);
    return out;
  }

  // ---- The backdrop: a drawn street or a library photograph as a duotone print. ----
  const back = document.createElement("canvas");
  const density = track ? window.devicePixelRatio : 1;
  back.width = Math.round(W * density);
  back.height = Math.round(H * density);
  const bg = back.getContext("2d");
  bg.scale(density, density);
  const picture = visual.picture ? scene.decoded?.[visual.picture.file] : null;
  if (picture) {
    const scale = Math.max(W / picture.naturalWidth, H / picture.naturalHeight);
    const w = picture.naturalWidth * scale;
    const h = picture.naturalHeight * scale;
    bg.drawImage(picture, (W - w) / 2, (H - h) / 2, w, h);
    const image = bg.getImageData(0, 0, back.width, back.height);
    const d = image.data;
    for (let i = 0; i < d.length; i += 4) {
      if (natural) {
        // Its own colours, a little more contrast, as a print.
        for (let k = 0; k < 3; k++) d[i + k] = clamp((d[i + k] / 255 - 0.5) * 1.1 + 0.5) * 255;
        continue;
      }
      // Lifted contrast, then mapped between the two inks.
      const l = clamp(((0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255 - 0.5) * 1.25 + 0.55);
      for (let k = 0; k < 3; k++) d[i + k] = tone.dark[k] + (tone.light[k] - tone.dark[k]) * l;
    }
    bg.putImageData(image, 0, 0);
    // A coarse dot screen over the shadows, as in a cheap print.
    const cell = 9;
    const small = image.data;
    bg.fillStyle = `rgba(${tone.dark.join(",")}, ${track ? 0.12 : natural ? 0.16 : 0.55})`;
    for (let y = cell / 2; y < H; y += cell) {
      for (let x = (y / cell) % 2 ? cell : cell / 2; x < W; x += cell) {
        const i = (Math.floor(y * density) * back.width + Math.floor(x * density)) * 4;
        const dark = natural
          ? 1 - (0.299 * small[i] + 0.587 * small[i + 1] + 0.114 * small[i + 2]) / 255
          : 1 - (small[i] - tone.dark[0]) / Math.max(1, tone.light[0] - tone.dark[0]);
        const r = Math.sqrt(clamp(dark)) * cell * 0.55;
        if (r < 0.6) continue;
        bg.beginPath();
        bg.arc(x, y, r, 0, Math.PI * 2);
        bg.fill();
      }
    }
    // The ground: a strip torn along its top and laid over the photograph's foot. A road has a
    // kerb and a dashed line between the near lanes; an apron, joints and a yellow guide line; a
    // terminal, a polished floor of tiles running away to the backdrop. Over a sky, none.
    const ground = visual.ground || "road";
    const r = rng(707);
    const top = 836;
    const road = new Path2D();
    road.moveTo(-30, H + 30);
    road.lineTo(-30, top);
    for (let x = -30; x <= W + 30; x += 22) road.lineTo(x, top + (r() - 0.5) * 9 + Math.sin(x / 190) * 5);
    road.lineTo(W + 30, H + 30);
    road.closePath();
    const ink = (share) => `rgb(${tone.dark.map((v, k) => Math.round(v + (tone.light[k] - v) * share)).join(",")})`;
    if (ground === "road") {
      piece(bg, road, ink(0.28), 5);
      bg.save();
      bg.clip(road);
      bg.fillStyle = ink(0.62);
      bg.fillRect(0, top - 10, W, 34);
      bg.fillStyle = ink(0.18);
      bg.fillRect(0, top + 24, W, 6);
      bg.fillStyle = EDGE;
      for (let x = 30; x < W; x += 170) bg.fillRect(x, 1004, 96, 9);
      bg.restore();
    } else if (ground === "tarmac") {
      piece(bg, road, ink(0.42), 5);
      bg.save();
      bg.clip(road);
      bg.strokeStyle = ink(0.32);
      bg.lineWidth = 3;
      for (let y = 880; y < H; y += 70 + (y - 880) * 0.3) {
        bg.beginPath();
        bg.moveTo(0, y);
        bg.lineTo(W, y);
        bg.stroke();
      }
      for (let k = -10; k <= 10; k++) {
        bg.beginPath();
        bg.moveTo(W / 2 + k * 150, top);
        bg.lineTo(W / 2 + k * 330, H);
        bg.stroke();
      }
      bg.fillStyle = "#e3b23c";
      bg.fillRect(0, 1000, W, 10);
      bg.fillStyle = ink(0.2);
      bg.fillRect(0, 1010, W, 3);
      bg.restore();
    } else if (ground === "floor") {
      piece(bg, road, ink(0.74), 5);
      bg.save();
      bg.clip(road);
      // The windows' glare on the polish, then the joints between the tiles.
      const glare = bg.createLinearGradient(0, top, 0, H);
      glare.addColorStop(0, "rgba(255,255,255,0.35)");
      glare.addColorStop(0.5, "rgba(255,255,255,0)");
      bg.fillStyle = glare;
      bg.fillRect(0, top, W, H - top);
      bg.strokeStyle = ink(0.55);
      bg.lineWidth = 2;
      for (let y = 860; y < H; y += 26 + (y - 860) * 0.35) {
        bg.beginPath();
        bg.moveTo(0, y);
        bg.lineTo(W, y);
        bg.stroke();
      }
      for (let k = -14; k <= 14; k++) {
        bg.beginPath();
        bg.moveTo(W / 2 + k * 90, top);
        bg.lineTo(W / 2 + k * 260, H);
        bg.stroke();
      }
      bg.restore();
    }
  } else if (visual.setting === "square") {
    square();
  } else if (visual.setting === "sky") {
    sky();
  } else if (visual.setting === "airport") {
    airport();
  } else {
    const r = rng(4242);
    const sky = bg.createLinearGradient(0, 0, 0, 760);
    sky.addColorStop(0, "#cfe0e6");
    sky.addColorStop(1, "#efe6d2");
    bg.fillStyle = sky;
    bg.fillRect(0, 0, W, H);
    piece(bg, circle([1560, 210], 90), "#f2c14e", 5);
    for (const [x, y, s] of [[300, 170, 1], [980, 120, 0.8], [1720, 330, 0.7]]) {
      const cloud = new Path2D();
      for (const [dx, dy, rr] of [[0, 0, 46], [52, -18, 56], [110, 0, 44], [56, 16, 44]]) cloud.moveTo(x + dx * s + rr * s, y + dy * s), cloud.arc(x + dx * s, y + dy * s, rr * s, 0, Math.PI * 2);
      piece(bg, cloud, "#fbf8f1", 4);
    }
    // Far skyline, then the street's buildings with their windows cut out.
    const far = [[0, 520]];
    for (let x = 0; x <= W; x += 60 + r() * 90) far.push([x, 400 + r() * 160], [x + 50 + r() * 40, 400 + r() * 160]);
    far.push([W, 520], [W, 780], [0, 780]);
    piece(bg, poly(far), "#a9bfc8", 3);
    const fronts = ["#c8664a", "#d9a441", "#7d9a8a", "#b9876a", "#9c5a4a", "#e0c79a", "#6f8aa6"];
    let x = -40;
    while (x < W) {
      const w = 170 + r() * 160;
      const top = 330 + r() * 260;
      const colour = fronts[Math.floor(r() * fronts.length)];
      piece(bg, rect(x, top, w, 800 - top, 3), colour, 4);
      piece(bg, rect(x - 8, top - 14, w + 16, 18, 3), shade(colour, 0.75), 3);
      const cols = Math.max(2, Math.floor(w / 62));
      for (let row = top + 34; row < 700; row += 74) {
        for (let k = 0; k < cols; k++) {
          const lit = r() < 0.2;
          bg.fillStyle = lit ? "#f6dc8e" : "#3c4d5c";
          bg.fillRect(x + 22 + k * ((w - 44) / cols), row, (w - 44) / cols - 18, 44);
          bg.fillStyle = "rgba(255,255,255,0.35)";
          bg.fillRect(x + 22 + k * ((w - 44) / cols), row + 44, (w - 44) / cols - 18, 4);
        }
      }
      x += w + 6 + r() * 30;
    }
    for (const tx of [240, 820, 1380, 1800]) {
      piece(bg, slab([tx, 800], [tx, 690], 18, 14), "#6b4a2e", 3);
      piece(bg, circle([tx, 640], 74), "#4f7a44", 4);
      piece(bg, circle([tx - 40, 676], 48), "#5f8a50", 4);
    }
    for (const lx of [520, 1100, 1640]) {
      piece(bg, slab([lx, 800], [lx, 560], 10, 8), "#33363c", 3);
      piece(bg, rect(lx - 6, 552, 46, 14, 6), "#33363c", 3);
      piece(bg, rect(lx + 22, 562, 18, 10, 4), "#f6dc8e", 2);
    }
    // The pavement, the road and the near pavement.
    piece(bg, rect(-20, 780, W + 40, 80, 0), "#cfc8b8", 3);
    bg.strokeStyle = "rgba(0,0,0,0.12)";
    bg.lineWidth = 2;
    for (let k = 0; k < W; k += 140) {
      bg.beginPath();
      bg.moveTo(k, 784);
      bg.lineTo(k - 30, 858);
      bg.stroke();
    }
    piece(bg, rect(-20, 856, W + 40, 130, 0), "#4a4c52", 3);
    bg.fillStyle = "#f1ede2";
    for (let k = 20; k < W; k += 170) bg.fillRect(k, 916, 90, 10);
    piece(bg, rect(-20, 982, W + 40, 120, 0), "#d8d1c0", 3);
  }
  /** A torn-paper cloud: puffs on a flat foot, as if cut from one sheet. */
  function cloud(g, x, y, s, fill = "#fbf8f1", seed = 1) {
    const r = rng(seed);
    const p = new Path2D();
    const puffs = 4 + Math.floor(r() * 3);
    for (let k = 0; k < puffs; k++) {
      const u = k / (puffs - 1);
      const rr = (34 + r() * 30) * (1 - Math.abs(u - 0.5) * 0.7) * s;
      const cx = x + (u - 0.5) * 230 * s;
      const cy = y - rr * 0.45;
      p.moveTo(cx + rr, cy);
      p.arc(cx, cy, rr, 0, Math.PI * 2);
    }
    p.rect(x - 125 * s, y - 24 * s, 250 * s, 24 * s);
    piece(g, p, fill, 4);
  }
  /** Open sky: a pale gradient, a low sun and a deck of cloud tops far below. */
  function sky() {
    const air = bg.createLinearGradient(0, 0, 0, H);
    air.addColorStop(0, "#8fb6cf");
    air.addColorStop(0.7, "#d7e4e8");
    air.addColorStop(1, "#efe6d2");
    bg.fillStyle = air;
    bg.fillRect(0, 0, W, H);
    piece(bg, circle([1580, 190], 80), "#f6e3a6", 5);
    if (visual.clouds?.length) return;
    for (let row = 0; row < 3; row++) {
      const r = rng(31 + row);
      for (let x = -120; x < W + 200; x += 170 + r() * 90) cloud(bg, x, 900 + row * 70, 1.4 + row * 0.35 + r() * 0.3, row ? "#fbf8f1" : "#e7ecee", 400 + row * 37 + x);
    }
  }
  /**
   * Clouds drifting past, far ones slowly, so the camera seems to fly: photographs of real clouds
   * when the scene gives them (any setting), else paper ones in the sky setting. Real clouds go
   * round in turn, each at its own height, size and speed, so no two in view are the same one.
   */
  // Real clouds keep their soft edges: a paper edge would cut a hard line round every wisp.
  const real = (visual.clouds ?? []).map((c) => scene.decoded?.[c.file]).filter(Boolean);
  // Up in the air they fill the frame, the near ones passing in front of the planes; over the
  // ground they keep to the sky above the horizon, all of them far away.
  const aloft = visual.setting === "sky" || (Boolean(visual.picture) && visual.ground === "none");
  const drifting = real.length
    ? Array.from({ length: Math.min(8, real.length * 2) }, (_, k) => {
        const r = rng(191 + k);
        const near = aloft && k % 4 === 3;
        const image = real[k % real.length];
        const tall = near ? 330 + r() * 120 : aloft ? 120 + r() * 120 : 70 + r() * 90;
        const y = near ? 640 + r() * 300 : aloft ? 160 + r() * 520 : 150 + r() * 230;
        return { x: (k / Math.min(8, real.length * 2)) * (W + 900) + r() * 200, y, image, tall, speed: near ? 150 : aloft ? 30 + tall * 0.15 : 12 + tall * 0.1, near, flip: k >= real.length };
      })
    : visual.setting === "sky"
      ? Array.from({ length: 7 }, (_, k) => {
          const r = rng(91 + k);
          const near = k % 3 === 0;
          return { x: r() * (W + 600), y: 120 + r() * 620, s: near ? 1.3 + r() * 0.4 : 0.55 + r() * 0.4, speed: near ? 160 : 45 + r() * 30, seed: 600 + k * 13, near };
        })
      : [];
  function drift(g, d, t) {
    const span = d.image ? W + 900 : W + 600;
    const x = ((((d.x - d.speed * t) % span) + span) % span) - (d.image ? 450 : 300);
    if (!d.image) return cloud(g, x, d.y, d.s, "#fbf8f1", d.seed);
    const w = (d.image.width / d.image.height) * d.tall;
    g.save();
    g.globalAlpha = d.near ? 0.95 : 0.88;
    g.translate(x, d.y);
    g.scale(d.flip ? -1 : 1, 1);
    g.drawImage(d.image, -w / 2, -d.tall, w, d.tall);
    g.restore();
  }
  /** An airport: a generic terminal with jet bridges, a control tower, grass and the apron. */
  function airport() {
    const air = bg.createLinearGradient(0, 0, 0, 700);
    air.addColorStop(0, "#c9dbe4");
    air.addColorStop(1, "#efe6d2");
    bg.fillStyle = air;
    bg.fillRect(0, 0, W, H);
    if (!visual.clouds?.length) for (const [x, y, k, seed] of [[280, 170, 0.9, 5], [1020, 110, 0.7, 6], [1500, 220, 0.6, 7]]) cloud(bg, x, y, k, "#fbf8f1", seed);
    // The control tower: a shaft, a glazed cab wider than it and a mast.
    piece(bg, slab([1640, 720], [1640, 330], 70, 54), "#e4ded0", 4);
    piece(bg, poly([[1560, 300], [1720, 300], [1700, 350], [1580, 350]]), "#3c4d5c", 4);
    piece(bg, rect(1550, 282, 180, 22, 4), "#e4ded0", 3);
    piece(bg, rect(1574, 350, 132, 16, 3), "#cfc6b2", 3);
    piece(bg, slab([1640, 284], [1640, 220], 6, 4), "#55575d", 2);
    // The terminal: a long glass hall under a wave of a roof.
    piece(bg, rect(-30, 520, 1500, 210, 2), "#d9d4c6", 4);
    for (let x = 0; x < 1460; x += 64) piece(bg, rect(x + 6, 548, 52, 150, 2), "#9fbac8", 2);
    const roof = new Path2D();
    roof.moveTo(-40, 540);
    for (let x = -40; x <= 1500; x += 20) roof.lineTo(x, 500 - 26 * Math.sin((x / 1500) * Math.PI));
    roof.lineTo(1500, 540);
    roof.closePath();
    piece(bg, roof, "#eeeae0", 4);
    // Jet bridges reaching out from the hall.
    for (const x of [260, 760, 1220]) {
      piece(bg, slab([x, 640], [x + 150, 690], 46, 46), "#cfd3d6", 3);
      piece(bg, slab([x + 150, 690], [x + 150, 745], 14, 14), "#55575d", 2);
    }
    // Grass, then the apron's concrete with its joints and the yellow taxi line.
    piece(bg, rect(-20, 726, W + 40, 50, 0), "#9db07a", 3);
    piece(bg, rect(-20, 770, W + 40, 340, 0), "#a7a9ad", 3);
    bg.strokeStyle = "rgba(40, 42, 48, 0.18)";
    bg.lineWidth = 2;
    for (let y = 800; y < H; y += 34 + (y - 800) * 0.25) {
      bg.beginPath();
      bg.moveTo(0, y);
      bg.lineTo(W, y);
      bg.stroke();
    }
    for (let k = -12; k <= 12; k++) {
      bg.beginPath();
      bg.moveTo(960 + k * 110, 772);
      bg.lineTo(960 + k * 300, H);
      bg.stroke();
    }
    bg.fillStyle = "#e3b23c";
    bg.fillRect(0, 990, W, 10);
    bg.fillStyle = "rgba(40, 42, 48, 0.3)";
    bg.fillRect(0, 1000, W, 3);
  }
  /** A civic square: a generic domed hall with columns, flags and a paved plaza for a crowd. */
  function square() {
    const sky = bg.createLinearGradient(0, 0, 0, 760);
    sky.addColorStop(0, "#c9dbe4");
    sky.addColorStop(1, "#efe6d2");
    bg.fillStyle = sky;
    bg.fillRect(0, 0, W, H);
    for (const [x, y, k] of [[260, 150, 1], [1660, 120, 0.9], [1180, 70, 0.6]]) {
      const cloud = new Path2D();
      for (const [dx, dy, rr] of [[0, 0, 46], [52, -18, 56], [110, 0, 44], [56, 16, 44]]) cloud.moveTo(x + dx * k + rr * k, y + dy * k), cloud.arc(x + dx * k, y + dy * k, rr * k, 0, Math.PI * 2);
      piece(bg, cloud, "#fbf8f1", 4);
    }
    const stone = "#ebe4d4";
    const shadow = "#cfc6b2";
    for (const tx of [70, 210, 1710, 1850]) {
      piece(bg, slab([tx, 700], [tx, 600], 16, 12), "#6b4a2e", 3);
      piece(bg, circle([tx, 560], 70), "#5f8a50", 4);
    }
    // Wings either side, then the hall: podium, columns, pediment, drum and dome.
    for (const x of [170, 1440]) {
      piece(bg, rect(x, 470, 310, 220, 2), stone, 4);
      piece(bg, rect(x - 8, 456, 326, 20, 2), shadow, 3);
      for (let k = 0; k < 4; k++) for (let row = 0; row < 2; row++) piece(bg, rect(x + 26 + k * 72, 500 + row * 90, 44, 64, 18), "#7d8794", 2);
    }
    const dome = new Path2D();
    dome.ellipse(960, 238, 160, 150, 0, Math.PI, Math.PI * 2);
    dome.closePath();
    piece(bg, rect(780, 230, 360, 90, 2), stone, 4);
    for (let k = 0; k < 7; k++) piece(bg, rect(800 + k * 48, 248, 22, 52, 10), "#7d8794", 2);
    piece(bg, dome, "#dfe3e6", 5);
    bg.strokeStyle = "rgba(60, 70, 80, 0.3)";
    bg.lineWidth = 3;
    for (let k = -3; k <= 3; k++) {
      bg.beginPath();
      bg.ellipse(960, 238, Math.abs(k) * 50 + 1, 150, 0, Math.PI, Math.PI * 2);
      bg.stroke();
    }
    piece(bg, rect(936, 60, 48, 40, 4), stone, 3);
    piece(bg, poly([[930, 62], [960, 30], [990, 62]]), "#dfe3e6", 3);
    piece(bg, rect(452, 400, 1016, 44, 2), stone, 4);
    piece(bg, poly([[440, 404], [1480, 404], [960, 300]]), stone, 5);
    piece(bg, poly([[520, 394], [1400, 394], [960, 322]]), shadow, 2);
    piece(bg, rect(500, 444, 920, 160, 0), "#8d939c", 2);
    for (let k = 0; k < 10; k++) {
      const x = 520 + k * 97.5;
      piece(bg, rect(x, 446, 40, 156, 4), stone, 3);
      piece(bg, rect(x - 8, 444, 56, 12, 3), shadow, 2);
      piece(bg, rect(x - 6, 594, 52, 12, 3), shadow, 2);
    }
    piece(bg, rect(440, 604, 1040, 80, 2), stone, 4);
    for (let k = 0; k < 5; k++) piece(bg, rect(400 - k * 24, 684 + k * 16, 1120 + k * 48, 18, 2), k % 2 ? stone : shadow, 3);
    // Two flagpoles with plain striped flags.
    for (const [x, a, b] of [[300, COLOURS.navy, COLOURS.ochre], [1620, COLOURS.teal, "#f1ede2"]]) {
      piece(bg, slab([x, 770], [x, 250], 10, 8), "#55575d", 3);
      const flag = poly([[x + 4, 260], [x + 150, 270], [x + 146, 346], [x + 4, 338]]);
      piece(bg, flag, a, 4);
      bg.save();
      bg.clip(flag);
      bg.fillStyle = b;
      bg.fillRect(x, 290, 160, 26);
      bg.restore();
    }
    // The paved plaza.
    piece(bg, rect(-20, 764, W + 40, 340, 0), "#d9d1bf", 3);
    bg.strokeStyle = "rgba(90, 80, 60, 0.18)";
    bg.lineWidth = 2;
    for (let y = 790; y < H; y += 30 + (y - 790) * 0.12) {
      bg.beginPath();
      bg.moveTo(0, y);
      bg.lineTo(W, y);
      bg.stroke();
    }
    for (let k = -12; k <= 12; k++) {
      bg.beginPath();
      bg.moveTo(960 + k * 70, 766);
      bg.lineTo(960 + k * 190, H);
      bg.stroke();
    }
  }

  // Grain and a vignette over the whole print.
  bg.globalAlpha = 0.18;
  bg.fillStyle = grain;
  bg.fillRect(0, 0, W, H);
  bg.globalAlpha = 1;
  const vignette = bg.createRadialGradient(W / 2, H / 2, H * 0.45, W / 2, H / 2, H * 1.05);
  vignette.addColorStop(0, "rgba(0,0,0,0)");
  vignette.addColorStop(1, "rgba(0,0,0,0.42)");
  bg.fillStyle = vignette;
  bg.fillRect(0, 0, W, H);

  // ---- The cast ----
  /** Travel runs from just off one edge to just off the other; a standing place is in the frame. */
  const X = (u) => -320 + u * (W + 640);
  const A = (u) => 90 + u * (W - 180);
  const actors = visual.actors.map((a, i) => {
    const kind = a.kind;
    const vehicle = kind === "car" || kind === "bus" || kind === "bicycle" || kind === "truck" || kind === "plane";
    const action = a.action || (kind === "plane" ? "fly" : vehicle ? "drive" : kind === "picture" ? "pop" : "walk");
    const lane = LANES[a.lane || (vehicle && kind !== "bicycle" ? "middle" : "front")];
    const moving = a.to !== undefined && a.from !== undefined && a.to !== a.from;
    const from = moving ? X(a.from) : A(a.at ?? a.from ?? 0.5);
    const to = moving ? X(a.to) : from;
    // Footage walks at its own pace: moved that fast, its feet stay planted.
    const paced = a.motion?.pace ? a.motion.pace * (a.height ?? 430) : 0;
    const speed = paced || ({ walk: 190, run: 430, fly: 620, drive: kind === "bus" || kind === "truck" ? 520 : kind === "bicycle" ? 380 : kind === "plane" ? 300 : 700 }[action] ?? 220);
    const seconds = a.seconds ?? Math.abs(to - from) / (speed * lane.s);
    const start = at(a.cue, 0);
    const facing = moving ? Math.sign(to - from) : a.facing === "left" ? -1 : 1;
    const image = kind === "picture" && a.picture ? edged(a.picture.file, a.print, Boolean(a.motion)) : null;
    return { ...a, i, kind, action, lane, moving, from, to, seconds, start, facing, image, look: lookOf(i, a.colour), colour: COLOURS[a.colour || (kind === "bus" ? "ochre" : kind === "plane" ? "navy" : "signal")] };
  });
  // A crowd: many puppets in rows behind the named actors, marching together or standing, about
  // one in three holding a placard with one of the given slogans.
  const crowd = visual.crowd;
  if (crowd?.pictures?.length) {
    // A crowd of photo cut-outs in three rows at the foot of the frame, bobbing out of step, with
    // placards raised from the middle of it.
    const r = rng(7303);
    const march = crowd.action === "march";
    // Walking away towards the backdrop: everyone on the spot, the rows drawing up and in.
    const away = crowd.action === "away";
    const recede = away ? crowd.seconds ?? 8 : 0;
    const signs = crowd.signs ?? [];
    const from = X(crowd.from ?? 0);
    const to = X(crowd.to ?? (march ? 0.75 : crowd.from ?? 0));
    const direction = Math.sign(to - from) || 1;
    const seconds = crowd.seconds ?? Math.abs(to - from) / 150;
    const rows = [{ y: 930, s: 0.72 }, { y: 1010, s: 0.86 }, { y: 1100, s: 1 }];
    // Each person once: the same face twice in one shot gives the collage away.
    const count = Math.min(crowd.count, crowd.pictures.length);
    for (let k = 0; k < count; k++) {
      const row = k % 3;
      const lane = rows[row];
      const picture = crowd.pictures[k % crowd.pictures.length];
      const spread = (k + 0.1 + r() * 0.8) / count;
      const x = march ? -direction * spread * 1400 : A(spread);
      // A marcher faces where the crowd goes (a picture facing left is mirrored first); anyone
      // standing or seen from behind may face either way.
      const coin = r() < 0.5;
      actors.push({
        i: 300 + k, kind: "picture", action: march || (away && picture.motion) ? "walk" : k % 4 === 0 ? "pump" : "bob", lane, moving: march, recede,
        start: at(crowd.cue, 0) + (march ? 0 : r() * 0.6), from: (march ? from : 0) + x, to: (march ? to : 0) + x,
        seconds: march ? seconds : 1, facing: march ? direction : 1, flip: march ? picture.faces === "left" : coin, height: 440 + r() * 160,
        image: edged(picture.file, crowd.print ?? "mono", Boolean(picture.motion)), motion: picture.motion, offset: r() * 3, look: lookOf(300 + k), depth: lane.y - 400,
      });
    }
    const placards = signs.length ? Math.max(signs.length, Math.round(count / 3)) : 0;
    for (let k = 0; k < placards; k++) {
      // Evenly spaced across the middle of the crowd, clear of the people standing at either
      // edge, and every other one held higher so neighbouring cards never cover each other.
      const spread = 0.1 + (0.8 * (k + 0.5 + (r() - 0.5) * 0.2)) / placards;
      const row = k % 2;
      actors.push({
        i: 500 + k, kind: "placard", lane: { y: rows[row].y + 1, s: rows[row].s }, depth: rows[row].y - 399, recede, moving: false, start: at(crowd.cue, 0) + 0.4 + r() * 1.2,
        from: A(spread), to: A(spread), seconds: 1, facing: 1, sign: signs[k % signs.length], style: k % 4,
        stick: (k % 2 ? 100 : 260) + r() * 30, hands: 330 + r() * 40, tilt: (r() - 0.5) * 0.16, offset: r() * 3,
      });
    }
  } else if (crowd) {
    const r = rng(5501);
    const march = crowd.action === "march";
    const signs = crowd.signs ?? [];
    const ROWS = 4;
    const from = X(crowd.from ?? 0);
    const to = X(crowd.to ?? (march ? 0.75 : crowd.from ?? 0));
    const direction = Math.sign(to - from) || 1;
    const band = Math.max(600, crowd.count * 46);
    const seconds = crowd.seconds ?? Math.abs(to - from) / 150;
    for (let k = 0; k < crowd.count; k++) {
      const row = k % ROWS;
      const lane = { y: 790 + row * 44, s: 0.46 + row * 0.085 };
      const signer = signs.length > 0 && k % 3 === 1;
      const action = signer ? "sign" : march ? (k % 3 === 2 ? "cheer" : "walk") : k % 2 ? "cheer" : "stand";
      const spread = (k + r() * 0.9) / crowd.count;
      const x = march ? -direction * spread * band + (r() - 0.5) * 30 : 120 + spread * 1680;
      actors.push({
        i: 100 + k, kind: "person", action, lane, moving: march, start: at(crowd.cue, 0) + (march ? 0 : r() * 0.5),
        from: (march ? from : 0) + x, to: (march ? to : 0) + x, seconds: march ? seconds : 1,
        facing: march ? direction : r() < 0.5 ? -1 : 1, look: lookOf(100 + k), sign: signer ? signs[Math.floor(k / 3) % signs.length] : undefined,
        offset: r() * 3,
      });
    }
  }
  // A photo crowd stays behind the named actors, whatever their lane: the speaker, the car passing
  // in front, the face in close-up are what the shot is about.
  // In one lane, whatever is passing goes in front of whoever stands there.
  const depth = (a) => (a.depth ?? a.lane.y) + (a.moving ? 0.5 : 0);
  const order = [...actors].sort((a, b) => depth(a) - depth(b));

  function place(actor, t) {
    const p = actor.moving ? clamp((t - actor.start) / actor.seconds) : 1;
    const x = actor.from + (actor.to - actor.from) * p;
    return { x, travelled: Math.abs(x - actor.from) / actor.lane.s, p };
  }

  /**
   * Where a flying actor is: its altitude (0 on its lane, 1 at the top of the frame) eases from
   * where it starts to where its climb takes it, and it pitches along that path.
   */
  const ease = (p) => p * p * (3 - 2 * p);
  function flight(actor, p) {
    const a0 = actor.altitude ?? 0.6;
    const a1 = clamp(a0 + (actor.climb ?? 0));
    const height = (q) => actor.lane.y - (a0 + (a1 - a0) * ease(clamp(q))) * (actor.lane.y - 110);
    const y = height(p);
    const dx = (Math.abs(actor.to - actor.from) || 1) * 0.02;
    const dy = height(p + 0.01) - height(p - 0.01);
    return { y, pitch: Math.atan2(dy, dx), up: a0 + (a1 - a0) * ease(clamp(p)) };
  }

  /** A contrail of torn paper dashes along the way it came, oldest fading first. */
  function trail(g, actor, t, s, lift) {
    const { p } = place(actor, t);
    const length = Math.abs(actor.to - actor.from);
    const dashes = Math.floor((p * length) / 70);
    for (let k = 0; k < dashes; k++) {
      const q = p - ((k + 1) * 70) / length;
      if (q < 0) break;
      const x = actor.from + (actor.to - actor.from) * q;
      const { y, pitch } = flight(actor, q);
      const age = (k + 1) / 14;
      if (age > 1) break;
      g.save();
      g.globalAlpha = 0.9 * (1 - age);
      g.translate(x, y - lift);
      g.rotate(pitch * actor.facing);
      piece(g, rect(-22, -5, 44, 10, 5), "#fbf8f1", 2);
      g.restore();
    }
  }

  function puffs(g, actor, t, tail) {
    // Exhaust: paper clouds left behind every half second, rising and fading.
    for (let k = 0; k < 5; k++) {
      const born = Math.floor(t / 0.5) * 0.5 - k * 0.5;
      const age = t - born;
      if (born < actor.start || age > 2.2) continue;
      const then = place(actor, born);
      const x = then.x - actor.facing * tail * actor.lane.s;
      const y = actor.lane.y - 40 * actor.lane.s - age * 40;
      g.globalAlpha = clamp(1 - age / 2.2) * 0.9;
      piece(g, circle([x, y], (10 + age * 16) * actor.lane.s), "#d9d6cf", 3);
      g.globalAlpha = 1;
    }
  }

  /**
   * t is the animation's own stepped time, for poses; now is the video's time, for where things
   * are, so travel, flight and the camera glide while limbs still move frame by frame.
   */
  function drawActor(g, actor, t, frame, now = t) {
    if (now < actor.start && actor.moving && !track) return;
    const placed = place(actor, now);
    const { p } = placed;
    const { travelled } = place(actor, t);
    const x = actor.recede ? placed.x + (W / 2 - placed.x) * 0.18 * clamp((now - actor.start) / actor.recede) : placed.x;
    if (actor.moving && p >= 1 && (actor.to < -150 || actor.to > W + 150)) return;
    const r = rng(9000 + actor.i * 7919 + frame * 31);
    const jitter = track ? 0.22 : 1;
    const jx = (r() - 0.5) * 3 * jitter;
    const jy = (r() - 0.5) * 2.4 * jitter;
    const jr = (r() - 0.5) * 0.012 * jitter;
    // A crowd walking away draws up the frame, closer together and smaller.
    const k = actor.recede ? clamp((now - actor.start) / actor.recede) : 0;
    const lane = k ? { y: actor.lane.y - 130 * k * actor.lane.s, s: actor.lane.s * (1 - 0.22 * k) } : actor.lane;
    const s = lane.s;
    if (actor.action === "fly") {
      // In the air: no lane underfoot, only a shadow on the ground while it is low.
      const { y, pitch, up } = flight(actor, p);
      const tall = actor.image ? actor.height ?? 300 : 300;
      const sway = Math.sin((now - actor.start) * 2.1 + actor.i) * 5;
      if (actor.trail !== false) trail(g, actor, now, s, tall * 0.42 * s);
      if (up < 0.25 && visual.setting !== "sky") {
        g.fillStyle = `rgba(10, 10, 14, ${0.2 * (1 - up / 0.25)})`;
        g.beginPath();
        g.ellipse(x, lane.y + 2, 300 * s * (1 - up), 12 * s, 0, 0, Math.PI * 2);
        g.fill();
      }
      g.save();
      g.translate(x + jx, y + jy + sway - (tall / 2) * s);
      // A photograph already shows its plane's attitude, so it pitches only half as far.
      const tilt = Math.max(-0.4, Math.min(0.4, pitch)) * (actor.image ? 0.5 : 1);
      g.rotate(tilt * actor.facing + jr + 0.015 * Math.sin((now - actor.start) * 1.7));
      g.translate(0, (tall / 2) * s);
      g.scale(s * actor.facing, s);
      if (actor.kind === "plane") drawPlane(g, actor.colour, up < 0.04, actor.i % 3);
      else if (actor.image) drawPicture(g, actor, t, travelled, p);
      g.restore();
      return;
    }
    // A soft shadow where it touches the ground.
    g.fillStyle = "rgba(10, 10, 14, 0.2)";
    g.beginPath();
    const pictureWidth = actor.image ? (cellAspect(actor) * (actor.height ?? 430)) / 2.4 : 60;
    const footprint = { bus: 420, truck: 380, plane: 330, car: 270, bicycle: 180 }[actor.kind] ?? pictureWidth;
    if (actor.kind !== "placard") g.ellipse(x, lane.y + 2, footprint * s, 12 * s, 0, 0, Math.PI * 2);
    g.fill();
    const vehicle = actor.kind === "car" || actor.kind === "bus" || actor.kind === "truck";
    if (vehicle && actor.moving && p > 0 && p < 1) puffs(g, actor, now, actor.kind === "car" ? 270 : 400);
    g.save();
    g.translate(x + jx, lane.y + jy);
    g.rotate(jr);
    g.scale(s * actor.facing, s);
    if (actor.kind === "person") {
      g.scale(FIGURE, FIGURE);
      const stride = (actor.action === "run" ? 260 : 200) * FIGURE;
      const travelling = actor.moving && t >= actor.start && p < 1;
      const phase = actor.moving ? (travelled / stride) * Math.PI * 2 : t * 2;
      const legs = ["walk", "run"].includes(actor.action);
      const action = t < actor.start || (legs && !travelling) ? "stand" : actor.action;
      const pose = posePerson(action, phase, t - actor.start + (actor.offset ?? 0));
      if (travelling && !legs) {
        // Marching while waving a sign or a fist: the legs walk, the arms keep the gesture.
        const walk = posePerson("walk", phase, 0);
        Object.assign(pose, { thigh: walk.thigh, shin: walk.shin, lean: walk.lean });
      }
      drawPerson(g, pose, actor.look, actor.sign, actor.facing);
    } else if (actor.kind === "car") {
      g.translate(0, Math.sin(travelled / 37) * 2);
      drawCar(g, travelled, actor.colour);
      if (actor.moving && p > 0 && p < 1) speedLines(g, -300);
    } else if (actor.kind === "bus") {
      g.translate(0, Math.sin(travelled / 51) * 2);
      drawBus(g, travelled, actor.colour);
      if (actor.moving && p > 0 && p < 1) speedLines(g, -450);
    } else if (actor.kind === "truck") {
      g.translate(0, Math.sin(travelled / 47) * 2);
      drawTruck(g, travelled, actor.colour);
      if (actor.moving && p > 0 && p < 1) speedLines(g, -400);
    } else if (actor.kind === "plane") {
      // Taxiing or parked at the stand: on its wheels, rocking a little on the joints.
      g.translate(0, actor.moving && p > 0 && p < 1 ? Math.abs(Math.sin(travelled / 60)) * -2 : 0);
      drawPlane(g, actor.colour, true, actor.i % 3);
    } else if (actor.kind === "bicycle") {
      drawBicycle(g, travelled, actor.look);
    } else if (actor.image) {
      drawPicture(g, actor, t, travelled, p);
    } else if (actor.kind === "placard") {
      drawPlacard(g, actor, t);
    }
    g.restore();
  }

  function speedLines(g, from, height = 200) {
    g.fillStyle = "rgba(251, 248, 241, 0.9)";
    for (const [dy, w] of [[-0.75, 90], [-0.55, 150], [-0.35, 70]]) g.fillRect(from - w, dy * height, w, 7);
  }

  /** A placard on a stick, raised from among the crowd, pumping up and down out of step. */
  function drawPlacard(g, actor, t) {
    const local = t - actor.start;
    if (local < 0) return;
    const rise = Math.min(1, local * 3);
    const pump = 16 * Math.max(0, Math.sin(local * 4.2 + (actor.offset ?? 0) * 5));
    const base = -(actor.hands ?? 300) - pump + (1 - rise) * 260;
    const stick = actor.stick ?? 150;
    g.rotate((actor.tilt ?? 0) + 0.05 * Math.sin(local * 2.4 + (actor.offset ?? 0)));
    piece(g, slab([0, base + 80], [0, base - stick], 12, 12), "#b88a52", 3);
    g.translate(0, base - stick - 90);
    g.scale(actor.facing, 1);
    card(g, actor.sign, actor.style ?? 0);
  }

  /** Where a moving cut-out's frames sit in its sheet (src/media/motion.ts), inside the cut edge. */
  function cells(actor) {
    const img = actor.image;
    const m = img.margin ?? 0;
    const motion = actor.motion;
    const columns = motion ? motion.columns : 1;
    const rows = motion ? Math.ceil(motion.frames / columns) : 1;
    const w = motion ? (img.width - m * 2) / columns : img.width;
    const h = motion ? (img.height - m * 2) / rows : img.height;
    return { m: motion ? m : 0, columns, w, h };
  }
  function cellAspect(actor) {
    const { w, h } = cells(actor);
    return w / h;
  }

  function drawPicture(g, actor, t, travelled, p) {
    const img = actor.image;
    const motion = actor.motion;
    const height = actor.height ?? 430;
    const width = cellAspect(actor) * height;
    const local = t - actor.start;
    let angle = 0;
    let lift = 0;
    let scale = 1;
    if (motion && (actor.action === "walk" || actor.action === "run" || actor.action === "drive")) {
      // The footage moves by itself: no hop, no rock.
    } else if (actor.action === "walk" || actor.action === "run") {
      // The cut-out walk: a hop and a rock from one corner to the other on each step.
      const step = travelled / (actor.action === "run" ? 120 : 90);
      angle = 0.05 * Math.sin(step * Math.PI);
      lift = 14 * Math.abs(Math.sin(step * Math.PI));
    } else if (actor.action === "drive") {
      lift = 3 * Math.abs(Math.sin(travelled / 30));
    } else if (actor.action === "bob" || actor.action === "pump") {
      // A crowd's restless bounce: each cut-out out of step with the next.
      const o = (actor.offset ?? 0) * 7;
      lift = (actor.action === "pump" ? 16 : 7) * Math.max(0, Math.sin(local * (actor.action === "pump" ? 5 : 3.4) + o));
      angle = 0.018 * Math.sin(local * 2.2 + o);
    } else if (actor.action === "wave") {
      angle = 0.12 * Math.sin(local * 6);
    } else if (actor.action === "pop") {
      const steps = [0, 0.45, 1.15, 0.95, 1];
      scale = steps[Math.min(steps.length - 1, Math.max(0, Math.floor(local * RATE)))];
      if (local < 0) scale = 0;
    }
    if (scale <= 0) return;
    g.translate(0, -lift);
    g.rotate(angle * (actor.facing < 0 ? -1 : 1));
    g.scale(scale * (actor.flip ? -1 : 1), scale);
    g.save();
    g.shadowColor = "rgba(20, 14, 8, 0.4)";
    g.shadowBlur = 10;
    g.shadowOffsetX = 6;
    g.shadowOffsetY = 9;
    if (motion) {
      // The footage plays at its own rate, from a different frame for each cut-out in a crowd. It
      // stops on its first frame until its cue, and a walker that has arrived stands on its last.
      const { m, columns, w, h } = cells(actor);
      const arrived = actor.moving && p >= 1 && actor.action === "walk";
      const run = Math.max(0, local) + (actor.offset ?? 0) * 2;
      const index = arrived ? 0 : Math.floor(run * motion.rate + 1e-6) % motion.frames;
      const sx = m + (index % columns) * w;
      const sy = m + Math.floor(index / columns) * h;
      // Each cell holds the subject and its cut edge, with 18 px of 480 clear below the feet.
      g.drawImage(img, sx, sy, w, h, -width / 2, -height + (18 / 480) * height, width, height);
    } else {
      g.drawImage(img, -width / 2, -height, width, height);
    }
    g.restore();
    if (!track && actor.action === "drive" && actor.moving && p > 0 && p < 1) {
      // Behind the direction of travel, whichever way the photograph itself faces.
      if (actor.flip) g.scale(-1, 1);
      speedLines(g, -width / 2 - 16, height);
    }
  }

  if (visual.heading) {
    const block = header(visual, { width: 1100 });
    Object.assign(block.style, { background: "#fbf8f1", padding: "18px 30px 22px", boxShadow: "6px 9px 0 rgba(0,0,0,0.25)", transform: "rotate(-1.2deg)", width: "auto", maxWidth: "1100px" });
  }
  if (visual.caption) {
    const caption = el(stage, "label", visual.caption);
    caption.dataset.text = visual.caption;
    Object.assign(caption.style, {
      position: "absolute", left: "50%", top: "620px", transform: "translateX(-50%)", background: "rgba(10, 10, 12, 0.82)",
      color: "#fff", padding: "8px 18px", font: "500 34px 'JetBrains Mono', ui-monospace, monospace", whiteSpace: "nowrap",
    });
  }

  // The near glass crosses fastest. Keep the middle pane clear for the aircraft.
  function terminalWindow(offset) {
    c.save();
    c.translate(offset, 0);
    for (const x of [12, W - 12]) {
      c.fillStyle = "rgba(253,247,221,0.09)";
      c.fill(poly([[x + 180, 0], [x + 360, 0], [x - 60, H], [x - 240, H]]));
      piece(c, rect(x - 40, -20, 80, H + 40, 0), "#182431", 3);
      c.fillStyle = "#35495b";
      c.fillRect(x - 34, 0, 20, H);
      c.fillStyle = "#8196a0";
      c.fillRect(x - 34, 0, 3, H);
      for (const y of [84, 110, 924, 950]) pin(c, [x + 12, y], 4);
    }
    c.restore();
    piece(c, rect(-10, H - 50, W + 20, 62, 0), "#152332", 3);
    c.fillStyle = "#536778";
    c.fillRect(0, H - 49, W, 9);
  }

  on((t) => {
    // Poses change only on the animation's own frames; the camera, travel and clouds glide.
    const frame = Math.floor(t * RATE + 1e-6);
    const held = frame / RATE;
    c.clearRect(0, 0, W, H);
    c.save();
    const push = 1 + 0.035 * ease(clamp(t / Math.max(1, duration)));
    c.translate(W / 2, H * 0.62);
    c.scale(push, push);
    c.translate(-W / 2, -H * 0.62);
    const progress = clamp(t / duration);
    const offset = track ? (track === "left" ? 1 : -1) * (progress + ease(progress) - 1) : 0;
    // Overscan by more than the far layer's full displacement at either end.
    if (track) c.drawImage(back, -64 + offset * 56, -36, W + 128, H + 72);
    else c.drawImage(back, 0, 0, W, H);
    for (const d of drifting.filter((d) => !d.near)) drift(c, d, t);
    for (const actor of order) {
      if (track) {
        c.save();
        c.translate(offset * 216 * actor.lane.s ** 2, 0);
      }
      drawActor(c, actor, held, frame, t);
      if (track) c.restore();
    }
    for (const d of drifting.filter((d) => d.near)) drift(c, d, t);
    c.restore();
    if (track) terminalWindow(300 * offset);
  });
  footnote(visual.source);
};

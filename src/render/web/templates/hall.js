// A 3D flight over rows of identical units and down between them: server racks, shipping
// containers or solar panels. One unit can be picked out with a tag. Drawn with three.js; every
// position, light and blink is a function of time, so any frame can be drawn on its own.
window.TEMPLATES.hall = (T) => {
  const { visual, stage, colour, el, on, at, fit, settle, place, clamp } = T;
  const THREE = window.THREE;
  gsap.registerPlugin(SplitText);
  const ease = (p) => (p <= 0 ? 0 : p >= 1 ? 1 : 1 - Math.pow(2, -9 * p));
  const inOut = (p) => {
    const x = clamp(p);
    return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  };
  const lerp = (a, b, p) => a + (b - a) * p;
  const hash = (...values) => (values.reduce((h, v) => Math.imul(h ^ (v * 2654435761), 2246822519) >>> 0, 2166136261) % 10007) / 10007;

  const night = visual.units === "racks";
  if (night) stage.classList.add("dark");
  // three.js draws off screen and each frame is copied onto a plain canvas: a WebGL canvas on the
  // page left stale patches where the tag had been in the frame before.
  const surface = T.canvas();
  const gl = document.createElement("canvas");
  const renderer = new THREE.WebGLRenderer({ canvas: gl, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(1920, 1080, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  const sky = night ? colour.night : colour.paper;
  scene.background = new THREE.Color(sky);
  const camera = new THREE.PerspectiveCamera(42, 1920 / 1080, 0.1, 400);
  const glow = new THREE.PointLight(colour.signal, 0, 9, 1.6);
  scene.add(glow);

  /** Stripes or a grid drawn once on a canvas, used as a surface texture. */
  const texture = (draw, size = 128) => {
    const c = document.createElement("canvas");
    c.width = c.height = size;
    draw(c.getContext("2d"), size);
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    return map;
  };

  /**
   * A surface drawn twice on canvases: a grey height field, from which a normal map is worked out,
   * and the colour, in greys that the material's tint multiplies.
   */
  function relief(width, height, drawHeight, drawColour, strength = 3) {
    const make = () => {
      const c = document.createElement("canvas");
      c.width = width;
      c.height = height;
      return c;
    };
    const bump = make();
    drawHeight(bump.getContext("2d"));
    const field = bump.getContext("2d").getImageData(0, 0, width, height).data;
    const at = (x, y) => field[(Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))) * 4] / 255;
    const normals = make();
    const nc = normals.getContext("2d");
    const out = nc.createImageData(width, height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
        const dy = (at(x, y - 1) - at(x, y + 1)) * strength;
        const length = Math.hypot(dx, dy, 1);
        const i = (y * width + x) * 4;
        out.data[i] = (-dx / length * 0.5 + 0.5) * 255;
        out.data[i + 1] = (-dy / length * 0.5 + 0.5) * 255;
        out.data[i + 2] = (1 / length * 0.5 + 0.5) * 255;
        out.data[i + 3] = 255;
      }
    }
    nc.putImageData(out, 0, 0);
    const paint = make();
    drawColour(paint.getContext("2d"), bump);
    const map = new THREE.CanvasTexture(paint);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    const normalMap = new THREE.CanvasTexture(normals);
    normalMap.anisotropy = 8;
    return { map, normalMap };
  }

  /** Steel box faces: corrugated sides, a weathered roof, the door end and the closed end. */
  function containerFaces() {
    let seed = 7177;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    // Trapezoid corrugation across a run of pixels, as a height between 0 and 1.
    const corrugate = (g, length, across, period, vertical) => {
      for (let p = 0; p < length; p++) {
        const f = (p % period) / period;
        const h = f < 0.38 ? 1 : f < 0.5 ? 1 - (f - 0.38) / 0.12 : f < 0.88 ? 0 : (f - 0.88) / 0.12;
        const v = Math.round(60 + 140 * h);
        g.fillStyle = `rgb(${v},${v},${v})`;
        if (vertical) g.fillRect(p, 0, 1, across);
        else g.fillRect(0, p, across, 1);
      }
    };
    const frame = (g, w, h, rail, post) => {
      g.fillStyle = "rgb(235,235,235)";
      g.fillRect(0, 0, w, rail);
      g.fillRect(0, h - rail * 1.2, w, rail * 1.2);
      g.fillRect(0, 0, post, h);
      g.fillRect(w - post, 0, post, h);
    };
    // Grime: streaks running down from the top, dirt splashed up from the ground, rust at the seams.
    const weather = (g, w, h, amount) => {
      for (let i = 0; i < 70 * amount; i++) {
        const x = rnd() * w;
        const length = h * (0.2 + rnd() * 0.7);
        const gradient = g.createLinearGradient(0, 0, 0, length);
        gradient.addColorStop(0, `rgba(40, 30, 20, ${0.12 + rnd() * 0.18})`);
        gradient.addColorStop(1, "rgba(40, 30, 20, 0)");
        g.fillStyle = gradient;
        g.fillRect(x, 0, 1 + rnd() * 4, length);
      }
      const dirt = g.createLinearGradient(0, h * 0.6, 0, h);
      dirt.addColorStop(0, "rgba(70, 55, 40, 0)");
      dirt.addColorStop(1, `rgba(70, 55, 40, ${0.25 + 0.2 * amount})`);
      g.fillStyle = dirt;
      g.fillRect(0, 0, w, h);
      for (let i = 0; i < 40 * amount; i++) {
        const x = rnd() * w;
        const y = rnd() < 0.6 ? h - rnd() * h * 0.18 : rnd() * h;
        const r = 2 + rnd() * 9;
        const spot = g.createRadialGradient(x, y, 0, x, y, r);
        spot.addColorStop(0, `rgba(130, 60, 25, ${0.45 + rnd() * 0.3})`);
        spot.addColorStop(1, "rgba(130, 60, 25, 0)");
        g.fillStyle = spot;
        g.beginPath();
        g.ellipse(x, y, r, r * (1 + rnd() * 2), 0, 0, Math.PI * 2);
        g.fill();
      }
      for (let i = 0; i < 2500; i++) {
        g.fillStyle = rnd() < 0.5 ? "rgba(0,0,0,0.06)" : "rgba(255,255,255,0.06)";
        g.fillRect(rnd() * w, rnd() * h, 2, 2);
      }
    };
    // Shading from the height field, so ribs read even facing away from the sun.
    const shade = (g, bump, w, h, light = 0.82) => {
      g.fillStyle = `rgb(${light * 255},${light * 255},${light * 255})`;
      g.fillRect(0, 0, w, h);
      g.globalAlpha = 0.22;
      g.globalCompositeOperation = "multiply";
      g.drawImage(bump, 0, 0);
      g.globalCompositeOperation = "source-over";
      g.globalAlpha = 1;
    };
    const castings = (g, w, h, size) => {
      g.fillStyle = "rgba(25, 25, 25, 0.75)";
      for (const [x, y] of [[0, 0], [w - size, 0], [0, h - size], [w - size, h - size]]) g.fillRect(x, y, size, size);
      g.fillStyle = "rgba(0, 0, 0, 0.9)";
      for (const [x, y] of [[0, 0], [w - size, 0], [0, h - size], [w - size, h - size]]) g.fillRect(x + size * 0.3, y + size * 0.3, size * 0.4, size * 0.3);
    };

    const SW = 1024;
    const SH = 440;
    const sides = [0.6, 1.4].map((amount) => relief(SW, SH, (g) => {
      corrugate(g, SW, SH, 26, true);
      frame(g, SW, SH, 18, 22);
    }, (g, bump) => {
      shade(g, bump, SW, SH);
      weather(g, SW, SH, amount);
      // A plate near one end, where the owner's codes would be.
      g.fillStyle = "rgba(255,255,255,0.35)";
      g.fillRect(SW - 150, 40, 90, 34);
      castings(g, SW, SH, 26);
    }));
    const roof = relief(256, 640, (g) => {
      corrugate(g, 640, 256, 40, false);
      frame(g, 256, 640, 10, 12);
    }, (g, bump) => {
      shade(g, bump, 256, 640, 0.9);
      g.fillStyle = "rgba(255, 255, 255, 0.12)";
      g.fillRect(0, 0, 256, 640);
      weather(g, 256, 640, 0.5);
    }, 2);
    const EW = 256;
    const EH = 272;
    const doors = relief(EW, EH, (g) => {
      g.fillStyle = "rgb(150,150,150)";
      g.fillRect(0, 0, EW, EH);
      // Pressed panels on each leaf.
      for (const leaf of [0, 1]) {
        for (let k = 0; k < 3; k++) {
          g.fillStyle = "rgb(110,110,110)";
          g.fillRect(24 + leaf * 106, 28 + k * 76, 84, 60);
        }
      }
      g.fillStyle = "rgb(60,60,60)";
      g.fillRect(EW / 2 - 2, 14, 4, EH - 30);
      // Four locking bars, with their handles.
      g.fillStyle = "rgb(250,250,250)";
      for (const x of [44, 100, 156, 212]) {
        g.fillRect(x - 3, 12, 6, EH - 26);
        g.fillRect(x - 3, EH * 0.55, 18, 6);
      }
      frame(g, EW, EH, 14, 16);
    }, (g, bump) => {
      shade(g, bump, EW, EH, 0.8);
      g.fillStyle = "rgba(40,40,40,0.5)";
      for (const x of [44, 100, 156, 212]) {
        g.fillRect(x - 4, 10, 8, 10);
        g.fillRect(x - 4, EH - 24, 8, 10);
      }
      g.fillStyle = "rgba(60,60,60,0.55)";
      for (const y of [30, EH / 2, EH - 40]) {
        g.fillRect(14, y, 10, 14);
        g.fillRect(EW - 24, y, 10, 14);
      }
      weather(g, EW, EH, 0.8);
      castings(g, EW, EH, 18);
    }, 4);
    const end = relief(EW, EH, (g) => {
      corrugate(g, EH, EW, 30, false);
      frame(g, EW, EH, 14, 16);
    }, (g, bump) => {
      shade(g, bump, EW, EH);
      weather(g, EW, EH, 0.8);
      castings(g, EW, EH, 18);
    });
    return { sides, roof, doors, end };
  }

  // Each kind of unit: how it is built, how it arrives, and the flight over it.
  const kinds = {
    racks() {
      scene.fog = new THREE.Fog(sky, 14, 46);
      scene.add(new THREE.HemisphereLight(0xbfd4ff, 0x10141c, 1.1));
      const key = new THREE.DirectionalLight(0xffffff, 1.6);
      key.position.set(6, 14, 8);
      scene.add(key);
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 80), new THREE.MeshStandardMaterial({ color: colour.nightSoft, roughness: 0.9 }));
      floor.rotation.x = -Math.PI / 2;
      scene.add(floor);
      const grid = new THREE.GridHelper(60, 100, 0x3a4a5e, 0x26313f);
      grid.position.y = 0.01;
      scene.add(grid);
      for (const x of [-1.4, 1.4]) {
        const tray = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.08, 30), new THREE.MeshStandardMaterial({ color: 0x8a95a3, roughness: 0.6, metalness: 0.5 }));
        tray.position.set(x + (x < 0 ? 0.3 : -0.3), 2.7, -8.5);
        scene.add(tray);
      }
      const body = new THREE.BoxGeometry(1.05, 2.1, 0.6);
      body.translate(0, 1.05, 0);
      const ledShape = new THREE.BoxGeometry(0.05, 0.035, 0.01);
      const units = [];
      [-1.4, 1.4, -4.4, 4.4, -7.4, 7.4].forEach((x, r) => {
        for (let i = 0; i < 40; i++) {
          const mesh = new THREE.Mesh(body, new THREE.MeshStandardMaterial({ color: 0x1b2129, roughness: 0.55, metalness: 0.35 }));
          mesh.position.set(x, 0, 4 - i * 0.64);
          scene.add(mesh);
          const leds = [];
          for (let k = 0; k < 14; k++) {
            const led = new THREE.Mesh(ledShape, new THREE.MeshBasicMaterial({ color: 0x5be37d }));
            led.position.set(x < 0 ? 0.53 : -0.53, 0.25 + k * 0.13, -0.22 + Math.floor(hash(r, i, k) * 7) * 0.07);
            led.rotation.y = Math.PI / 2;
            mesh.add(led);
            leds.push({ led, phase: hash(k, i, r), rate: 1.5 + Math.floor(hash(i, k) * 5) * 0.6, amber: hash(r, k, i, 3) < 0.06 });
          }
          units.push({ mesh, leds, delay: Math.abs(x) * 0.08 + i * 0.03, picked: r === 1 && i === 15, base: 0x1b2129 });
        }
      });
      return {
        units,
        top: 2.25,
        emissive: 0.35,
        light: [-0.9, 1.3, 0],
        camera: (c) => [[lerp(6.5, -0.35, c), lerp(10.5, 1.7, c), lerp(14, 4.2, c)], [lerp(0, 0.6, c), lerp(0.5, 1.1, c), -6]],
        arrive(unit, p) {
          unit.mesh.scale.y = Math.max(0.001, p);
          unit.mesh.visible = p > 0.001;
        },
        tick(unit, t, pick) {
          for (const { led, phase, rate, amber } of unit.leds) {
            const on = t > 1.2 + unit.delay && Math.sin((t * rate + phase * 6.283) * 3.1) > -0.3;
            led.material.color.set(pick > 0.5 ? colour.highlight : amber ? colour.highlight : on ? 0x5be37d : 0x1f4a2b);
          }
        },
      };
    },

    containers() {
      scene.fog = new THREE.Fog(sky, 40, 140);
      scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7f6a, 1.3));
      const sun = new THREE.DirectionalLight(0xfff1dc, 1.5);
      sun.position.set(-20, 40, 18);
      scene.add(sun);
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(300, 300), new THREE.MeshStandardMaterial({ color: 0x9d988c, roughness: 1 }));
      ground.rotation.x = -Math.PI / 2;
      scene.add(ground);
      const faces = containerFaces();
      const PALETTE = [0xb5523b, 0x2f5d7c, 0x7d8a91, 0x3d7a6b, 0xc9a24a, 0x8c3b2e, 0x4b5966];
      // One set of materials per colour and wear, shared by every box that has them; the picked box
      // gets its own, since its colour changes.
      const sets = new Map();
      const materials = (tint, wear, own) => {
        const key = `${tint}-${wear}`;
        if (!own && sets.has(key)) return sets.get(key);
        const make = (face) => new THREE.MeshStandardMaterial({ color: tint, map: face.map, normalMap: face.normalMap, normalScale: new THREE.Vector2(1.4, 1.4), roughness: 0.72, metalness: 0.25 });
        const side = make(faces.sides[wear]);
        const set = [side, side, make(faces.roof), make(faces.roof), make(faces.doors), make(faces.end)];
        if (!own) sets.set(key, set);
        return set;
      };
      const box = new THREE.BoxGeometry(2.44, 2.59, 6.06);
      box.translate(0, 1.295, 0);
      const units = [];
      const columns = [-10.6, -7.9, -5.2, -2.5, 2.5, 5.2, 7.9, 10.6, -13.3, 13.3];
      columns.forEach((x, c) => {
        for (let i = 0; i < 12; i++) {
          const height = 1 + Math.floor(hash(c, i) * 4);
          for (let level = 0; level < height; level++) {
            const tint = PALETTE[Math.floor(hash(c, i, level) * PALETTE.length)];
            const picked = c === 4 && i === 5 && level === 0;
            const mesh = new THREE.Mesh(box, materials(tint, Math.floor(hash(c, i, level, 7) * faces.sides.length), picked));
            mesh.position.set(x, level * 2.59, 10 - i * 6.5);
            scene.add(mesh);
            units.push({ mesh, level, y: level * 2.59, delay: Math.abs(x) * 0.03 + i * 0.06 + level * 0.25, picked, base: tint });
          }
        }
      });
      return {
        units,
        top: 2.9,
        // Sunlit tops wash out to white with more.
        emissive: 0.08,
        light: [-2.2, 1.6, 0],
        camera: (c) => [[lerp(24, 0.3, c), lerp(34, 4.6, c), lerp(46, 22, c)], [lerp(0, 1.8, c), lerp(0, 2.6, c), lerp(-20, -26, c)]],
        arrive(unit, p) {
          unit.mesh.position.y = unit.y + (1 - p) * 9;
          unit.mesh.visible = p > 0.001;
        },
        tick() {},
      };
    },

    panels() {
      scene.fog = new THREE.Fog(sky, 30, 120);
      scene.add(new THREE.HemisphereLight(0xffffff, 0x9c8f70, 1.3));
      const sun = new THREE.DirectionalLight(0xfff4e0, 1.7);
      sun.position.set(10, 30, -20);
      scene.add(sun);
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(300, 300), new THREE.MeshStandardMaterial({ color: colour.land, roughness: 1 }));
      ground.rotation.x = -Math.PI / 2;
      scene.add(ground);
      const cells = texture((g, s) => {
        g.fillStyle = "#1d3557";
        g.fillRect(0, 0, s, s);
        g.strokeStyle = "rgba(200,220,255,0.55)";
        g.lineWidth = 2;
        for (let k = 0; k <= s; k += s / 6) {
          g.beginPath(); g.moveTo(k, 0); g.lineTo(k, s); g.stroke();
          g.beginPath(); g.moveTo(0, k); g.lineTo(s, k); g.stroke();
        }
      });
      const slab = new THREE.BoxGeometry(3.2, 0.06, 1.7);
      const post = new THREE.BoxGeometry(0.08, 1, 0.08);
      post.translate(0, 0.5, 0);
      const postMaterial = new THREE.MeshStandardMaterial({ color: 0x8d9096, metalness: 0.6, roughness: 0.4 });
      const units = [];
      for (let row = 0; row < 16; row++) {
        for (let i = -9; i <= 9; i++) {
          const x = i * 3.35;
          const z = 6 - row * 4.2;
          const stand = new THREE.Mesh(post, postMaterial);
          stand.position.set(x, 0, z);
          scene.add(stand);
          const mesh = new THREE.Mesh(slab, new THREE.MeshStandardMaterial({ color: 0xffffff, map: cells, roughness: 0.35, metalness: 0.4 }));
          mesh.position.set(x, 1.05, z);
          scene.add(mesh);
          units.push({ mesh, stand, delay: row * 0.12 + Math.abs(i) * 0.03, picked: row === 3 && i === 1, base: 0xffffff });
        }
      }
      return {
        units,
        top: 1.6,
        // The cells are dark, so the colour has to glow to show.
        emissive: 0.7,
        light: [0, 2.2, 1.2],
        camera: (c) => [[lerp(26, 1.2, c), lerp(30, 3.2, c), lerp(36, 9, c)], [lerp(0, 3.4, c), lerp(0, 0.8, c), lerp(-26, -20, c)]],
        arrive(unit, p) {
          // Panels tilt up to face the sun.
          unit.mesh.rotation.x = -0.5 * p;
          unit.mesh.visible = unit.stand.visible = p > 0.001;
        },
        tick() {},
      };
    },
  };
  const kind = kinds[visual.units]();
  const picked = kind.units.find((u) => u.picked);

  // Shade behind the heading so it stays readable over the scene.
  const shade = place(el(stage, ""), { left: 0, top: 0, width: 1920, height: 420, background: `linear-gradient(${sky}e6, ${sky}00)` });
  shade.style.pointerEvents = "none";
  const ink = night ? colour.paper : colour.ink;
  const header = place(el(stage, ""), { left: 140, top: 120, width: 1500 });
  const kicker = visual.kicker ? el(header, "kicker", visual.kicker) : undefined;
  if (kicker) Object.assign(kicker.style, { position: "relative", marginBottom: "22px" }), (kicker.dataset.text = visual.kicker);
  const heading = el(header, "", visual.heading);
  Object.assign(heading.style, { position: "relative", font: "900 84px/1.05 Inter", letterSpacing: "-0.03em", color: ink });
  heading.dataset.text = visual.heading;
  fit(heading, 190, 50);
  const tag = visual.tag
    ? place(el(stage, "", visual.tag), { left: 0, top: 0, padding: "14px 22px", background: colour.signal, color: "#fff", font: "700 30px/1 Inter", letterSpacing: "0.12em", textTransform: "uppercase", whiteSpace: "nowrap", opacity: 0 })
    : undefined;
  if (tag) tag.dataset.text = visual.tag;
  const tagAt = visual.cue !== undefined ? Math.max(1.5, at(visual.cue)) : Math.max(3, T.duration * 0.62);

  let timeline;
  settle(() => {
    const words = SplitText.create(heading, { type: "words", tag: "span" });
    const tl = gsap.timeline({ paused: true, defaults: { ease: "expo.out" } });
    if (kicker) tl.from(kicker, { opacity: 0, x: -30, duration: 0.6 }, 0.2);
    tl.from(words.words, { opacity: 0, y: 50, stagger: 0.1, duration: 0.8 }, 0.3).to({}, { duration: 0.01 }, T.duration);
    timeline = tl;
  });

  const point = new THREE.Vector3();
  on((t) => {
    timeline?.time(t);
    const [eye, look] = kind.camera(inOut(t / T.duration));
    camera.position.set(...eye);
    camera.lookAt(...look);
    // The tag is placed from the camera before the frame is drawn, so its matrices must be current.
    camera.updateMatrixWorld();
    const pick = tag || picked ? ease((t - tagAt) / 0.6) : 0;
    for (const unit of kind.units) {
      kind.arrive(unit, ease((t - 0.3 - unit.delay) / 0.9));
      const mine = unit.picked && visual.tag ? pick : 0;
      if (unit.picked) {
        for (const material of new Set([unit.mesh.material].flat())) {
          material.color.set(unit.base).lerp(new THREE.Color(colour.signal), mine);
          material.emissive.set(colour.signal).multiplyScalar(mine * kind.emissive);
        }
      }
      kind.tick(unit, t, mine);
    }
    if (picked && tag) {
      const [dx, dy, dz] = kind.light;
      glow.position.set(picked.mesh.position.x + dx, dy, picked.mesh.position.z + dz);
      // Daylight scenes need no glow: it would wash the unit out to white.
      glow.intensity = night ? pick * 9 : 0;
      // The tag follows the unit across the screen, kept inside the frame.
      point.set(picked.mesh.position.x, picked.mesh.position.y + kind.top, picked.mesh.position.z).project(camera);
      const width = tag.offsetWidth;
      const x = Math.min(1920 - 60 - width, Math.max(60, (point.x + 1) * 960 - 20));
      const y = Math.min(1080 - 120, Math.max(380, (1 - point.y) * 540 - 70));
      tag.style.transform = `translate(${x}px, ${y}px)`;
      tag.style.opacity = point.z < 1 ? pick : 0;
    }
    renderer.render(scene, camera);
    surface.drawImage(gl, 0, 0, 1920, 1080);
  });
};

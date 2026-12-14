// The 3D desk shared by the paper templates (unfold, paper). three.js draws off screen and each
// frame is copied onto a plain canvas on the page. The camera looks straight down; one world unit is
// one pixel of the frame at the desk's height, so a page lying flat is printed pixel for pixel. The
// light comes from the top left and is set so that a flat page shows its printed colours exactly,
// with soft shadows on the desk, which is one of the collage's surfaces. Pages are printed here,
// and their creases (the collage's crease field) baked into a normal map and a crease map.
window.DESK3D = (T, { surface: kind } = {}) => {
  const { visual, colour, clamp, between } = T;
  const THREE = window.THREE;

  const output = T.canvas();
  const gl = document.createElement("canvas");
  const renderer = new THREE.WebGLRenderer({ canvas: gl, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(1920, 1080, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene();

  const FOV = 30;
  const DISTANCE = 540 / Math.tan((FOV / 2) * (Math.PI / 180));
  const camera = new THREE.PerspectiveCamera(FOV, 1920 / 1080, 50, DISTANCE * 3);
  camera.position.set(0, 0, DISTANCE);

  // (sky + sun * cos) / pi = 1 on a flat page.
  const sunDirection = new THREE.Vector3(-0.42, 0.48, 0.77).normalize();
  const SKY = 1.35;
  const sky = new THREE.HemisphereLight(0xfff8ee, 0x9a8a74, SKY);
  sky.position.set(0, 0, 1);
  scene.add(sky);
  const sun = new THREE.DirectionalLight(0xfff3e2, (Math.PI - SKY) / sunDirection.z);
  sun.position.copy(sunDirection).multiplyScalar(2000);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -1400, right: 1400, top: 900, bottom: -900, near: 500, far: 4000 });
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 2;
  sun.shadow.radius = 5;
  scene.add(sun, sun.target);

  const DESK = -8;
  const deskMap = new THREE.CanvasTexture(T.surface(kind, 2400, 1350));
  deskMap.colorSpace = THREE.SRGBColorSpace;
  const desk = new THREE.Mesh(new THREE.PlaneGeometry(2400 * 1.02, 1350 * 1.02), new THREE.MeshLambertMaterial({ map: deskMap }));
  desk.position.z = DESK;
  desk.receiveShadow = true;
  scene.add(desk);

  const anisotropy = renderer.capabilities.getMaxAnisotropy();
  /** A canvas as a texture: colour pictures in sRGB, data (normals, creases) as they are. */
  function texture(canvas, srgb) {
    const map = new THREE.CanvasTexture(canvas);
    if (srgb) map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = anisotropy;
    return map;
  }

  /**
   * A page of graph paper `w` by `h` with the text printed on it: a kicker, one to three marker
   * strips, short lines under them and a year in the corner. Any of them may be left out. A
   * `centred` page sets its kicker and strips in the middle, as a cover.
   */
  function printPage(content, w, h, { centred = false } = {}) {
    const page = document.createElement("canvas");
    page.width = w; page.height = h;
    const c = page.getContext("2d");
    c.fillStyle = "#f1ecde";
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 40; i++) {
      const blot = c.createRadialGradient(0, 0, 0, 0, 0, 1);
      blot.addColorStop(0, `rgba(120,95,50,${between(0.02, 0.05)})`);
      blot.addColorStop(1, "rgba(120,95,50,0)");
      c.save();
      c.translate(between(0, w), between(0, h));
      c.scale(between(120, 340), between(80, 240));
      c.fillStyle = blot;
      c.beginPath(); c.arc(0, 0, 1, 0, Math.PI * 2); c.fill();
      c.restore();
    }
    c.fillStyle = "rgba(60, 74, 96, 0.10)";
    for (let x = 22; x < w; x += 44) c.fillRect(x, 0, 1.5, h);
    for (let y = 22; y < h; y += 44) c.fillRect(0, y, w, 1.5);

    const ink = colour.ink;
    const lines = content.lines ?? [];
    const size = Math.max(0, ...lines.map((l) => l.length)) > 16 ? 110 : 136;
    let y = centred ? (h - (content.kicker ? 40 : 0) - lines.length * (size * 1.2 + 18)) / 2 + 20 : 150;
    if (content.kicker) {
      c.font = "800 30px Inter";
      c.letterSpacing = "5px";
      c.fillStyle = colour.signal;
      const label = content.kicker.toUpperCase();
      c.fillText(label, centred ? (w - c.measureText(label).width) / 2 : 130, y);
      c.letterSpacing = "0px";
      y += 40;
    }
    lines.forEach((line, i) => {
      c.font = `900 ${size}px DocSerif, serif`;
      const width = c.measureText(line).width;
      c.save();
      c.translate(centred ? (w - width) / 2 + (i % 2 ? 18 : -18) : 130 + (i % 2) * 34, y + size * 0.1);
      c.rotate([-0.012, 0.01, -0.006][i]);
      c.fillStyle = colour.highlight;
      c.fillRect(-20, 0, width + 40, size * 1.2);
      c.fillStyle = ink;
      c.textBaseline = "alphabetic";
      c.fillText(line, 0, size * 0.92);
      c.restore();
      y += size * 1.2 + 18;
    });
    y += 54;
    c.font = "600 46px Inter";
    for (const text of content.body ?? []) {
      c.fillStyle = colour.highlight;
      c.fillRect(134, y - 30, 26, 26);
      c.fillStyle = ink;
      c.fillText(text, 188, y);
      y += 74;
    }
    if (content.year) {
      c.font = "900 84px DocSerif, serif";
      const width = c.measureText(content.year).width;
      c.fillStyle = colour.highlight;
      c.fillRect(w - 130 - width - 24, 70, width + 48, 104);
      c.fillStyle = ink;
      c.fillText(content.year, w - 130 - width, 150);
    }
    return page;
  }

  /** The back of a sheet: blank paper, the print faintly showing through. */
  function backPage(front) {
    const back = document.createElement("canvas");
    back.width = front.width; back.height = front.height;
    const c = back.getContext("2d");
    c.fillStyle = "#efe9da";
    c.fillRect(0, 0, back.width, back.height);
    c.globalAlpha = 0.07;
    c.drawImage(front, 0, 0);
    return back;
  }

  /**
   * The creases of a sheet `w` by `h` as two textures: a normal map for the facets and a crease
   * map that darkens the valleys. `field` is a crease field from T.creases; `folds` adds the sharp
   * straight creases a folded letter keeps, as rows across the sheet (`at` in pixels, `depth` < 0
   * for a valley).
   */
  function creaseMaps(field, w, h, folds = []) {
    const height = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      let fold = 0;
      for (const { at, depth, reach = 26 } of folds) fold += depth * Math.max(0, 1 - Math.abs(y - at) / reach) ** 2;
      for (let x = 0; x < w; x++) height[y * w + x] = field(x, y) + fold;
    }
    const normals = new ImageData(w, h), creases = new ImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const l = height[x > 0 ? i - 1 : i], r = height[x < w - 1 ? i + 1 : i];
        const u = height[y > 0 ? i - w : i], b = height[y < h - 1 ? i + w : i];
        const gx = (r - l) / 2, gy = (b - u) / 2;
        const size = Math.hypot(gx, gy, 1);
        const k = i * 4;
        // Picture rows run down the page; the mesh's y runs up it.
        normals.data[k] = Math.round((0.5 - (0.5 * gx) / size) * 255);
        normals.data[k + 1] = Math.round((0.5 + (0.5 * gy) / size) * 255);
        normals.data[k + 2] = Math.round((0.5 + 0.5 / size) * 255);
        normals.data[k + 3] = 255;
        const valley = clamp((l + r + u + b - 4 * height[i]) * 0.8);
        creases.data[k] = creases.data[k + 1] = creases.data[k + 2] = Math.round((1 - 0.65 * valley) * 255);
        creases.data[k + 3] = 255;
      }
    }
    const canvasOf = (data) => {
      const canvas = document.createElement("canvas");
      canvas.width = w; canvas.height = h;
      canvas.getContext("2d").putImageData(data, 0, 0);
      return canvas;
    };
    return { normalMap: texture(canvasOf(normals), false), aoMap: texture(canvasOf(creases), false) };
  }

  /** A paper material for one side of a sheet. */
  const material = (map, maps, side) =>
    new THREE.MeshLambertMaterial({ map, normalMap: maps.normalMap, aoMap: maps.aoMap, side, normalScale: new THREE.Vector2(1, 1) });

  /** Draws the frame, the view `zoom` times closer than the desk's natural size. */
  function draw(zoom = 1) {
    camera.position.z = DISTANCE / zoom;
    renderer.render(scene, camera);
    output.setTransform(1, 0, 0, 1, 0, 0);
    output.clearRect(0, 0, output.canvas.width, output.canvas.height);
    output.drawImage(gl, 0, 0);
  }

  return { THREE, scene, camera, renderer, DESK, texture, printPage, backPage, creaseMaps, material, draw, visual };
};

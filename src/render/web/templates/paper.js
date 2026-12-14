// Paper moving on a desk, in 3D, to reveal the text printed on a page. Three motions:
//   fold: a letter folded in three slides onto the desk and opens out, panel by panel, springing
//         back a little; it keeps its two creases and never lies quite flat.
//   tear: a cover sheet tears in two from the top, the halves open into a V and are pulled apart,
//         showing white fibres along the torn edges and the page underneath.
//   flip: the cover sheet turns over like the page of a book, curling from its lower corner, and
//         shows its blank back as it goes.
// The cover sheet carries its own short text (`cover`), or none. Every position is a function of
// time, so any frame can be drawn on its own.
window.TEMPLATES.paper = (T) => {
  const { visual, on, settle, at, tween, ease, clamp, between, duration } = T;
  const THREE = window.THREE;
  const SW = 1760, SH = 990;
  const desk = window.DESK3D(T);
  const { scene } = desk;
  const motion = visual.motion;

  // The letter arrives first; the motion starts on its sentence, or soon after the start.
  const ARRIVE = motion === "fold" ? 1.1 : 0;
  const begin = Math.max(ARRIVE + 0.2, visual.start ?? (visual.cue === undefined ? 0.9 : at(visual.cue, 0)));
  const LENGTH = { fold: 2.4, tear: 2.6, flip: 2.2 }[motion];
  const doneAt = begin + LENGTH;
  const push = (t) => 1 + 0.045 * ease.inOut(clamp((t - doneAt + 0.4) / Math.max(1, duration - doneAt)));

  /** A second, independent crease field for a second sheet. */
  const seeded = (seed) => () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  /**
   * A panel's angle from folded shut to its resting tilt: it swings open, lands, and lifts a little
   * once more before settling, since paper that has been folded resists lying flat. It never goes
   * past its rest, which would push it through the desk.
   */
  const swing = (p, shut, rest) => {
    const q = clamp(p);
    const open = q < 0.78 ? ease.inOut(q / 0.78) : 1;
    const lift = q < 0.7 ? 0 : 0.1 * Math.sin(Math.PI * clamp((q - 0.7) / 0.3));
    return rest + (shut - rest) * (1 - open) + lift;
  };

  /** A sheet: a mesh over the page, with front and back materials. */
  function sheet(cols, rows, front, back, maps) {
    const geometry = new THREE.PlaneGeometry(SW, SH, cols, rows);
    const materials = [
      desk.material(desk.texture(front, true), maps, THREE.FrontSide),
      desk.material(desk.texture(back, true), maps, THREE.BackSide),
    ];
    materials[0].shadowSide = THREE.DoubleSide;
    const meshes = materials.map((material, i) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.receiveShadow = true;
      mesh.castShadow = i === 0;
      scene.add(mesh);
      return mesh;
    });
    const position = geometry.attributes.position;
    const flat = Float32Array.from(position.array);
    return { geometry, position, flat, materials, meshes };
  }
  const commit = (s) => {
    s.position.needsUpdate = true;
    s.geometry.computeVertexNormals();
    s.geometry.computeBoundingSphere();
  };

  let ready = false;
  let draw = () => {};
  settle(() => {
    const page = desk.printPage(visual, SW, SH);
    if (motion === "fold") draw = folded(page);
    else draw = covered(page, motion);
    ready = true;
  });

  /** The letter: three panels, the bottom folded up over the middle and the top down over both. */
  function folded(page) {
    const third = SH / 3;
    // The creases a letter keeps: a valley and a ridge across the page.
    const maps = desk.creaseMaps(T.creases(SW, SH), SW, SH, [{ at: third, depth: -5 }, { at: 2 * third, depth: 5 }]);
    const letter = sheet(120, 90, page, desk.backPage(page), maps);
    const hinge = [SH / 6, -SH / 6];
    const top = tween(begin, LENGTH * 0.55, (p) => p);
    const bottom = tween(begin + LENGTH * 0.4, LENGTH * 0.6, (p) => p);
    const arrive = tween(0, ARRIVE, ease.out);
    return (t) => {
      // Folded nearly shut; open, it keeps a slight angle at each crease.
      const upper = swing(top(t), Math.PI - 0.03, 0.06);
      const lower = swing(bottom(t), Math.PI - 0.015, 0.05);
      const a = arrive(t);
      const slide = (1 - a) * -820, lift = 140 * Math.sin(Math.PI * a) * (1 - a), spin = -0.22 * (1 - a) - 0.035 * (1 - clamp((t - begin) / LENGTH));
      const [sc, ss] = [Math.cos(spin), Math.sin(spin)];
      const p = letter.position.array, f = letter.flat;
      for (let n = 0; n < p.length; n += 3) {
        let x = f[n], y = f[n + 1], z = 0;
        if (y > hinge[0]) {
          const d = y - hinge[0];
          y = hinge[0] + d * Math.cos(upper);
          z = d * Math.sin(upper) + 3 * (1 - top(t));
        } else if (y < hinge[1]) {
          const d = y - hinge[1];
          y = hinge[1] + d * Math.cos(lower);
          z = -d * Math.sin(lower);
        }
        // A folded letter's middle panel sits where its centre will be.
        p[n] = x * sc - y * ss;
        p[n + 1] = x * ss + y * sc + slide;
        p[n + 2] = Math.max(0, z) + lift + desk.DESK + 3;
      }
      commit(letter);
      for (const material of letter.materials) {
        material.normalScale.set(0.5, 0.5);
        material.aoMapIntensity = 0.6;
      }
    };
  }

  /** The page lies on the desk under a cover sheet that tears or turns. */
  function covered(page, kind) {
    const under = sheet(2, 2, page, desk.backPage(page), desk.creaseMaps(T.creases(SW, SH), SW, SH));
    for (let n = 0; n < under.position.array.length; n += 3) under.position.array[n + 2] = desk.DESK + 2;
    commit(under);
    for (const material of under.materials) material.normalScale.set(0.45, 0.45);
    const coverPage = desk.printPage(visual.cover ?? {}, SW, SH, { centred: true });
    const coverMaps = desk.creaseMaps(T.creases(SW, SH, seeded(9157)), SW, SH);
    return kind === "tear" ? tearing(coverPage, coverMaps) : turning(coverPage, coverMaps);
  }

  /** The cover tears from top to bottom along a ragged line, then the halves are pulled apart. */
  function tearing(coverPage, maps) {
    // The tear: a ragged line down the sheet, a little off centre.
    const STEPS = 60;
    const line = [];
    let x = between(-90, 90);
    for (let i = 0; i <= STEPS; i++) {
      x += between(-26, 26) + (0 - x) * 0.04;
      line.push([SW / 2 + x, (i / STEPS) * SH]);
    }
    const edgeAt = (y) => {
      const k = Math.min(STEPS - 1e-6, (y / SH) * STEPS), i = Math.floor(k), f = k - i;
      return line[i][0] + (line[i + 1][0] - line[i][0]) * f;
    };
    /** One half, cut out along the tear, with white fibres showing along its torn edge. */
    const half = (left) => {
      const canvas = document.createElement("canvas");
      canvas.width = SW; canvas.height = SH;
      const c = canvas.getContext("2d");
      c.beginPath();
      c.moveTo(left ? 0 : SW, 0);
      for (const [lx, ly] of line) c.lineTo(lx, ly);
      c.lineTo(left ? 0 : SW, SH);
      c.closePath();
      c.save();
      c.clip();
      c.drawImage(coverPage, 0, 0);
      // Torn paper shows its white core in an uneven band along the tear.
      c.strokeStyle = "#fbfaf5";
      for (let pass = 0; pass < 3; pass++) {
        c.lineWidth = [14, 9, 5][pass];
        c.globalAlpha = [0.55, 0.8, 1][pass];
        c.beginPath();
        line.forEach(([lx, ly], i) => {
          const jitter = between(-3, 3);
          if (i) c.lineTo(lx + jitter, ly); else c.moveTo(lx + jitter, ly);
        });
        c.stroke();
      }
      c.globalAlpha = 1;
      c.strokeStyle = "rgba(255, 255, 255, 0.9)";
      c.lineWidth = 1.2;
      for (let i = 0; i < 140; i++) {
        const y = between(0, SH), ex = edgeAt(y);
        c.beginPath();
        c.moveTo(ex, y);
        c.lineTo(ex + between(-12, 12), y + between(-10, 10));
        c.stroke();
      }
      c.restore();
      const back = desk.backPage(coverPage);
      const b = back.getContext("2d");
      b.globalCompositeOperation = "destination-in";
      b.drawImage(canvas, 0, 0);
      const part = sheet(80, 45, canvas, back, maps);
      for (const material of part.materials) {
        material.alphaTest = 0.5;
        material.transparent = false;
      }
      return part;
    };
    const halves = [half(true), half(false)];
    const rip = tween(begin, LENGTH * 0.55, ease.inOut);
    const apart = tween(begin + LENGTH * 0.5, LENGTH * 0.5, (p) => p * p * (3 - 2 * p));
    // The halves turn about the foot of the tear, so it opens into a V as it runs down.
    const pivot = [line[STEPS][0] - SW / 2, -SH / 2];
    return (t) => {
      const r = rip(t), a = apart(t);
      halves.forEach((part, i) => {
        const side = i ? 1 : -1;
        const angle = side * -(0.1 * r + 0.35 * a);
        const [c, s] = [Math.cos(angle), Math.sin(angle)];
        const p = part.position.array, f = part.flat;
        for (let n = 0; n < p.length; n += 3) {
          const dx = f[n] - pivot[0], dy = f[n + 1] - pivot[1];
          const fromTear = Math.abs(f[n] + SW / 2 - edgeAt(SH / 2 - f[n + 1]));
          // The torn edge lifts off the desk, and lifts further as the halves are pulled away.
          const curl = Math.exp(-fromTear / 140) * (40 * r + 160 * a);
          p[n] = pivot[0] + dx * c - dy * s + side * 1300 * a * a;
          p[n + 1] = pivot[1] + dx * s + dy * c - 120 * a;
          p[n + 2] = desk.DESK + 4 + curl + 90 * a;
        }
        commit(part);
        for (const material of part.materials) material.normalScale.set(0.6 + 0.6 * a, 0.6 + 0.6 * a);
      });
    };
  }

  /** The cover turns over to the left like a page, curling round a roll that crosses it. */
  function turning(coverPage, maps) {
    const cover = sheet(150, 85, coverPage, desk.backPage(coverPage), maps);
    // The roll leans, so the lower right corner lifts first.
    const lean = 0.32, u = [Math.cos(lean), Math.sin(lean)];
    const corners = [[-SW / 2, -SH / 2], [SW / 2, -SH / 2], [-SW / 2, SH / 2], [SW / 2, SH / 2]].map(([x, y]) => x * u[0] + y * u[1]);
    const far = Math.max(...corners), near = Math.min(...corners);
    const radius = 95;
    const turn = tween(begin, LENGTH, (p) => (p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2));
    return (t) => {
      // The roll runs from just past the lifting corner to far beyond the other side.
      const roll = far + 4 - (far - near + Math.PI * radius + 1500) * turn(t);
      const p = cover.position.array, f = cover.flat;
      for (let n = 0; n < p.length; n += 3) {
        const a = f[n] * u[0] + f[n + 1] * u[1];
        let along = a, z = 0;
        if (a > roll) {
          const d = a - roll;
          if (d < Math.PI * radius) {
            along = roll + radius * Math.sin(d / radius);
            z = radius * (1 - Math.cos(d / radius));
          } else {
            along = roll - (d - Math.PI * radius);
            z = 2 * radius;
          }
        }
        p[n] = f[n] + (along - a) * u[0];
        p[n + 1] = f[n + 1] + (along - a) * u[1];
        p[n + 2] = desk.DESK + 5 + z;
      }
      commit(cover);
      for (const material of cover.materials) material.normalScale.set(0.6, 0.6);
    };
  }

  on((t) => {
    if (ready) draw(t);
    desk.draw(push(t));
  });
};

// A crumpled ball of paper is tossed onto a desk, rolls and bounces to a stop, and opens out into
// a sheet with the text on it. Drawn in 3D with three.js, lit from the top left, casting real
// shadows on the desk. The sheet is a fine mesh whose shape is worked out for every frame: a ball
// that peels open from the middle, the corners unfurling last, while the creases of a real crumple
// (the same crease field as every paper in the collage) shrink to the faint folds a smoothed-out
// sheet keeps. The text is printed on the front; the back is blank paper with the print showing
// faintly through. Every position is a function of time, so any frame can be drawn on its own.
window.TEMPLATES.unfold = (T) => {
  const { visual, on, settle, at, tween, ease, clamp, between, duration } = T;
  const THREE = window.THREE;
  const SW = 1760, SH = 990;

  // The ball is tossed in from the left and bounces. It starts to open as its last bounce dies
  // away, or on its sentence if that comes later, rocking a little while it waits. It loosens
  // quickly and then relaxes slowly flat, so nothing stalls and nothing snaps.
  const TOSS = 1.5;
  const OPEN = 3.4;
  const begin = Math.max(TOSS - 0.25, visual.start ?? (visual.cue === undefined ? 0 : at(visual.cue, 0)));
  // Eased at both ends, so the half-open sheet, the best of it, is on screen longest.
  const open = tween(begin, OPEN, (p) => (p < 0.4 ? 0.5 * Math.pow(p / 0.4, 2) * 0.8 : 0.4 + 0.6 * (1 - Math.pow(1 - (p - 0.4) / 0.6, 2.2))));
  const toss = tween(0, TOSS, ease.out);
  const settleDown = tween(begin + OPEN, 2.2, ease.out);
  // Once flat, the view moves in a little for the rest of the scene, so the page is never a still.
  const flatAt = begin + OPEN * 0.8;
  const push = (t) => 1 + 0.04 * ease.inOut(clamp((t - flatAt) / Math.max(1, duration - flatAt)));

  const desk = window.DESK3D(T);
  const { scene, DESK } = desk;

  // The sheet: a mesh over the page. PlaneGeometry lists vertices row by row from the top.
  const COLS = 200, ROWS = 112, N = (COLS + 1) * (ROWS + 1);
  const geometry = new THREE.PlaneGeometry(SW, SH, COLS, ROWS);
  const position = geometry.attributes.position;
  const flatX = new Float32Array(N), flatY = new Float32Array(N), radius = new Float32Array(N), heading = new Float32Array(N), relief = new Float32Array(N);
  const field = T.creases(SW, SH);
  for (let n = 0; n < N; n++) {
    const x = position.getX(n), y = position.getY(n);
    flatX[n] = x; flatY[n] = y;
    radius[n] = Math.hypot(x, y);
    heading[n] = Math.atan2(y, x);
    // Only the creases a mesh this fine can show; the rest come from the normal map.
    relief[n] = field(x + SW / 2, SH / 2 - y, false);
  }

  // The shape is worked out along rays from the middle of the sheet. Along each ray the paper
  // curls round, more where it is still crumpled; where the ray has flattened it lies on the desk.
  // Seen from above, a ball of paper is a dome: the camera never sees its underside. Every ray
  // is gathered in to the same length, so the dome is round whatever the page's shape, and it
  // curls round by the same angle at its rim. Gathering, not wrapping, makes the ball, so the
  // creases are crowded together evenly instead of being drawn out into spikes.
  const RAYS = 96, STEPS = 220, LONGEST = Math.hypot(SW / 2, SH / 2), STEP = LONGEST / STEPS;
  const BALL = 215, RIM = Math.PI * 0.6;
  const edge = new Float32Array(RAYS), bend = new Float32Array(RAYS), gather = new Float32Array(RAYS);
  const phases = [between(0, 6), between(0, 6), between(0, 6)];
  for (let d = 0; d < RAYS; d++) {
    const angle = (d / RAYS) * Math.PI * 2 - Math.PI;
    edge[d] = Math.min(SW / 2 / Math.max(1e-6, Math.abs(Math.cos(angle))), SH / 2 / Math.max(1e-6, Math.abs(Math.sin(angle))));
    // A ball of paper is lumpy: it bulges one way and is flattened another.
    const lump = 1 + 0.14 * Math.sin(angle * 2 + phases[0]) + 0.09 * Math.sin(angle * 3 + phases[1]) + 0.05 * Math.sin(angle * 5 + phases[2]);
    bend[d] = 1 / (BALL * lump);
    gather[d] = (RIM * BALL * lump) / edge[d];
  }
  const along = new Float32Array(RAYS * (STEPS + 1)), lift = new Float32Array(RAYS * (STEPS + 1));
  const turn = new Float32Array(RAYS * (STEPS + 1)), tight = new Float32Array(RAYS * (STEPS + 1));
  /** How crumpled the paper still is, at `share` of the way from the middle to the edge. */
  // The middle lets go first and the edges hold on longest, so the sheet opens in stages: a looser
  // ball, then a sheet with its edges still curled up, then flat.
  const crumpledAt = (c, share) => {
    const k = clamp((c - 0.7 * (1 - Math.min(1, share))) / 0.45);
    return k * k * (3 - 2 * k);
  };
  function curl(c) {
    for (let d = 0; d < RAYS; d++) {
      let angle = 0, out = 0, up = 0;
      for (let s = 0; s <= STEPS; s++) {
        const k = d * (STEPS + 1) + s;
        const m = crumpledAt(c, (s * STEP) / edge[d]);
        along[k] = out; lift[k] = up; turn[k] = angle; tight[k] = m;
        // Crumpling takes up paper, so a crumpled stretch covers less ground.
        const length = STEP * (1 - (1 - gather[d]) * m);
        const next = Math.min(angle + bend[d] * Math.pow(m, 1.15) * length, RIM * 1.15);
        const middle = (angle + next) / 2;
        out += Math.cos(middle) * length;
        up -= Math.sin(middle) * length;
        angle = next;
      }
    }
  }

  let ready = false, front, back;
  settle(() => {
    const page = desk.printPage(visual, SW, SH);
    const maps = desk.creaseMaps(field, SW, SH);
    front = desk.material(desk.texture(page, true), maps, THREE.FrontSide);
    front.shadowSide = THREE.DoubleSide;
    back = desk.material(desk.texture(desk.backPage(page), true), maps, THREE.BackSide);
    const sheet = new THREE.Mesh(geometry, front);
    sheet.castShadow = true;
    sheet.receiveShadow = true;
    const underside = new THREE.Mesh(geometry, back);
    underside.receiveShadow = true;
    scene.add(sheet, underside);
    ready = true;
  });

  // A smoothed-out sheet never lies quite flat: its corners and edges stand a little off the desk.
  const REST = 12;
  // How far the creases stand out: tall in the ball, faint once smoothed out.
  const RELIEF_BALL = 0.4, RELIEF_FLAT = 0.04;

  function render(t) {
    if (!ready) return desk.draw(push(t));
    const c = 1 - open(t);
    const settling = 1 - 0.3 * settleDown(t);
    curl(c);

    // The toss: in from the left, bouncing, spinning as it slides and wobbling on each landing.
    const flight = clamp(t / TOSS);
    const travel = -(1 - toss(t)) * 1250;
    const hop = 300 * Math.abs(Math.sin(Math.PI * 2.5 * flight)) * Math.pow(1 - flight, 1.5);
    const rock = t > TOSS * 0.8 ? 0.05 * Math.sin((t - TOSS * 0.8) * 2.4) * clamp((t - TOSS * 0.8) / 0.4) * c * c : 0;
    const wobble = 0.28 * Math.sin(flight * 17) * Math.pow(1 - flight, 1.2) + rock;
    const roll = wobble;
    const spin = -0.5 * c - (1 - toss(t)) * 7;
    const [rc, rs] = [Math.cos(roll), Math.sin(roll)];
    const centre = -BALL * 0.5;

    const p = position.array;
    let lowest = Infinity, crumpled = 0;
    for (let n = 0; n < N; n++) {
      const r = radius[n];
      const ray = ((heading[n] + Math.PI) / (Math.PI * 2)) * RAYS;
      const d0 = Math.floor(ray) % RAYS, d1 = (d0 + 1) % RAYS, fd = ray - Math.floor(ray);
      const sr = Math.min(STEPS - 1e-3, r / STEP), s0 = Math.floor(sr), fs = sr - s0;
      const pick = (table) => {
        const a = d0 * (STEPS + 1) + s0, b = d1 * (STEPS + 1) + s0;
        return (table[a] * (1 - fs) + table[a + 1] * fs) * (1 - fd) + (table[b] * (1 - fs) + table[b + 1] * fs) * fd;
      };
      const out = pick(along), up = pick(lift), angle = pick(turn), m = pick(tight);
      crumpled += m;
      // The creases stay sharp until the sheet is nearly flat, wherever it has let go.
      const amount = relief[n] * (RELIEF_FLAT + (RELIEF_BALL - RELIEF_FLAT) * Math.pow(Math.max(m, 0.6 * c), 0.7));
      const share = Math.min(1, r / edge[d0]);
      const rest = REST * share * share * share * (1 - m);
      const [ux, uy] = r > 1e-6 ? [flatX[n] / r, flatY[n] / r] : [0, 0];
      // The sheet turns in the plane of the desk as it opens.
      const twist = spin * m, [tc, ts] = [Math.cos(twist), Math.sin(twist)];
      const radial = out + Math.sin(angle) * amount;
      let x = ux * radial, y = uy * radial;
      [x, y] = [x * tc - y * ts, x * ts + y * tc];
      let z = up + Math.cos(angle) * amount + rest;
      // Rolling: a turn about the ball's middle, round the axis across its path. It has come to
      // rest by the time the ball opens, but for the rocking, which fades as it opens.
      const zc = z - centre;
      [x, z] = [x * rc + zc * rs, -x * rs + zc * rc + centre];
      p[n * 3] = x + travel;
      p[n * 3 + 1] = y;
      p[n * 3 + 2] = z + hop;
      if (z < lowest) lowest = z;
    }
    // Whatever its shape, the sheet rests on the desk.
    const raise = DESK + 2 - lowest;
    for (let n = 0; n < N; n++) p[n * 3 + 2] += raise;
    position.needsUpdate = true;
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    crumpled /= N;
    const scale = (0.55 + 1.6 * Math.sqrt(crumpled)) * (crumpled > 0.002 ? 1 : settling);
    for (const material of [front, back]) {
      material.normalScale.set(scale, scale);
      material.aoMapIntensity = (0.5 + 0.5 * crumpled) * settling;
    }
    desk.draw(push(t));
  }
  on(render);
};

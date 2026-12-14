window.TEMPLATES.section = (T) => {
  const { visual, stage, el, canvas, place, at, enter, header, footnote, on, colour, ease, clamp, duration } = T;
  header(visual);
  const context = canvas();
  const ratio = window.devicePixelRatio;
  const LEFT = 120;
  const RIGHT = 1800;

  // A private seeded generator, so the drawing is the same on every frame and every render.
  let seed = 9071;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

  function layer() {
    const element = document.createElement("canvas");
    element.width = 1920 * ratio;
    element.height = 1080 * ratio;
    const c = element.getContext("2d");
    c.scale(ratio, ratio);
    return { element, c };
  }

  // ---- The canal with locks: a staircase of chambers over a hill and back down. ----
  const SEA = 572; // sea level in the upper drawing
  const STEP = 58; // one lock's lift
  const BOTTOM = 640;
  // Reaches from coast to coast: the open sea, four locks and a summit lake between them.
  const reaches = [
    { from: LEFT, to: 330, kind: "sea", level: 0 },
    { from: 330, to: 520, kind: "lock", entry: 0, exit: 1 },
    { from: 520, to: 710, kind: "lock", entry: 1, exit: 2 },
    { from: 710, to: 1210, kind: "lake", level: 2 },
    { from: 1210, to: 1400, kind: "lock", entry: 2, exit: 1 },
    { from: 1400, to: 1590, kind: "lock", entry: 1, exit: 0 },
    { from: 1590, to: RIGHT, kind: "sea", level: 0 },
  ];
  // The floor under each reach: the ground climbs to the summit lake.
  const floorOf = (reach) => {
    if (reach.kind === "sea") return SEA + 46;
    if (reach.kind === "lake") return SEA - 2 * STEP + 52;
    return SEA - Math.min(reach.entry, reach.exit) * STEP + 40;
  };
  const crest = (reach) => SEA - Math.max(reach.entry ?? reach.level, reach.exit ?? reach.level) * STEP - 18;

  // The ship's journey: a move into each reach, and in a lock a wait while the water changes.
  const phases = [];
  reaches.forEach((reach, i) => {
    if (i === 0) return;
    phases.push({ kind: "move", from: i - 1, to: i, weight: reach.kind === "lake" ? 1.5 : 1 });
    if (reach.kind === "lock") phases.push({ kind: "fill", reach: i, weight: 1 });
    if (reach.kind === "lake") phases.push({ kind: "move", from: i, to: i, weight: 0.9 });
  });
  const totalWeight = phases.reduce((sum, phase) => sum + phase.weight, 0);
  const JOURNEY_START = 1.2;
  const journey = Math.max(5, Math.min(duration - 1.8, 16));
  let mark = 0;
  for (const phase of phases) {
    phase.start = JOURNEY_START + (mark / totalWeight) * journey;
    mark += phase.weight;
    phase.end = JOURNEY_START + (mark / totalWeight) * journey;
  }
  const centre = (i) => {
    const reach = reaches[i];
    if (reach.kind === "sea") return i === 0 ? 205 : 1720;
    if (reach.kind === "lake") return reach.from + 120;
    return (reach.from + reach.to) / 2;
  };

  function journeyAt(t) {
    // Where the ship is, and how far each lock has filled or drained.
    const filled = reaches.map(() => 0);
    let x = centre(0);
    let open = -1;
    let openness = 0;
    let active = -1;
    let done = 0;
    for (const phase of phases) {
      const p = clamp((t - phase.start) / (phase.end - phase.start));
      if (phase.kind === "fill") {
        filled[phase.reach] = ease.inOut(p);
        if (p >= 1) done++;
        else if (p > 0) active = phase.reach;
        continue;
      }
      if (p <= 0) continue;
      const lake = phase.from === phase.to;
      const target = lake ? reaches[phase.to].to - 120 : centre(phase.to);
      const origin = lake ? centre(phase.to) : phase.from === 3 ? reaches[3].to - 120 : centre(phase.from);
      const sail = lake ? ease.inOut(p) : ease.inOut(clamp((p - 0.2) / 0.62));
      x = origin + (target - origin) * sail;
      if (!lake && p < 1) {
        open = phase.to;
        openness = Math.min(ease.out(clamp(p / 0.2)), 1 - ease.inOut(clamp((p - 0.84) / 0.16)));
      }
    }
    return { x, filled, open, openness, active, done };
  }
  const levelOf = (i, filled) => {
    const reach = reaches[i];
    if (reach.kind !== "lock") return reach.level;
    return reach.entry + (reach.exit - reach.entry) * filled[i];
  };

  // ---- The level canal: one surface, cut straight through the same hill. ----
  const LEVEL_SEA = 836;
  const LEVEL_FLOOR = 884;
  const LEVEL_BOTTOM = 916;
  const levelStart = at(visual.cue);

  // ---- Ground, walls and the cut hill: drawn once. ----
  function strata(c, top, bottom, left, right) {
    c.save();
    c.beginPath();
    c.rect(left, top - 120, right - left, bottom - top + 120);
    c.clip();
    for (let y = top + 9; y < bottom + 40; y += 11) {
      c.beginPath();
      for (let x = left; x <= right; x += 24) {
        const wobble = Math.sin(x * 0.011 + y * 0.3) * 2.4 + Math.sin(x * 0.037 + y) * 1.1;
        if (x === left) c.moveTo(x, y + wobble);
        else c.lineTo(x, y + wobble);
      }
      c.strokeStyle = `rgba(110, 92, 62, ${0.1 + 0.08 * rnd()})`;
      c.lineWidth = 1.2;
      c.stroke();
    }
    for (let i = 0; i < (right - left) * (bottom - top + 60) * 0.006; i++) {
      c.fillStyle = rnd() < 0.5 ? "rgba(90, 72, 46, 0.22)" : "rgba(255, 250, 235, 0.35)";
      const r = 0.6 + rnd() * 1.6;
      c.beginPath();
      c.arc(left + rnd() * (right - left), top - 60 + rnd() * (bottom - top + 100), r, 0, Math.PI * 2);
      c.fill();
    }
    c.restore();
  }

  function concrete(c, x, top, width, bottom) {
    c.fillStyle = "#b9b4a8";
    c.fillRect(x, top, width, bottom - top);
    c.fillStyle = "rgba(255,255,255,0.35)";
    c.fillRect(x, top, width, 3);
    c.strokeStyle = "rgba(60, 56, 50, 0.25)";
    c.lineWidth = 1;
    for (let y = top + 14; y < bottom; y += 14) {
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + width, y);
      c.stroke();
    }
    c.strokeStyle = "rgba(30, 30, 30, 0.55)";
    c.lineWidth = 1.5;
    c.strokeRect(x + 0.75, top + 0.75, width - 1.5, bottom - top - 1.5);
  }

  // The hill both canals cross, drawn behind the water.
  function hill(c, sea, peak) {
    c.beginPath();
    c.moveTo(250, sea);
    c.bezierCurveTo(520, sea - 30, 640, peak, 960, peak - 4);
    c.bezierCurveTo(1280, peak, 1400, sea - 30, 1670, sea);
    c.closePath();
    c.fillStyle = "rgba(233, 223, 198, 0.75)";
    c.fill();
    c.save();
    c.clip();
    c.globalAlpha = 0.7;
    strata(c, peak - 4, sea, 250, 1670);
    c.restore();
  }

  const lockGround = layer();
  const lockHill = layer();
  hill(lockHill.c, SEA, SEA - 2 * STEP - 50);
  {
    const c = lockGround.c;
    // The ground's surface follows the floors, with sloping banks between them.
    const profile = [];
    reaches.forEach((reach) => {
      profile.push([reach.from + 6, floorOf(reach)], [reach.to - 6, floorOf(reach)]);
    });
    c.beginPath();
    c.moveTo(LEFT, BOTTOM);
    for (const [x, y] of profile) c.lineTo(x, y);
    c.lineTo(RIGHT, BOTTOM);
    c.closePath();
    c.fillStyle = colour.land;
    c.fill();
    c.save();
    c.clip();
    strata(c, SEA - 2 * STEP + 40, BOTTOM, LEFT, RIGHT);
    c.restore();
    c.beginPath();
    profile.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
    c.strokeStyle = colour.landLine;
    c.lineWidth = 3;
    c.stroke();
    c.fillStyle = colour.landLine;
    c.fillRect(LEFT, BOTTOM, RIGHT - LEFT, 14);
    // Concrete sills at each lock head, with a slot the gate sinks into.
    for (let i = 1; i < reaches.length; i++) {
      const floor = Math.max(floorOf(reaches[i - 1]), floorOf(reaches[i]));
      concrete(c, reaches[i].from - 16, Math.min(floorOf(reaches[i - 1]), floorOf(reaches[i])) - 2, 32, floor + 30);
      c.fillStyle = "#2a2c31";
      c.fillRect(reaches[i].from - 6, floor - 2, 12, 30);
    }
  }

  const levelGround = layer();
  {
    const c = levelGround.c;
    // The hill the canal was cut through, behind the water, as a ghost of what was dug away.
    hill(c, LEVEL_SEA, LEVEL_SEA - 118);
    c.setLineDash([10, 8]);
    c.strokeStyle = colour.landLine;
    c.lineWidth = 2.5;
    c.stroke();
    c.setLineDash([]);
    // The bed: dug flat from sea to sea.
    c.fillStyle = colour.land;
    c.fillRect(LEFT, LEVEL_FLOOR, RIGHT - LEFT, LEVEL_BOTTOM - LEVEL_FLOOR);
    strata(c, LEVEL_FLOOR, LEVEL_BOTTOM, LEFT, RIGHT);
    c.fillStyle = colour.landLine;
    c.fillRect(LEFT, LEVEL_FLOOR - 2, RIGHT - LEFT, 3);
    c.fillRect(LEFT, LEVEL_BOTTOM, RIGHT - LEFT, 14);
  }

  // ---- Moving parts ----
  function water(c, from, to, surface, floor, t, deep) {
    const g = c.createLinearGradient(0, surface, 0, floor);
    g.addColorStop(0, deep ? "#2c6476" : "#8fb7bc");
    g.addColorStop(1, deep ? colour.ocean : "#5f8f98");
    c.beginPath();
    c.moveTo(from, floor);
    for (let x = from; x <= to; x += 8) {
      c.lineTo(x, surface + Math.sin(x * 0.045 + t * 2.6) * 1.6 + Math.sin(x * 0.11 - t * 3.4) * 0.8);
    }
    c.lineTo(to, floor);
    c.closePath();
    c.fillStyle = g;
    c.fill();
    // Glints that drift along the surface.
    c.strokeStyle = "rgba(255, 255, 255, 0.45)";
    c.lineWidth = 2;
    for (let x = from + ((t * 26) % 70); x < to - 18; x += 70) {
      const y = surface + 7 + Math.sin(x * 0.07) * 3;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + 14, y);
      c.stroke();
    }
  }

  function ship(c, x, y, t, scale = 1) {
    c.save();
    c.translate(x, y + Math.sin(t * 2.1) * 1.2);
    c.rotate(Math.sin(t * 1.7) * 0.012);
    c.scale(scale, scale);
    // Containers in stacks, then the bridge at the stern and the hull.
    const boxes = ["#c9463d", "#2f6f8f", "#d89b2b", "#557a46", "#c9463d", "#6b5b95", "#2f6f8f", "#d89b2b"];
    for (let i = 0; i < 8; i++) {
      for (let row = 0; row < 2 + (i % 3 === 1 ? 1 : 0); row++) {
        c.fillStyle = boxes[(i * 3 + row * 5) % boxes.length];
        c.fillRect(-46 + i * 12, -21 - row * 9, 11, 8);
        c.fillStyle = "rgba(0,0,0,0.18)";
        c.fillRect(-46 + i * 12, -21 - row * 9 + 6, 11, 2);
      }
    }
    c.fillStyle = "#f2efe6";
    c.fillRect(-64, -40, 14, 27);
    c.fillStyle = colour.ink;
    c.fillRect(-64, -40, 14, 4);
    c.fillRect(-62, -32, 10, 2.5);
    c.beginPath();
    c.moveTo(-70, -13);
    c.lineTo(62, -13);
    c.lineTo(74, -20);
    c.lineTo(58, 8);
    c.lineTo(-64, 8);
    c.closePath();
    c.fillStyle = colour.ink;
    c.fill();
    c.fillStyle = colour.signal;
    c.fillRect(-64, 2, 124, 5);
    c.restore();
  }

  function wake(c, x, surface, t, strength) {
    if (strength <= 0) return;
    for (let i = 0; i < 26; i++) {
      const d = 70 + i * 13;
      const fade = (1 - i / 26) * strength;
      c.fillStyle = `rgba(255, 255, 255, ${0.55 * fade})`;
      const w = 10 + 6 * Math.sin(i * 1.7 + t * 9);
      c.fillRect(x - d - w / 2, surface - 2 + Math.sin(i + t * 5) * 1.5, w, 3);
    }
    c.fillStyle = `rgba(255, 255, 255, ${0.7 * strength})`;
    c.beginPath();
    c.ellipse(x + 70, surface - 1, 10, 3.5, 0, 0, Math.PI * 2);
    c.fill();
  }

  function arrows(c, reach, surface, floor, direction, t) {
    // Chevrons in the chamber, rising as it fills or sinking as it drains.
    c.strokeStyle = "rgba(255, 255, 255, 0.75)";
    c.lineWidth = 3;
    const height = floor - surface - 12;
    if (height < 20) return;
    for (let k = 0; k < 2; k++) {
      const p = (t * 0.9 + k / 2) % 1;
      const y = direction > 0 ? floor - 8 - p * height : surface + 10 + p * height;
      const x = (reach.from + reach.to) / 2 + (k ? 46 : -46);
      c.globalAlpha = Math.sin(p * Math.PI);
      c.beginPath();
      c.moveTo(x - 9, y + direction * 6);
      c.lineTo(x, y - direction * 2);
      c.lineTo(x + 9, y + direction * 6);
      c.stroke();
    }
    c.globalAlpha = 1;
  }

  // Panel titles, the coasts' names and a counter of the locks passed.
  const titles = [];
  for (const [text, top, start] of [[visual.lockLabel, 312, 0.7], [visual.levelLabel, 666, levelStart]]) {
    const title = place(el(stage, "label panel-title", text), { top });
    title.dataset.text = text;
    enter(title, start, { y: 12 });
    titles.push(start);
  }
  for (const [text, left, align] of [[visual.startLabel, 120, "left"], [visual.endLabel, 1400, "right"]]) {
    const name = place(el(stage, "note", text), { left, top: 944, width: 400, textAlign: align });
    name.dataset.text = text;
    enter(name, at(visual.cue, 0.3));
  }
  if (visual.seaLabel) {
    const label = place(el(stage, "note sea-level", visual.seaLabel), { left: 140, top: SEA - 52 });
    label.dataset.text = visual.seaLabel;
    label.style.fontSize = "24px";
    enter(label, 1.1, { y: 0 });
  }

  const locks = reaches.map((reach, i) => i).filter((i) => reaches[i].kind === "lock");
  function counter(c, state, alpha) {
    c.save();
    c.globalAlpha = alpha;
    const size = 38;
    const gap = 12;
    const x0 = RIGHT - locks.length * (size + gap) + gap;
    const y0 = 300;
    locks.forEach((i, k) => {
      const reach = reaches[i];
      const x = x0 + k * (size + gap);
      const done = k < state.done;
      const active = state.active === i;
      c.fillStyle = done ? colour.signal : active ? colour.highlight : "rgba(23, 24, 28, 0.08)";
      c.strokeStyle = done ? colour.signal : colour.ink;
      c.lineWidth = 2.5;
      c.beginPath();
      c.roundRect(x, y0, size, size, 6);
      c.fill();
      c.stroke();
      const up = reach.exit > reach.entry;
      c.strokeStyle = done ? "#fff" : colour.ink;
      c.lineWidth = 3.5;
      c.beginPath();
      const mid = x + size / 2;
      c.moveTo(mid - 9, y0 + size / 2 + (up ? 5 : -5));
      c.lineTo(mid, y0 + size / 2 + (up ? -5 : 5));
      c.lineTo(mid + 9, y0 + size / 2 + (up ? 5 : -5));
      c.stroke();
    });
    c.restore();
  }

  on((t) => {
    const c = context;
    c.clearRect(0, 0, 1920, 1080);
    const upper = ease.out(clamp((t - titles[0]) / 0.8));
    const lower = ease.out(clamp((t - levelStart) / 0.8));
    const state = journeyAt(t);

    // The upper drawing.
    c.save();
    c.globalAlpha = upper;
    c.translate(0, (1 - upper) * 18);
    c.drawImage(lockHill.element, 0, 0, 1920, 1080);
    reaches.forEach((reach, i) => {
      const surface = SEA - levelOf(i, state.filled) * STEP;
      water(c, reach.from, reach.to, surface, floorOf(reach) + 2, t + i, reach.kind === "sea");
    });
    // Gates: each sinks into the floor to let the ship through.
    const gates = [];
    for (let i = 1; i < reaches.length; i++) {
      const left = reaches[i - 1];
      const right = reaches[i];
      const top = Math.min(crest(left), crest(right)) - 6;
      const floor = Math.max(floorOf(left), floorOf(right));
      const sink = state.open === i ? state.openness * (floor - top + 4) : 0;
      gates.push([right.from, top + sink, floor - top, floor]);
    }
    c.drawImage(lockGround.element, 0, 0, 1920, 1080);
    for (const [x, top, height, floor] of gates) {
      c.save();
      c.beginPath();
      c.rect(x - 20, 0, 40, floor - 1);
      c.clip();
      c.fillStyle = "#3a3d44";
      c.fillRect(x - 5, top, 10, height);
      c.fillStyle = "rgba(255,255,255,0.18)";
      for (let y = top + 12; y < top + height; y += 12) c.fillRect(x - 5, y, 10, 1.5);
      c.fillStyle = colour.highlight;
      c.fillRect(x - 5, top, 10, 4);
      c.restore();
    }
    if (state.active >= 0) {
      const reach = reaches[state.active];
      arrows(c, reach, SEA - levelOf(state.active, state.filled) * STEP, floorOf(reach), Math.sign(reach.exit - reach.entry), t);
    }
    // Sea level, carried across so the climb shows against it.
    c.setLineDash([12, 10]);
    c.strokeStyle = "rgba(23, 24, 28, 0.55)";
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(LEFT, SEA);
    c.lineTo(RIGHT, SEA);
    c.stroke();
    c.setLineDash([]);
    const here = reaches.findIndex((reach) => state.x >= reach.from && state.x < reach.to);
    const shipLevel = levelOf(here < 0 ? reaches.length - 1 : here, state.filled);
    const moving = phases.some((phase) => phase.kind === "move" && t > phase.start && t < phase.end);
    wake(c, state.x, SEA - shipLevel * STEP, t, moving ? 0.6 : 0);
    ship(c, state.x, SEA - shipLevel * STEP, t, 1.15);
    counter(c, state, 1);
    c.restore();

    // The lower drawing.
    c.save();
    c.globalAlpha = lower;
    c.translate(0, (1 - lower) * 18);
    c.drawImage(levelGround.element, 0, 0, 1920, 1080);
    water(c, LEFT, RIGHT, LEVEL_SEA, LEVEL_FLOOR, t, true);
    c.strokeStyle = colour.signal;
    c.lineWidth = 5;
    c.beginPath();
    c.moveTo(LEFT, LEVEL_SEA - 2);
    c.lineTo(RIGHT, LEVEL_SEA - 2);
    c.stroke();
    // The level canal's ship sails straight through, well before the other has climbed and come down.
    const span = Math.max(2.5, journey * 0.6);
    const p = clamp((t - at(visual.cue, 0.4)) / span);
    const x = 205 + 1515 * ease.inOut(p);
    wake(c, x, LEVEL_SEA, t, p > 0 && p < 1 ? 1 : 0);
    ship(c, x, LEVEL_SEA, t + 1, 1.15);
    c.restore();
  });
  footnote(visual.note);
};

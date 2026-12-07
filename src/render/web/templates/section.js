window.TEMPLATES.section = (T) => {
  const { visual, stage, el, drawing, svg, place, at, enter, header, footnote, on, tween, colour, ease, clamp, duration } = T;
  header(visual);
  const art = drawing();
  const FROM = 330;
  const TO = 1590;

  function ship(parent) {
    const group = svg(parent, "g");
    svg(group, "path", { d: "M -62 -22 L 66 -22 L 48 6 L -50 6 Z", fill: colour.ink });
    svg(group, "rect", { x: -40, y: -42, width: 40, height: 20, fill: colour.signal });
    svg(group, "rect", { x: 10, y: -34, width: 22, height: 12, fill: colour.ink });
    return group;
  }

  function panel(label, top, start) {
    const group = svg(art, "g");
    const title = place(el(stage, "label panel-title", label), { top: top - 8 });
    title.dataset.text = label;
    enter(title, start, { y: 12 });
    const p = tween(start, 0.8);
    on((t) => (group.style.opacity = p(t)));
    return group;
  }

  // With locks: water climbs in steps, and the ship waits at each gate while its level changes.
  const levels = [530, 480, 430, 480, 530];
  const width = (TO - FROM) / levels.length;
  const locks = panel(visual.lockLabel, 320, 0.7);
  levels.forEach((level, i) => {
    svg(locks, "rect", { x: FROM + i * width, y: level, width, height: 600 - level, fill: colour.oceanLight });
  });
  svg(locks, "rect", { x: 120, y: 530, width: FROM - 120, height: 70, fill: colour.ocean });
  svg(locks, "rect", { x: TO, y: 530, width: 1800 - TO, height: 70, fill: colour.ocean });
  svg(locks, "rect", { x: 120, y: 600, width: 1680, height: 26, fill: colour.landLine });
  for (let i = 1; i < levels.length; i++) {
    const gate = Math.min(levels[i], levels[i - 1]) - 14;
    svg(locks, "rect", { x: FROM + i * width - 8, y: gate, width: 16, height: 600 - gate, fill: colour.ink });
  }
  const climbing = ship(locks);

  // Level canal: one surface from sea to sea.
  const level = panel(visual.levelLabel, 650, at(visual.cue));
  svg(level, "rect", { x: 120, y: 800, width: 1680, height: 100, fill: colour.ocean });
  svg(level, "rect", { x: FROM, y: 860, width: TO - FROM, height: 40, fill: colour.land });
  svg(level, "rect", { x: 120, y: 900, width: 1680, height: 26, fill: colour.landLine });
  svg(level, "line", { x1: 120, y1: 800, x2: 1800, y2: 800, stroke: colour.signal, "stroke-width": 7 });
  const sailing = ship(level);

  for (const [text, left, align] of [[visual.startLabel, 120, "left"], [visual.endLabel, 1400, "right"]]) {
    const name = place(el(stage, "note", text), { left, top: 944, width: 400, textAlign: align });
    name.dataset.text = text;
    enter(name, at(visual.cue, 0.3));
  }

  on((t) => {
    // Five short moves with waits between them.
    const steps = clamp((t - 1.1) / Math.max(4, duration - 2)) * levels.length;
    const index = Math.min(levels.length - 1, Math.floor(steps));
    const part = steps - index;
    const move = ease.inOut(clamp(part / 0.5));
    const previous = index === 0 ? 530 : levels[index - 1];
    const rise = ease.inOut(clamp((part - 0.05) / 0.35));
    const x = FROM + (index - 0.5 + move) * width;
    climbing.setAttribute("transform", `translate(${Math.max(200, x)} ${previous + (levels[index] - previous) * rise})`);
    const p = clamp((t - at(visual.cue, 0.4)) / Math.max(2.5, duration - at(visual.cue) - 1));
    sailing.setAttribute("transform", `translate(${200 + 1500 * p} 800)`);
  });
  footnote(visual.note);
};

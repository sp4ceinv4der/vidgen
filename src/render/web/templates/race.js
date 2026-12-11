window.TEMPLATES.race = (T) => {
  const { visual, stage, el, place, at, enter, fit, header, footnote, on, ease, colour, clamp } = T;
  stage.classList.add("dark");
  fit(header(visual, { width: 1160 }).querySelector(".h1"), 137, 40);
  const unit = place(el(stage, "label", visual.unit), { left: 1360, top: 112, width: 440, textAlign: "right", color: "var(--mist)" });
  unit.dataset.text = visual.unit;
  enter(unit, 0.6, { y: 0 });

  const steps = visual.steps;
  const names = [...new Set(steps.flatMap((s) => s.values.map((v) => v.name)))];
  const valueAt = (step, name) => step.values.find((v) => v.name === name)?.value ?? 0;
  const rankAt = (step) => {
    const order = [...names].sort((a, b) => valueAt(step, b) - valueAt(step, a) || names.indexOf(a) - names.indexOf(b));
    return Object.fromEntries(order.map((n, i) => [n, i]));
  };
  const ranks = steps.map(rankAt);
  const max = Math.max(...steps.flatMap((s) => s.values.map((v) => v.value)));
  const SHOWN = Math.min(7, names.length), ROW = 92, LEFT = 480, WIDTH = 1180, TOP = 330;
  const palette = [colour.signal, colour.highlight, colour.oceanLight, colour.mist, "#c98b5a", "#9bb08a", "#b48ab8"];
  const year = place(el(stage, ""), { left: 1250, top: 800, fontFamily: "DocSerif, serif", fontWeight: 900, fontSize: "230px", color: "rgba(239,232,218,0.16)", lineHeight: 1 });
  const rows = names.map((name, i) => {
    const row = place(el(stage, ""), { left: 120, top: TOP, width: 1700, height: 70 });
    const label = place(el(row, "label", name), { left: 0, top: 18, width: LEFT - 150, textAlign: "right", color: "var(--paper)", fontSize: "28px" });
    label.dataset.text = name;
    const bar = place(el(row, ""), { left: LEFT - 120, top: 4, height: 62, background: palette[i % palette.length], borderRadius: "4px" });
    const value = place(el(row, ""), { top: 12, font: "900 40px Inter", color: "var(--paper)" });
    return { row, bar, value };
  });
  const times = steps.map((s) => at(s.cue));
  enter(year, 0.4, { y: 0 });
  on((t) => {
    let i = 0;
    while (i < steps.length - 1 && t >= times[i + 1]) i++;
    const j = Math.min(i + 1, steps.length - 1);
    const p = i === j ? 0 : ease.inOut(clamp((t - times[i]) / Math.max(0.6, times[j] - times[i])));
    year.textContent = p > 0.5 ? steps[j].label : steps[i].label;
    const appear = clamp(t / 0.7);
    names.forEach((name, k) => {
      const rank = ranks[i][name] + (ranks[j][name] - ranks[i][name]) * p;
      const v = valueAt(steps[i], name) + (valueAt(steps[j], name) - valueAt(steps[i], name)) * p;
      const r = rows[k];
      const visible = rank < SHOWN - 0.01 + 0.8 && v > 0;
      r.row.style.opacity = visible ? appear * clamp(SHOWN + 0.5 - rank) : 0;
      r.row.style.top = `${TOP + rank * ROW}px`;
      const w = Math.max(6, (v / max) * WIDTH);
      r.bar.style.width = `${w}px`;
      r.value.style.left = `${LEFT - 100 + w}px`;
      r.value.textContent = Math.round(v).toLocaleString("en-US");
    });
  });
  footnote(visual.source);
};

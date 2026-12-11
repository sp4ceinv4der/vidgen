window.TEMPLATES.bars = (T) => {
  const { visual, stage, el, place, at, enter, grow, count, fit, header, footnote, colour } = T;
  T.sheet();
  // The unit sits at 300: a long heading shrinks to end above it instead of running into it.
  fit(header(visual).querySelector(".h1"), 137, 40);
  const unit = place(el(stage, "label", visual.unit), { left: 120, top: 300, color: "var(--ink-soft)" });
  unit.dataset.text = visual.unit;
  enter(unit, 0.6, { y: 0 });
  const BASE = 880;
  const slot = 1440 / visual.bars.length;
  const width = Math.min(300, slot * 0.62);
  const highest = Math.max(...visual.bars.map((b) => b.value));
  place(el(stage, ""), { left: 240, top: BASE, width: 1440, height: 4, background: colour.ink });
  visual.bars.forEach((bar, i) => {
    const left = 240 + i * slot + (slot - width) / 2;
    const height = (bar.value / highest) * 420;
    const start = at(bar.cue, 0.25 * visual.bars.slice(0, i).filter((b) => b.cue === bar.cue).length);
    const column = place(el(stage, ""), {
      left, top: BASE - height, width, height, background: bar.highlight ? colour.signal : colour.muted, transformOrigin: "bottom",
    });
    grow(column, start, "Y", 1.1);
    count(place(el(stage, "bar-value"), { left: left - 60, top: BASE - height - 106, width: width + 120 }), bar.value, start, 1.1);
    const label = place(el(stage, "label bar-label", bar.label), { left: left - 40, top: BASE + 30, width: width + 80 });
    label.dataset.text = bar.label;
    enter(label, start, { y: 0 });
  });
  footnote(visual.source);
};

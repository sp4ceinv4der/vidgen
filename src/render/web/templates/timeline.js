window.TEMPLATES.timeline = (T) => {
  const { visual, stage, colour, ease, time, clamp, el, drawing, svg, place, on, tween, at, enter, header } = T;
  const { from, to, events, period } = visual;
  stage.classList.add("dark");
  header(visual);
  const x = (year) => 120 + ((year - from) / (to - from)) * 1680;
  const AXIS = 900;

  const art = drawing();
  const axis = svg(art, "line", { x1: 120, y1: AXIS, x2: 120, y2: AXIS, stroke: colour.mist, "stroke-width": 4 });
  const grow = tween(0.5, 1.4, ease.inOut);
  on((t) => axis.setAttribute("x2", 120 + 1680 * grow(t)));
  const step = to - from > 60 ? 10 : 5;
  for (let year = Math.ceil(from / step) * step; year <= to; year += step) {
    const tick = svg(art, "line", { x1: x(year), y1: AXIS, x2: x(year), y2: AXIS + 16, stroke: colour.mist, "stroke-width": 3 });
    const label = place(el(stage, "tick-label", String(year)), { left: x(year) - 30, top: AXIS + 34 });
    const p = tween(0.5 + 1.2 * ((year - from) / (to - from)));
    on((t) => (label.style.opacity = tick.style.opacity = p(t)));
  }

  if (period) {
    const left = x(period.from);
    const width = x(period.to) - left;
    const band = svg(art, "rect", { x: left, y: AXIS - 74, width: 0, height: 74, fill: colour.signal, opacity: 0.9 });
    const p = tween(at(period.cue), 1.8, ease.inOut);
    on((t) => band.setAttribute("width", width * p(t)));
    const label = place(el(stage, "label", period.label), { left: left - 100, top: AXIS - 118, width: width + 200, textAlign: "center", color: colour.signal });
    label.dataset.text = period.label;
    enter(label, at(period.cue, 1.2), { y: 0 });
  }

  const starts = events.map((e) => at(e.cue));
  const playhead = svg(art, "circle", { cy: AXIS, r: 0, fill: colour.highlight, stroke: colour.night, "stroke-width": 6 });
  events.forEach((event, i) => {
    const dot = svg(art, "circle", { cx: x(event.year), cy: AXIS, r: 0, fill: colour.paper });
    const p = tween(starts[i], time.quick);
    on((t) => dot.setAttribute("r", 13 * p(t)));
  });

  const year = el(stage, "big-year");
  year.dataset.text = String(events[0].year);
  const texts = events.map((event) => {
    const box = el(stage, "event-text");
    el(box, "label", event.title).dataset.text = event.title;
    el(box, "h2", event.label).dataset.text = event.label;
    return box;
  });

  on((t) => {
    const index = starts.filter((s) => t >= s).length - 1;
    if (index < 0) {
      year.style.opacity = 0;
      for (const box of texts) box.style.opacity = 0;
      playhead.setAttribute("r", 0);
      return;
    }
    // The big year rolls from the previous event's year to this one.
    const roll = ease.inOut(clamp((t - starts[index]) / 0.9));
    const previous = index > 0 ? events[index - 1].year : events[0].year - 8;
    year.textContent = Math.round(previous + (events[index].year - previous) * roll);
    year.style.opacity = clamp((t - starts[0]) * 3);
    playhead.setAttribute("r", 22);
    playhead.setAttribute("cx", x(previous < from ? events[0].year : previous) + (x(events[index].year) - x(previous < from ? events[0].year : previous)) * roll);
    texts.forEach((box, i) => {
      const p = i === index ? ease.out(clamp((t - starts[i] - 0.25) / 0.6)) : 0;
      box.style.opacity = p;
      box.style.transform = `translateY(${(1 - p) * 30}px)`;
    });
  });
};

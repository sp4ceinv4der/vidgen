window.TEMPLATES.statement = (T) => {
  const { visual, stage, el, place, at, enter, words, fit } = T;
  stage.classList.add("dark");
  const head = place(el(stage, "header"), { width: 960 });
  enter(el(head, "kicker", visual.kicker), 0.2, { y: 14 }).dataset.text = visual.kicker;
  fit(words(head, "h1", visual.headline, { start: 0.35 }), 330, 48);
  const figure = el(stage, "figure");
  el(figure, "number", visual.figure.value).dataset.text = visual.figure.value;
  el(figure, "h2", visual.figure.label).dataset.text = visual.figure.label;
  enter(figure, at(visual.figure.cue), { y: 60 });
  visual.details.forEach((detail, i) => {
    const line = place(el(stage, "detail body", detail.text), { top: 680 + i * 120 });
    line.dataset.text = detail.text;
    enter(line, at(detail.cue), { x: -40, y: 0 });
  });
};

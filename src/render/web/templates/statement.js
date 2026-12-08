window.TEMPLATES.statement = (T) => {
  const { visual, stage, el, drawing, place, at, words, fit, settle, count, colour } = T;
  const { backdrop, torn, chip, tape, drop, push, circle } = T;
  backdrop();
  const layer = push(el(stage, "fill"), 0.03);

  const column = el(layer, "column");
  drop(chip(column, visual.kicker), 0.15, { x: -70, y: 0 });
  const headline = torn(column, "headline");
  fit(words(headline, "h1 big", visual.headline, { start: 0.45 }), 300, 48);
  drop(headline, 0.3, { x: -140, y: 0, tilt: -0.9 });
  visual.details.forEach((detail, i) => {
    const strip = torn(column, "detail");
    el(strip, "body", detail.text).dataset.text = detail.text;
    drop(strip, at(detail.cue, i * 0.25), { x: -120, y: 0, tilt: i % 2 ? 0.8 : -0.8 });
  });

  const { value, label, cue } = visual.figure;
  const start = at(cue);
  const scrap = place(torn(layer, "figure", colour.highlight), { left: 1160, top: 250, width: 640 });
  const holder = el(scrap, "holder");
  const number = el(holder, "number", value);
  number.dataset.text = value;
  // A short phrase such as "Not final" stays on one line and shrinks; a long one may wrap.
  if (value.length > 14) number.style.whiteSpace = "normal";
  // Only a plain amount counts up: a year or a range would be wrong half way.
  if (/^(?:\d{1,3}(?:\.\d+)?|\d{1,3}(?:,\d{3})+)$/.test(value)) count(number, Number(value.replaceAll(",", "")), start + 0.2);
  fit(number, 300, 56);
  el(scrap, "h2", label).dataset.text = label;
  tape(scrap, { left: 245, top: -24 }, -3);
  drop(scrap, start, { y: 90, tilt: 1.8 });
  settle(() => {
    const art = drawing(scrap);
    const box = {
      x: holder.offsetLeft + number.offsetLeft - 22,
      y: holder.offsetTop + number.offsetTop - 4,
      w: number.offsetWidth + 44,
      h: number.offsetHeight + 8,
    };
    circle(art, box, start + 1, { width: 8 });
  });
};

// The end of a documentary: its title laid down once more, so the video finishes rather than stops.
window.TEMPLATES.outro = (T) => {
  const { visual, stage, el, drawing, words, fit, settle, colour } = T;
  const { backdrop, cutting, torn, chip, tape, drop, push, underline } = T;
  backdrop(visual.press, "desk");
  const layer = push(el(stage, "fill"), 0.05);
  const { picture } = visual;
  const block = el(layer, picture ? "kinetic collage beside" : "kinetic collage ending");
  if (visual.kicker) drop(chip(block, visual.kicker), 0.3, { y: -30 });
  const strip = torn(block, "line", colour.highlight);
  const title = words(strip, "display", visual.title, { start: 0.8 });
  title.style.fontSize = picture ? "100px" : "124px";
  fit(title, 460, 56);
  tape(strip, { left: -52, top: -10 }, -36);
  tape(strip, { right: -52, top: -10 }, 34);
  drop(strip, 0.6, { y: 80, tilt: -1 });
  let note;
  if (visual.note) {
    note = torn(block, "detail");
    el(note, "body", visual.note).dataset.text = visual.note;
    drop(note, 2, { y: 40, tilt: 0.8 });
  }
  if (picture) cutting(layer, picture, { right: 1810, top: 250, width: 640 }, 1.2, 2.2);
  settle(() => {
    const art = drawing(layer);
    const y = block.offsetTop + strip.offsetTop + strip.offsetHeight + 26;
    underline(art, { x: block.offsetLeft + strip.offsetLeft + 40, y, w: strip.offsetWidth - 80 }, 1.6);
  });
};

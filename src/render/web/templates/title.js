window.TEMPLATES.title = (T) => {
  const { visual, duration, stage, el, enter, words, picture, place, at, fit, fits, framed, backdrop } = T;
  // A library picture of another shape sits framed beside the title.
  const beside = visual.image && visual.image.file.startsWith("media/") && !fits(visual.image.file);
  // Over a full photograph the page is dark; otherwise it is a sheet of paper.
  if (visual.image && !beside) stage.classList.add("dark");
  else backdrop(visual.press, "paper");
  if (beside) {
    framed(stage, visual.image, { maxWidth: 740, maxHeight: 820 });
    enter(el(stage, "credit", visual.image.credit), 1.2, { y: 0 }).classList.add("beside");
  } else if (visual.image) {
    // The one continuous move in the system: a very slow push into a still photograph.
    const frame = picture(stage, visual.image, { left: 0, top: 0, width: 1920, height: 1080 }, [
      { x: 0.5, y: 0.5, zoom: 1.04 },
      { x: 0.5, y: 0.52, zoom: 1.13, cue: undefined, seconds: duration },
    ]);
    frame.classList.add("sepia");
    const scrim = el(stage, "scrim");
    scrim.style.background =
      "linear-gradient(20deg, rgba(15,21,30,0.97) 12%, rgba(15,21,30,0.78) 45%, rgba(15,21,30,0.3) 100%)";
    const credit = el(stage, "credit over", visual.image.credit);
    enter(credit, 1.2, { y: 0 });
  }
  const cover = el(stage, "cover");
  if (visual.footnotes) cover.style.bottom = "230px";
  if (visual.kicker) enter(el(cover, "kicker", visual.kicker), 0.4, { y: 14 }).dataset.text = visual.kicker;
  const heading = words(cover, "display", visual.title, { start: 0.6, stagger: 0.12, highlight: visual.highlight });
  if (visual.title.length > 22) place(heading, { fontSize: 112 });
  if (beside) {
    place(cover, { width: 840 });
    fit(heading, 520, 56);
  }
  if (visual.subtitle) {
    const subtitle = el(cover, "body", visual.subtitle);
    subtitle.dataset.text = visual.subtitle;
    enter(subtitle, visual.cue === undefined ? 1.6 : at(visual.cue));
  }
  if (visual.footnotes) {
    const box = el(stage, "footnotes");
    for (const line of visual.footnotes) el(box, "", line).style.position = "relative";
    box.dataset.text = visual.footnotes.join(" ");
    enter(box, Math.max(1.5, duration - 6), { y: 0 });
  }
};

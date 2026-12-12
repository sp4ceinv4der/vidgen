window.TEMPLATES.photo = (T) => {
  const { visual, duration, stage, el, enter, words, picture, place, on, tween, at, time, ease, fit, fits, framed, paper, ornaments } = T;
  visual.slides.forEach((slide, i) => {
    const start = i === 0 ? 0 : at(slide.cue, -0.2);
    const end = i + 1 < visual.slides.length ? at(visual.slides[i + 1].cue, -0.2) : duration;
    const layer = el(stage, "slide");
    const appear = tween(start, time.enter, ease.inOut);
    on((t) => {
      layer.style.opacity = i === 0 ? 1 : appear(t);
      layer.style.visibility = t >= start && t < end + time.enter ? "visible" : "hidden";
    });
    // Start framing, then a slow move across the time this picture is on screen.
    const camera = slide.camera || [
      { x: 0.5, y: 0.5, zoom: 1.02 },
      { x: 0.5, y: 0.48, zoom: 1.1, seconds: Math.max(2, end - start) },
    ];
    const textStart = start + 0.25;
    const text = el(layer, "");

    // An authored camera move says what to show; without one nothing may be cut off.
    const full = slide.layout === "full" && (slide.camera !== undefined || fits(slide.image.file));
    if (full) {
      // Toned as a print only when it is from the past; a photograph of today keeps its colour.
      const frame = picture(layer, slide.image, { left: 0, top: 0, width: 1920, height: 1080 }, camera);
      if (slide.year) frame.classList.add("sepia");
      el(layer, "scrim").style.background =
        "linear-gradient(35deg, rgba(15,21,30,0.95) 8%, rgba(15,21,30,0.6) 36%, rgba(15,21,30,0) 66%)";
      layer.appendChild(text);
      place(text, { left: 120, bottom: 100, width: 900, color: "var(--paper)" });
    } else {
      paper(layer);
      ornaments(layer);
      layer.appendChild(text);
      const mount = framed(layer, slide.image, { maxWidth: 940, maxHeight: 860 });
      const tilt = i % 2 ? 1.1 : -1.1;
      const land = tween(start, 1);
      on((t) => (mount.style.transform = `translateY(${(1 - land(t)) * 70}px) rotate(${tilt * land(t)}deg)`));
      place(text, { left: 120, top: 280, width: 640 });
    }

    const dark = full;
    if (slide.kicker) {
      const kicker = el(text, "kicker", slide.kicker);
      kicker.dataset.text = slide.kicker;
      Object.assign(kicker.style, { position: "relative", marginBottom: "24px", color: dark ? "var(--highlight)" : "var(--signal)" });
      enter(kicker, textStart, { y: 14 });
    }
    if (slide.year) {
      const year = words(text, "year", slide.year, { start: textStart });
      year.style.position = "relative";
      // Beside a framed picture a long date must not reach it.
      if (!full) fit(year, 260, 120);
    }
    const caption = el(text, "caption", slide.caption);
    caption.dataset.text = slide.caption;
    Object.assign(caption.style, { position: "relative", marginTop: "26px" });
    enter(caption, textStart + 0.45);
  });
};

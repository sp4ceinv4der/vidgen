window.TEMPLATES.kinetic = (T) => {
  const { visual, stage, el, drawing, svg, place, at, enter, words, fit, settle, on, tween, colour, ease } = T;
  const { backdrop, cutting, torn, chip, tape, drop, push, underline, arrow, pins, random, between } = T;
  const narrows = visual.motif === "narrows";

  if (narrows) {
    stage.classList.add("dark");
    const block = el(stage, "kinetic");
    block.style.height = "700px";
    if (visual.kicker) enter(el(block, "kicker", visual.kicker), 0.3, { y: 14 }).dataset.text = visual.kicker;
    for (const line of visual.lines) {
      const text = words(block, "display", line.text, { start: at(line.cue, 0.15), highlight: line.highlight });
      place(text, { fontSize: line.text.length > 40 ? 118 : 150 });
      fit(text, Math.floor(480 / visual.lines.length), 48);
    }
    drawNarrows();
    return;
  }

  // Each line is a torn strip laid on the page. With several, the last is the point of the scene.
  backdrop();
  const layer = push(el(stage, "fill"), 0.035);
  const { picture } = visual;
  const block = el(layer, picture ? "kinetic collage beside" : "kinetic collage");
  if (visual.kicker) drop(chip(block, visual.kicker), 0.15, { x: -70, y: 0 });
  const many = visual.lines.length > 1;
  const starts = visual.lines.map((line, i) => at(line.cue, line.cue === undefined ? 0.1 + i * 0.9 : 0.1));
  const strips = visual.lines.map((line, i) => {
    const point = many && i === visual.lines.length - 1;
    const strip = torn(block, "line", point ? colour.highlight : undefined);
    strip.style.marginLeft = `${(picture ? [0, 60, 20] : [0, 150, 60])[i] + Math.round(between(0, 40))}px`;
    const text = words(strip, "display", line.text, {
      start: starts[i] + 0.15,
      highlight: point ? undefined : line.highlight,
    });
    place(text, { fontSize: picture ? (line.text.length > 30 ? 78 : 100) : line.text.length > 40 ? 100 : 128 });
    fit(text, Math.floor(600 / visual.lines.length), 44);
    drop(strip, starts[i], { x: i % 2 ? 110 : -110, y: 20, tilt: [-1.1, 0.9, -0.7][i] });
    return strip;
  });

  if (picture) cutting(layer, picture, { right: 1810, top: 250, width: 640 }, 0.45, random() < 0.5 ? 2.4 : -2.2);
  const pinned = many && !picture && random() < 0.5;
  if (!pinned) {
    tape(strips[0], { left: -52, top: -10 }, -36);
    tape(strips[0], { right: -52, top: -10 }, 34);
  }
  // Placed once the type has its final size.
  settle(() => {
    const art = drawing(layer);
    const last = strips.at(-1);
    const left = (strip) => block.offsetLeft + strip.offsetLeft;
    const top = (strip) => block.offsetTop + strip.offsetTop;
    const after = starts.at(-1) + 0.7;
    if (pinned) {
      const under = drawing(layer);
      layer.insertBefore(under, block);
      pins(art, under, strips.map((strip) => [left(strip) + 6, top(strip) + 4]), starts[1]);
    } else if (many) {
      const right = left(last) + last.offsetWidth;
      const room = Math.min(1840, right + 250);
      if (!picture && room - right > 120) arrow(art, [room, top(last) - 40], [right + 24, top(last) + last.offsetHeight / 2], after, { bend: 0.35 });
      else underline(art, { x: left(last) + 30, y: top(last) + last.offsetHeight + 24, w: last.offsetWidth - 60 }, after);
    } else {
      underline(art, { x: left(last) + 30, y: top(last) + last.offsetHeight + 28, w: last.offsetWidth - 60 }, after);
    }
  });

  /** Two banks close on a narrow channel; ships stack up behind one that has turned across it. */
  function drawNarrows() {
    const art = drawing();
    svg(art, "rect", { x: 0, y: 700, width: 1920, height: 380, fill: colour.ocean });
    const top = svg(art, "path", { fill: colour.paperDeep });
    const bottom = svg(art, "path", { fill: colour.paperDeep });
    const close = tween(0.5, 2.4, ease.inOut);
    on((t) => {
      const gap = 330 - 210 * close(t);
      top.setAttribute("d", `M 0 720 L 600 720 C 820 720 860 ${885 - gap / 2} 1000 ${885 - gap / 2} L 1200 ${885 - gap / 2} C 1340 ${885 - gap / 2} 1380 720 1600 720 L 1920 720 L 1920 700 L 0 700 Z`);
      bottom.setAttribute("d", `M 0 1080 L 0 1050 L 600 1050 C 820 1050 860 ${885 + gap / 2} 1000 ${885 + gap / 2} L 1200 ${885 + gap / 2} C 1340 ${885 + gap / 2} 1380 1050 1600 1050 L 1920 1050 L 1920 1080 Z`);
    });
    const hull = "M -60 -20 L 38 -20 L 66 0 L 38 20 L -60 20 Z";
    [0, 1, 2, 3].forEach((i) => {
      const ship = svg(art, "path", { d: hull, fill: colour.paper });
      const p = tween(1 + i * 0.35, 1.6, ease.out);
      on((t) => ship.setAttribute("transform", `translate(${-80 + (860 - i * 150 + 80) * p(t)} 885)`));
    });
    const blocker = svg(art, "path", { d: "M -108 -27 L 74 -27 L 110 0 L 74 27 L -108 27 Z", fill: colour.signal });
    const arrive = tween(0.6, 1.4, ease.out);
    const turn = tween(2.2, 0.9, ease.inOut);
    on((t) => blocker.setAttribute("transform", `translate(${2020 - 920 * arrive(t)} 885) rotate(${180 - 62 * turn(t)})`));
  }
};

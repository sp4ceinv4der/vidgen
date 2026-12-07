window.TEMPLATES.kinetic = (T) => {
  const { visual, stage, el, drawing, svg, place, at, enter, words, fit, on, tween, colour, ease } = T;
  stage.classList.add("dark");
  const narrows = visual.motif === "narrows";
  const block = el(stage, "kinetic");
  if (narrows) block.style.height = "700px";
  if (visual.kicker) enter(el(block, "kicker", visual.kicker), 0.3, { y: 14 }).dataset.text = visual.kicker;
  for (const line of visual.lines) {
    const start = at(line.cue, 0.15);
    const text = words(block, "display", line.text, { start, stagger: 0.16, highlight: line.highlight });
    place(text, { fontSize: line.text.length > 40 ? 118 : 150 });
    fit(text, 420, 64);
  }
  if (!narrows) return;

  // Two banks close on a narrow channel; ships stack up behind one that has turned across it.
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
};

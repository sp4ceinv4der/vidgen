// A pictogram is drawn, then turns into another as the headline changes: "the cloud" becomes
// a building. GSAP draws, morphs and sets the type; its timeline is paused and set to each
// frame's time, so any frame can be drawn on its own.
window.TEMPLATES.morph = (T) => {
  const { visual, stage, colour, el, on, at, fit, settle, place } = T;
  gsap.registerPlugin(SplitText, DrawSVGPlugin, MorphSVGPlugin);
  const NS = "http://www.w3.org/2000/svg";
  const make = (parent, tag, attributes) => {
    const node = document.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    parent.appendChild(node);
    return node;
  };

  // The pictogram's 200-unit box, scaled into the middle of the frame.
  const SIZE = 2.8;
  const box = { x: 960 - 100 * SIZE, y: 610 - 100 * SIZE };
  const art = make(stage, "svg", { class: "fill", viewBox: "0 0 1920 1080" });
  const group = make(art, "g", { transform: `translate(${box.x} ${box.y}) scale(${SIZE})` });
  make(group, "line", { x1: -60, y1: 186, x2: 260, y2: 186, stroke: colour.ink, "stroke-width": 2, "stroke-linecap": "round", class: "ground" });
  const shape = make(group, "path", {
    d: ICONS[visual.from.icon], fill: colour.paperDeep, "fill-rule": "evenodd", stroke: colour.ink, "stroke-width": 2.6, "stroke-linejoin": "round",
  });
  const target = make(group, "path", { d: ICONS[visual.to.icon], fill: "none", stroke: "none" });

  // Lights inside the second pictogram, kept to its outline.
  const lights = [];
  if (visual.lights) {
    const clip = make(make(art, "defs", {}), "clipPath", { id: "inside" });
    make(clip, "path", { d: ICONS[visual.to.icon], "clip-rule": "evenodd" });
    const layer = make(group, "g", { "clip-path": "url(#inside)" });
    for (let y = 12; y < 190; y += 13) {
      for (let x = 10; x < 192; x += 15) {
        const seed = (Math.imul(x * 131 + y * 7919, 2654435761) >>> 0) / 4294967296;
        lights.push({ node: make(layer, "rect", { x, y, width: 9, height: 5, rx: 1.2, fill: colour.ink, opacity: 0 }), seed });
      }
    }
  }

  const heading = (text, highlight) => {
    const block = place(el(stage, "", ""), { left: 160, width: 1600, top: 190, textAlign: "center", font: "900 112px/1.05 Inter", letterSpacing: "-0.035em", color: colour.ink });
    block.dataset.text = text;
    const from = highlight ? text.toLowerCase().indexOf(highlight.toLowerCase()) : -1;
    if (from >= 0) {
      block.append(text.slice(0, from));
      const mark = document.createElement("span");
      mark.style.color = colour.signal;
      mark.textContent = text.slice(from, from + highlight.length);
      block.append(mark, text.slice(from + highlight.length));
    } else block.textContent = text;
    return fit(block, 150, 56);
  };
  const kicker = visual.kicker ? place(el(stage, "kicker", visual.kicker), { left: 0, width: 1920, top: 134, textAlign: "center" }) : undefined;
  if (kicker) kicker.dataset.text = visual.kicker;
  const before = heading(visual.from.heading);
  const after = heading(visual.to.heading, visual.to.highlight);
  const caption = visual.caption
    ? fit(place(el(stage, "", visual.caption), { left: 260, width: 1400, top: 1080 - 168, textAlign: "center", font: "italic 600 44px/1.25 DocSerif, serif", color: colour.inkSoft }), 120, 30)
    : undefined;
  if (caption) caption.dataset.text = visual.caption;

  // The turn waits until the first state has been seen.
  const turn = Math.max(2.4, at(visual.to.cue));
  let timeline;
  settle(() => {
    const first = SplitText.create(before, { type: "chars", tag: "span" });
    const second = SplitText.create(after, { type: "words", tag: "span" });
    const out = 0.45 + 0.02 * first.chars.length;
    const tl = gsap.timeline({ paused: true, defaults: { ease: "expo.out" } });
    if (kicker) tl.from(kicker, { opacity: 0, y: 20, duration: 0.6 }, 0.2);
    tl.from(first.chars, { opacity: 0, y: 60, rotateX: -80, stagger: 0.035, duration: 0.8 }, 0.35)
      .from(shape, { drawSVG: "0%", duration: 1.6, ease: "power2.inOut" }, 0.3)
      .from(shape, { fillOpacity: 0, duration: 0.6 }, 1.4)
      .from(group.querySelector(".ground"), { drawSVG: "50% 50%", duration: 1.0, ease: "power2.inOut" }, 0.6)
      .to(first.chars, { opacity: 0, y: -50, stagger: 0.02, duration: 0.45, ease: "power2.in" }, turn)
      .to(shape, { morphSVG: { shape: target, type: "rotational" }, duration: 1.3, ease: "power3.inOut" }, turn + 0.1)
      .set(before, { opacity: 0 }, turn + out)
      .set(after, { opacity: 1 }, turn + out)
      .from(second.words, { opacity: 0, y: 70, stagger: 0.12, duration: 0.8 }, turn + out);
    if (lights.length) {
      // A fixed shuffle, so the lights come on in the same order on every render.
      const order = [...lights].sort((a, b) => a.seed - b.seed).map((l) => l.node);
      tl.to(order, { opacity: 1, stagger: 0.9 / order.length, duration: 0.2 }, turn + 1.2);
    }
    if (caption) tl.from(caption, { opacity: 0, y: 16, duration: 0.8 }, turn + out + 0.9);
    tl.to({}, { duration: 0.01 }, T.duration);
    timeline = tl;
  });
  after.style.opacity = 0;

  on((t) => {
    timeline?.time(t);
    for (const { node, seed } of lights) {
      if (t < turn + 2.2) continue;
      const lit = Math.sin((t * (1.6 + seed) + seed * 9) * Math.PI) > -0.2;
      node.setAttribute("fill", lit && seed > 0.86 ? colour.signal : lit ? colour.ink : colour.inkSoft);
    }
  });
};

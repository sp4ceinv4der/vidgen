// A route through stops drawn as pictograms. The route is drawn, then a glowing dot travels it
// and each stop lights up as the dot arrives, on the cue of the sentence that names it.
window.TEMPLATES.flow = (T) => {
  const { visual, stage, colour, el, on, at, fit, settle, place, clamp, ease } = T;
  gsap.registerPlugin(SplitText, DrawSVGPlugin);
  const NS = "http://www.w3.org/2000/svg";
  const make = (parent, tag, attributes) => {
    const node = document.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    parent.appendChild(node);
    return node;
  };
  const night = visual.look === "night";
  if (night) stage.classList.add("dark");
  const ink = night ? colour.paper : colour.ink;
  const lit = night ? colour.highlight : colour.signal;
  const disc = night ? colour.nightSoft : colour.paperDeep;
  const track = night ? colour.nightSoft : colour.paperDeep;
  const faint = night ? colour.mist : colour.muted;

  // Stops across the frame, alternately high and low so the route swings between them.
  const n = visual.stops.length;
  const margin = n > 4 ? 200 : 280;
  const points = visual.stops.map((_, i) => [margin + ((1920 - 2 * margin) * i) / (n - 1), i % 2 ? 470 : 680]);
  let d = `M${points[0][0]},${points[0][1]}`;
  for (let i = 1; i < n; i++) {
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    const dx = (x1 - x0) * 0.5;
    d += ` C${x0 + dx},${y0} ${x1 - dx},${y1} ${x1},${y1}`;
  }

  const art = make(stage, "svg", { class: "fill", viewBox: "0 0 1920 1080" });
  const defs = make(art, "defs", {});
  const glow = make(defs, "radialGradient", { id: "glow" });
  make(glow, "stop", { offset: 0, "stop-color": lit, "stop-opacity": 0.9 });
  make(glow, "stop", { offset: 1, "stop-color": lit, "stop-opacity": 0 });
  const base = make(art, "path", { d, fill: "none", stroke: track, "stroke-width": 14, "stroke-linecap": "round" });
  const dots = make(art, "path", { d, fill: "none", stroke: faint, "stroke-width": 4, "stroke-dasharray": "2 14", "stroke-linecap": "round" });
  const trail = make(art, "path", { d, fill: "none", stroke: lit, "stroke-width": 6, "stroke-linecap": "round" });
  const R = n > 4 ? 58 : 66;
  const stops = visual.stops.map((stop, i) => {
    const [x, y] = points[i];
    const g = make(art, "g", { transform: `translate(${x} ${y})` });
    const ring = make(g, "circle", { r: R + 12, fill: "none", stroke: lit, "stroke-width": 3, opacity: 0 });
    const face = make(g, "circle", { r: R, fill: disc, stroke: faint, "stroke-width": 3 });
    const scale = (R * 1.25) / 200;
    const icon = make(g, "path", { d: ICONS[stop.icon], "fill-rule": "evenodd", fill: ink, transform: `scale(${scale}) translate(-100 -100)` });
    const label = place(el(stage, "", stop.label), {
      left: x - 150, width: 300, top: y + R + 22, textAlign: "center", font: "700 32px/1.15 Inter", color: ink,
    });
    label.dataset.text = stop.label;
    fit(label, 80, 22);
    return { g, ring, face, icon, label };
  });
  const packet = make(art, "g", { opacity: 0 });
  make(packet, "circle", { r: 44, fill: "url(#glow)" });
  make(packet, "circle", { r: 11, fill: lit });

  const header = place(el(stage, ""), { left: 140, top: 120, width: 1640 });
  const kicker = visual.kicker ? el(header, "kicker", visual.kicker) : undefined;
  if (kicker) Object.assign(kicker.style, { position: "relative", marginBottom: "22px" }), (kicker.dataset.text = visual.kicker);
  const heading = el(header, "", visual.heading);
  Object.assign(heading.style, { position: "relative", font: "900 84px/1.05 Inter", letterSpacing: "-0.03em", color: ink });
  heading.dataset.text = visual.heading;
  fit(heading, 190, 50);
  if (visual.source) T.footnote(visual.source, 2);

  // When the dot reaches each stop: at its cue where given, otherwise evenly between known times.
  const begin = 2.0;
  const times = visual.stops.map((s, i) => (s.cue !== undefined ? Math.max(begin + 0.8 * i, at(s.cue)) : undefined));
  times[0] = Math.min(times[0] ?? begin, begin + 0.4);
  if (times[n - 1] === undefined) times[n - 1] = Math.max(times[0] + 1.4 * (n - 1), Math.min(T.duration - 1.2, times[0] + 4.5));
  for (let i = 1; i < n - 1; i++) {
    if (times[i] !== undefined) continue;
    let j = i + 1;
    while (times[j] === undefined) j++;
    times[i] = times[i - 1] + (times[j] - times[i - 1]) / (j - i + 1);
  }
  for (let i = 1; i < n; i++) times[i] = Math.max(times[i], times[i - 1] + 0.6);
  // Where each stop lies along the route, as a share of its length.
  const total = base.getTotalLength();
  const shares = points.map(([x, y], i) => {
    if (i === 0) return 0;
    if (i === n - 1) return 1;
    let best = 0;
    let distance = Infinity;
    for (let l = 0; l <= total; l += 3) {
      const p = base.getPointAtLength(l);
      const gap = Math.hypot(p.x - x, p.y - y);
      if (gap < distance) (distance = gap), (best = l / total);
    }
    return best;
  });
  /** Share of the route covered at time t: eased between stops, resting at each. */
  const along = (t) => {
    if (t <= times[0]) return 0;
    for (let i = 1; i < n; i++) {
      if (t < times[i]) return shares[i - 1] + (shares[i] - shares[i - 1]) * ease.inOut((t - times[i - 1]) / (times[i] - times[i - 1]));
    }
    return 1;
  };

  let timeline;
  settle(() => {
    const words = SplitText.create(heading, { type: "words", tag: "span" });
    const tl = gsap.timeline({ paused: true, defaults: { ease: "expo.out" } });
    if (kicker) tl.from(kicker, { opacity: 0, x: -30, duration: 0.6 }, 0.2);
    tl.from(words.words, { opacity: 0, y: 50, stagger: 0.08, duration: 0.8 }, 0.3)
      .from(base, { drawSVG: "0%", duration: 1.5, ease: "power2.inOut" }, 0.4)
      .from(dots, { opacity: 0, duration: 0.6 }, 1.2)
      .from(stops.map((s) => s.g), { scale: 0, transformOrigin: "50% 50%", stagger: 0.15, duration: 0.7, ease: "back.out(2)" }, 0.6)
      .from(stops.map((s) => s.label), { opacity: 0, y: 20, stagger: 0.15, duration: 0.6 }, 0.9);
    stops.forEach((s, i) => {
      tl.to(s.face, { attr: { stroke: lit }, duration: 0.3 }, times[i])
        .to(s.icon, { attr: { fill: lit }, duration: 0.3 }, times[i])
        .fromTo(s.ring, { opacity: 1, scale: 0.85, transformOrigin: "50% 50%" }, { opacity: 0, scale: 1.6, duration: 0.9, ease: "power2.out" }, times[i]);
    });
    tl.to({}, { duration: 0.01 }, T.duration);
    timeline = tl;
  });

  on((t) => {
    timeline?.time(t);
    const share = along(t);
    const p = base.getPointAtLength(share * total);
    packet.setAttribute("transform", `translate(${p.x} ${p.y})`);
    const fadeIn = clamp((t - times[0] + 0.3) / 0.3);
    const fadeOut = clamp((times[n - 1] + 0.5 - t) / 0.4);
    packet.setAttribute("opacity", Math.min(fadeIn, fadeOut));
    trail.style.strokeDasharray = `${share * total} ${total}`;
  });
};

// A hand-drawn diagram: parts in a row, sketched with Rough.js and drawn stroke by stroke, joined
// by arrows along which dots flow. Forward arrows arch over the parts, arrows back run under them.
// Every Rough.js shape has a fixed seed, so the same parameters always draw the same lines.
window.TEMPLATES.sketch = (T) => {
  const { visual, stage, colour, el, on, at, fit, settle, place, clamp } = T;
  gsap.registerPlugin(SplitText, DrawSVGPlugin);
  const NS = "http://www.w3.org/2000/svg";
  const art = document.createElementNS(NS, "svg");
  for (const [key, value] of Object.entries({ class: "fill", viewBox: "0 0 1920 1080" })) art.setAttribute(key, value);
  stage.appendChild(art);
  const rc = rough.svg(art);
  const tones = { ink: colour.ink, cold: colour.ocean, hot: colour.signal };
  const sketchy = { roughness: 1.3, bowing: 1.1, strokeWidth: 3.2, stroke: colour.ink };

  const n = visual.parts.length;
  const margin = n > 3 ? 250 : 360;
  const step = (1920 - 2 * margin) / (n - 1);
  const Y = 640;
  const SIZE = n > 4 ? 190 : 220;
  const parts = visual.parts.map((part, i) => {
    const x = margin + step * i;
    const holder = document.createElementNS(NS, "g");
    holder.setAttribute("transform", `translate(${x - SIZE / 2} ${Y - SIZE / 2}) scale(${SIZE / 200})`);
    art.appendChild(holder);
    const scale = SIZE / 200;
    const drawing = rc.path(ICONS[part.icon], {
      ...sketchy, seed: 11 + i, strokeWidth: 3.2 / scale, fill: colour.muted, fillStyle: "hachure", hachureGap: 9, fillWeight: 1.6 / scale,
    });
    holder.appendChild(drawing);
    const label = place(el(stage, "", part.label), {
      left: x - Math.min(step, 340) / 2, width: Math.min(step, 340) - 16, top: Y + SIZE / 2 + 14,
      textAlign: "center", font: "italic 600 40px/1.15 DocSerif, serif", color: colour.ink,
    });
    label.dataset.text = part.label;
    fit(label, 96, 24);
    return { x, drawing, label, start: part.cue !== undefined ? at(part.cue) : 0.5 + 0.35 * i };
  });

  // Arrows: over the top going forward, under the labels going back.
  const lastPart = Math.max(...parts.map((p) => p.start));
  const links = visual.links
    .filter((link) => link.from !== link.to && link.from < n && link.to < n)
    .map((link, i) => {
      const a = parts[link.from];
      const b = parts[link.to];
      const forward = link.to > link.from;
      const span = Math.abs(link.to - link.from);
      const sign = Math.sign(b.x - a.x);
      const top = Y - SIZE / 2 - 14;
      const bottom = Y + SIZE / 2 + 120;
      const [y0, apex] = forward ? [top, Math.max(300, top - 60 - 110 * (span - 1))] : [bottom, Math.min(1000, bottom + 60 + 50 * (span - 1))];
      const x0 = a.x + sign * SIZE * 0.22;
      const x1 = b.x - sign * SIZE * 0.22;
      const lift = (apex - y0) * 4 / 3;
      const d = `M${x0},${y0} C${x0},${y0 + lift} ${x1},${y0 + lift} ${x1},${y0}`;
      const stroke = tones[link.tone];
      const line = rc.path(d, { ...sketchy, seed: 40 + i, stroke, strokeWidth: 5, roughness: 0.8 });
      art.appendChild(line);
      // The arrowhead points along the curve's end, which runs straight down or up.
      const tip = forward ? 1 : -1;
      const head = rc.linearPath([[x1 - 16, y0 - 24 * tip], [x1, y0], [x1 + 16, y0 - 24 * tip]], { ...sketchy, seed: 60 + i, stroke, strokeWidth: 5, roughness: 0.6 });
      art.appendChild(head);
      const guide = document.createElementNS(NS, "path");
      guide.setAttribute("d", d);
      guide.setAttribute("fill", "none");
      art.appendChild(guide);
      const dots = Array.from({ length: 6 }, () => {
        const dot = document.createElementNS(NS, "circle");
        dot.setAttribute("r", 8);
        dot.setAttribute("fill", stroke);
        dot.setAttribute("opacity", 0);
        art.appendChild(dot);
        return dot;
      });
      let label;
      if (link.label) {
        const width = Math.min(440, Math.max(260, step * span - 40));
        label = place(el(stage, "", link.label), {
          left: (x0 + x1) / 2 - width / 2, width, top: forward ? apex - 62 : apex + 12,
          textAlign: "center", font: "italic 600 34px/1.1 DocSerif, serif", color: stroke,
        });
        label.dataset.text = link.label;
        fit(label, 50, 22);
      }
      const start = link.cue !== undefined ? Math.max(at(link.cue), lastPart + 0.6) : lastPart + 0.9 + 0.5 * i;
      return { line, head, guide, dots, label, start, length: guide.getTotalLength() };
    });

  const header = place(el(stage, ""), { left: 160, top: 110, width: 1600, textAlign: "center" });
  const kicker = visual.kicker ? el(header, "kicker", visual.kicker) : undefined;
  if (kicker) Object.assign(kicker.style, { position: "relative", marginBottom: "20px" }), (kicker.dataset.text = visual.kicker);
  const heading = el(header, "", visual.heading);
  Object.assign(heading.style, { position: "relative", font: "900 76px/1.05 Inter", letterSpacing: "-0.03em", color: colour.ink });
  heading.dataset.text = visual.heading;
  fit(heading, 86, 44);

  const strokes = (node) => [...node.querySelectorAll("path")];
  let timeline;
  settle(() => {
    const words = SplitText.create(heading, { type: "words", tag: "span" });
    const tl = gsap.timeline({ paused: true, defaults: { ease: "power2.inOut" } });
    if (kicker) tl.from(kicker, { opacity: 0, y: 16, duration: 0.6, ease: "expo.out" }, 0.1);
    tl.from(words.words, { opacity: 0, y: 40, stagger: 0.08, duration: 0.7, ease: "expo.out" }, 0.2);
    for (const part of parts) {
      tl.from(strokes(part.drawing), { drawSVG: "0%", duration: 0.9, stagger: 0.05 }, part.start)
        .from(part.label, { opacity: 0, y: 14, duration: 0.5, ease: "expo.out" }, part.start + 0.4);
    }
    for (const link of links) {
      tl.from(strokes(link.line), { drawSVG: "0%", duration: 1.0 }, link.start)
        .from(strokes(link.head), { drawSVG: "0%", duration: 0.3 }, link.start + 0.9);
      if (link.label) tl.from(link.label, { opacity: 0, y: 10, duration: 0.5, ease: "expo.out" }, link.start + 0.5);
    }
    tl.to({}, { duration: 0.01 }, T.duration);
    timeline = tl;
  });

  on((t) => {
    timeline?.time(t);
    for (const { guide, dots, start, length } of links) {
      dots.forEach((dot, k) => {
        const age = t - start - 1.1 - k * 0.3;
        const share = (((age * 0.3) % 1) + 1) % 1;
        const p = guide.getPointAtLength(share * length);
        dot.setAttribute("cx", p.x);
        dot.setAttribute("cy", p.y);
        dot.setAttribute("opacity", age < 0 ? 0 : clamp(age * 2) * (0.3 + 0.7 * Math.sin(share * Math.PI)));
      });
    }
  });
};

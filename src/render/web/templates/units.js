// A one-to-one count. Unselected tiles stay outlined so colour is never the only key.
window.TEMPLATES.units = (T) => {
  const { visual: v, stage, canvas, el, place, enter, fit, footnote, at, tween, ease, on, colour: C, duration } = T;
  stage.classList.add("dark");
  const c = canvas();
  const amount = v.selected ?? v.total;
  const start = v.cue === undefined ? 0.6 : at(v.cue);
  const spread = Math.min(4, Math.max(0.6, (duration - start) * 0.45));
  const cols = Math.ceil(Math.sqrt(v.total * 1.42));
  const rows = Math.ceil(v.total / cols);
  const unit = Math.min(222, 904 / cols, 680 / rows);
  const size = unit * 0.79;
  const label = (text, top, height, style, start) => {
    const node = place(el(stage, style, text), { left: 120, top, width: 695 });
    node.dataset.text = text;
    enter(fit(node, height), start);
    return node;
  };
  label(v.heading, 118, 206, "h1", 0.15);
  const figure = label("", 382, 162, "number", start);
  figure.style.color = C.highlight;
  // A moving count can be wider than its final value, especially when it ends in ones.
  figure.style.fontVariantNumeric = "tabular-nums";
  figure.style.whiteSpace = "nowrap";
  const format = (n) => n.toLocaleString("en-US");
  const denominator = v.selected === undefined ? "" : " / " + format(v.total);
  figure.dataset.text = format(amount) + denominator;
  label(v.label, 570, 125, "h2", start);
  label(v.caption, 748, 184, "body", start + spread * 0.7);
  footnote(v.source);
  const fill = tween(start, spread, ease.inOut);
  on((t) => {
    const active = Math.floor(fill(t) * amount);
    figure.textContent = format(active) + denominator;
    c.clearRect(0, 0, 1920, 1080);
    c.lineWidth = Math.max(1.5, size * 0.024);
    for (let i = 0; i < v.total; i++) {
      const x = 1348 + (i % cols - (cols - 1) / 2) * unit;
      const y = 538 + (Math.floor(i / cols) - (rows - 1) / 2) * unit;
      c.beginPath();
      c.roundRect(x - size / 2, y - size / 2, size, size, size * 0.13);
      if (i < active) {
        c.fillStyle = C.highlight;
        c.fill();
        if (size > 52) {
          c.fillStyle = C.ink;
          c.fillRect(x - size * 0.2, y - size * 0.036, size * 0.4, size * 0.072);
        }
      } else {
        c.strokeStyle = C.oceanLight;
        c.stroke();
      }
    }
  });
};

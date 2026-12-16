// A generic fan-out, deliberately without geography, traffic counts or real routes.
window.TEMPLATES.relay = (T) => {
  const { visual: v, stage, drawing, svg, colour: C, place, el, fit, at, duration, on, clamp } = T;
  stage.classList.add("dark");
  stage.style.backgroundImage = "radial-gradient(circle, #34414f 1.5px, transparent 2px)";
  stage.style.backgroundSize = "32px 32px";
  const art = drawing();
  const white = "#fffaf0";
  const rect = (g, x, y, width, height, fill, rx = 0) => svg(g, "rect", { x, y, width, height, fill, rx });
  const circle = (g, r, stroke, width) => svg(g, "circle", { r, fill: "none", stroke, "stroke-width": width });
  const tag = place(el(stage, "label", "Conceptual data flow"), { left: 120, top: 86, color: C.highlight });
  tag.dataset.text = tag.textContent;
  const links = svg(art, "g");
  const machines = svg(art, "g");
  const start = v.cue === undefined ? duration * 0.05 : at(v.cue);
  const span = Math.max(0.1, duration - start);
  const cycles = Math.max(1, Math.round(span / 4.4));
  const phase = (t) => (t >= duration ? 1 : (clamp((t - start) / span) * cycles) % 1);
  const centre = 556;

  // The two cubic control points divide x into thirds. This makes x linear
  // in progress, with a smoothstep y and a known tangent for the paper dart.
  function wire(x, fromY, end, y, launch, arrival) {
    const dx = end - x;
    const dy = y - fromY;
    const d = "M" + x + " " + fromY + "c" + dx / 3 + " 0 " + (2 * dx / 3) + " " + dy + " " + dx + " " + dy;
    for (const [stroke, width] of [[C.night, 26], ["#486073", 14], [C.nightSoft, 8]]) {
      svg(links, "path", { d, fill: "none", stroke, "stroke-width": width });
    }
    const trail = svg(links, "path", {
      d, fill: "none", stroke: C.highlight, "stroke-width": 5, "stroke-linecap": "round", pathLength: 1,
      "stroke-dasharray": "0.13 1",
    });
    const dart = svg(links, "g");
    svg(dart, "path", { d: "M-26 -19L29 0L-26 19L-15 0Z", fill: C.highlight, stroke: white, "stroke-width": 3 });
    svg(dart, "path", { d: "M-14 0H24L-23 16Z", fill: "#c88321" });
    const position = (p) => {
      const angle = Math.atan2(6 * dy * p * (1 - p), dx) * 180 / Math.PI;
      return "translate(" + (x + dx * p) + " " + (fromY + dy * p * p * (3 - 2 * p)) + ") rotate(" + angle + ")";
    };
    for (const p of [0.34, 0.68]) {
      svg(links, "path", { d: "M-8 -10L3 0L-8 10", fill: "none", stroke: C.oceanLight, "stroke-width": 5, transform: position(p) });
    }
    on((t) => {
      const p = clamp((phase(t) - launch) / (arrival - launch));
      dart.setAttribute("transform", position(p));
      dart.setAttribute("opacity", p > 0 && p < 1 ? 1 : 0);
      trail.setAttribute("opacity", Math.min(1, p * 10, (1 - p) * 10));
      trail.setAttribute("stroke-dashoffset", 0.13 - p);
    });
  }

  function station(x, y, kind, name, arrival, scale) {
    const receiver = x > 1000;
    const g = svg(machines, "g", { transform: "translate(" + x + " " + y + ") scale(" + scale + ")" });
    const ring = circle(g, 144, C.oceanLight, 2);
    ring.setAttribute("stroke-dasharray", "2 9");
    const pulse = circle(g, 140, C.highlight, 5);
    const device = svg(g, "g");
    const lights = [];
    const shell = (x, y, w, h) => {
      rect(device, x + 7, y + 11, w, h, "#070d16", 10);
      rect(device, x - 5, y - 5, w + 10, h + 10, white, 12);
      rect(device, x, y, w, h, "#8fa7b2", 7);
      rect(device, x, y, w, h - 7, C.paper, 7);
      rect(device, x + 7, y + 2, w - 14, 3, white, 1);
    };
    if (kind === "hub") {
      for (let i = 0; i < 3; i++) {
        const top = -92 + i * 64;
        shell(-104, top, 208, 52);
        rect(device, -94, top + 7, 188, 30, C.nightSoft, 3);
        for (let k = 0; k < 9; k++) rect(device, -84 + 11 * k, top + 13, 5, 18, C.oceanLight);
        lights.push(rect(device, 58, top + 16, 23, 11, C.highlight, 3));
      }
    } else {
      const phone = kind === "phone";
      const w = phone ? 102 : 208;
      const h = phone ? 196 : 136;
      const top = phone ? -98 : -86;
      if (kind === "desk") {
        rect(device, -18, 40, 36, 46, C.mist);
        rect(device, -64, 79, 128, 13, white, 3);
      }
      shell(-w / 2, top, w, h);
      const left = -w / 2 + 10;
      rect(device, left, top + 9, w - 20, h - 26, C.nightSoft, 4);
      if (phone) rect(device, -20, 88, 40, 4, C.inkSoft, 2);
      for (let i = 0; i < (phone ? 5 : 3); i++) {
        const row = top + 24 + i * 31;
        lights.push(rect(device, left + 10, row, 14, 14, C.highlight, 2));
        rect(device, left + 34, row, phone ? 36 : 83, 12, C.oceanLight, 1);
        if (!phone) rect(device, 44, row, 38, 12, C.paperDeep, 1);
      }
      if (kind === "display") {
        for (const x of [-66, 66]) rect(device, x, -126, 8, 35, C.paperDeep);
      }
    }
    const label = place(el(stage, "", name), {
      left: receiver ? 1560 : x - 238, top: receiver ? y : y + 242, width: receiver ? 288 : 476,
      font: "700 38px/1.15 Inter", textAlign: receiver ? "left" : "center", transform: "translateY(-50%)", overflowWrap: "anywhere",
    });
    label.dataset.text = name;
    fit(label, 108);
    on((t) => {
      const age = phase(t) - arrival;
      const lit = age >= 0 && t >= start;
      const bounce = lit ? Math.sin(Math.PI * clamp(age / 0.14)) : 0;
      device.setAttribute("transform", "translate(0 " + (-8 * bounce) + ")");
      pulse.setAttribute("r", 135 + 56 * clamp(age / 0.22));
      pulse.setAttribute("opacity", lit ? 1 - clamp(age / 0.22) : 0);
      lights.forEach((lamp, i) => lamp.setAttribute("fill", lit && age >= i * 0.012 ? C.highlight : "#495963"));
      label.style.color = lit ? C.paper : C.mist;
    });
  }

  wire(342, centre, 732, centre, 0.07, 0.33);
  station(240, centre, "desk", v.sender, 0.01, 1);
  station(854, centre, "hub", v.hub, 0.33, 1.22);
  v.receivers.forEach(({ label, device }, i) => {
    const y = centre + (i / (v.receivers.length - 1) - 0.5) * (v.receivers.length === 3 ? 620 : 470);
    const arrival = 0.74 + i * 0.055;
    // Exit from distinct rack units, and tuck each end under the device rim.
    const unit = i / (v.receivers.length - 1) * 2 - 1;
    wire(974, centre + unit * 78, device === "phone" ? 1384 : 1340, y, 0.41 + i * 0.035, arrival);
    station(1420, y, device, label, arrival, 0.84);
  });
};

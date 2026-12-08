window.TEMPLATES.map = (T) => {
  const { visual, duration, scene, stage, colour, ease, time, clamp, el, drawing, canvas, svg, place, on, tween, at, paper } = T;
  const { enter, count, header, footnote, cameraTrack } = T;
  const { land, borders, highlights } = scene.map;
  const CENTRE = [1220, 560];
  const RADIUS = 470;

  paper();
  const globe = canvas();
  const projection = d3.geoOrthographic().clipAngle(90).translate(CENTRE).precision(0.2)
    .clipExtent([[-40, -40], [1960, 1120]]);
  // Longitudes follow on from each other, so a move across the date line takes the short way.
  let previous = visual.camera[0].center[0];
  const camera = cameraTrack(
    visual.camera.map((k) => {
      previous += ((((k.center[0] - previous + 180) % 360) + 360) % 360) - 180;
      return { ...k, center: [previous, k.center[1]] };
    }),
  );
  // Every map opens on the whole globe, turns to the place and then closes in on it; afterwards it
  // keeps creeping closer. A very short clip has no room for the journey.
  const journey = duration >= 3.5;
  const turn = tween(0.25, 2.1, ease.inOut);
  const dive = tween(1.1, 1.9, ease.inOut);
  function viewAt(t) {
    const goal = camera(t);
    let [lon, lat] = goal.center;
    let zoom = goal.zoom * (1 + 0.1 * clamp((t - (journey ? 3 : 0)) / Math.max(0.1, duration - (journey ? 3 : 0))));
    if (journey) {
      const p = turn(t);
      lon -= 110 * (1 - p);
      lat = lat * p + 8 * (1 - p);
      const wide = Math.min(0.8, zoom);
      zoom = wide * Math.pow(zoom / wide, dive(t));
    }
    return { center: [lon, lat], zoom };
  }
  const graticule = d3.geoGraticule().step([15, 15])();

  const overlay = drawing();
  // Behind the text: a soft fade beside a globe, a sheet of paper over a close-up (a fade across
  // land turns muddy).
  let textEdge = 640;
  const fade = el(stage, "map-shade");
  const column = el(stage, "map-column");
  const torn = ["0 0", "97% 0"];
  for (let i = 1; i < 40; i++) torn.push(`${97 + T.between(-1.2, 1.2)}% ${i * 2.5}%`);
  el(column, "").style.clipPath = `polygon(${torn.join(", ")}, 97% 100%, 0 100%)`;
  /** Keeps a label of this width between the text column and the edge of the frame. */
  const keep = (left, width) => Math.max(textEdge + 8, Math.min(1896 - width, left));
  const labels = el(stage, "fill");

  /** Screen position, or null when the point is behind the globe or under the text column. */
  function project(point, centre) {
    if (d3.geoDistance(point, centre) > Math.PI / 2 - 0.02) return null;
    const [x, y] = projection(point);
    return x < textEdge || x > 1900 || y < 20 || y > 1060 ? null : [x, y];
  }

  // Redrawing coastlines is the expensive part, so it happens only when the view changes.
  let drawn = "";
  function drawGlobe(view, shades, t) {
    const key = JSON.stringify([view.center, view.zoom, shades, Math.round(t * 30)]);
    if (key === drawn) return;
    drawn = key;
    const path = d3.geoPath(projection, globe);
    globe.clearRect(0, 0, 1920, 1080);
    const radius = RADIUS * view.zoom;
    if (radius < 900) {
      // A shadow on the page, and a dashed orbit turning round the globe.
      globe.save();
      globe.shadowColor = "rgba(40, 30, 10, 0.45)";
      globe.shadowBlur = 50 * window.devicePixelRatio;
      globe.shadowOffsetY = 26 * window.devicePixelRatio;
      globe.beginPath();
      globe.arc(...CENTRE, radius, 0, Math.PI * 2);
      globe.fillStyle = colour.ocean;
      globe.fill();
      globe.restore();
      globe.beginPath();
      globe.arc(...CENTRE, radius + 42, 0, Math.PI * 2);
      globe.setLineDash([3, 15]);
      globe.lineDashOffset = -t * 22;
      globe.strokeStyle = "rgba(23, 24, 28, 0.4)";
      globe.lineWidth = 4;
      globe.stroke();
      globe.setLineDash([]);
    }
    const fill = (shape, style) => {
      globe.beginPath();
      path(shape);
      globe.fillStyle = style;
      globe.fill();
    };
    const stroke = (shape, style, width) => {
      globe.beginPath();
      path(shape);
      globe.strokeStyle = style;
      globe.lineWidth = width;
      globe.stroke();
    };
    fill({ type: "Sphere" }, colour.ocean);
    stroke(graticule, "rgba(255, 255, 255, 0.08)", 1);
    fill(land, colour.land);
    highlights.forEach((country, i) => {
      globe.globalAlpha = shades[i];
      fill(country, colour.highlight);
      globe.globalAlpha = 1;
    });
    stroke(borders, colour.landLine, 1);
    stroke(land, "#6f8f93", 1.2);
    highlights.forEach((country, i) => {
      if (shades[i] > 0) stroke(country, colour.ink, 2.5 * shades[i]);
    });
    if (radius < 1400) stroke({ type: "Sphere" }, "rgba(255, 255, 255, 0.28)", 1.5);
  }

  const STYLES = {
    signal: { stroke: colour.signal, width: 9, casing: 17 },
    muted: { stroke: "#f2f4f6", width: 6, casing: 12, dash: "4 15" },
    water: { stroke: "#4fa3b8", width: 14, casing: 24 },
  };

  const routes = visual.routes.map((route) => {
    const line = DocGeo.curve(route.points, 0.3);
    const lengths = DocGeo.measure(line);
    const style = STYLES[route.tone];
    const stroke = (colourValue, width, dash) => svg(overlay, "path", {
      fill: "none", stroke: colourValue, "stroke-width": width, "stroke-linecap": "round", "stroke-linejoin": "round",
      ...(dash && { "stroke-dasharray": dash }),
    });
    const casing = stroke("rgba(10, 18, 26, 0.55)", style.casing);
    const top = stroke(style.stroke, style.width, style.dash);
    const ship = route.ship ? svg(overlay, "g") : null;
    if (ship) {
      svg(ship, "path", { d: "M 27 0 L 12 -11 L -22 -11 L -26 0 L -22 11 L 12 11 Z", fill: "#fff", stroke: colour.ink, "stroke-width": 3 });
      svg(ship, "rect", { x: -17, y: -6, width: 11, height: 12, fill: style.stroke === "#f2f4f6" ? colour.muted : style.stroke });
    }
    let tag = null;
    if (route.label) {
      tag = el(labels, "route-tag", route.label);
      tag.dataset.text = route.label;
      Object.assign(tag.style, route.tone === "muted"
        ? { background: colour.paper, color: colour.ink }
        : { background: style.stroke, color: "#fff" });
    }
    const progress = tween(at(route.cue), route.seconds, ease.inOut);
    return (t, centre) => {
      const p = progress(t);
      const head = DocGeo.along(line, lengths, p);
      const d = p > 0 ? d3.geoPath(projection)({ type: "LineString", coordinates: head.line }) || "" : "";
      casing.setAttribute("d", d);
      top.setAttribute("d", d);
      if (ship) {
        const here = project(head.point, centre);
        const before = projection(DocGeo.along(line, lengths, p - 0.01).point);
        ship.style.display = here && p > 0.01 ? "" : "none";
        // On a canal the ship only leads the line; left at the end it would cover the port.
        if (route.tone === "water") ship.style.opacity = clamp((1 - p) * 12);
        if (here) {
          const angle = (Math.atan2(here[1] - before[1], here[0] - before[0]) * 180) / Math.PI;
          ship.setAttribute("transform", `translate(${here}) rotate(${angle})`);
        }
      }
      if (tag) {
        const point = project(DocGeo.along(line, lengths, route.tagAt).point, centre);
        const visible = point ? clamp((p - route.tagAt) * 8) : 0;
        tag.style.opacity = visible;
        if (point) place(tag, { left: keep(point[0] - tag.offsetWidth / 2, tag.offsetWidth), top: point[1] - 24 });
      }
    };
  });

  const seas = visual.seas.map((sea) => {
    const label = el(labels, "sea", sea.label);
    label.dataset.text = sea.label;
    const fade = tween(0.8);
    return (t, centre) => {
      const point = project(sea.at, centre);
      label.style.opacity = point ? fade(t) : 0;
      if (point) place(label, { left: keep(point[0] - label.offsetWidth / 2, label.offsetWidth), top: point[1] - 16 });
    };
  });

  const countryLabels = visual.countries.map((country, i) => {
    if (!country.label) return () => {};
    const label = el(labels, "country", country.label);
    label.dataset.text = country.label;
    const anchor = country.labelAt || d3.geoCentroid(highlights[i]);
    const fade = tween(at(country.cue, 0.3));
    return (t, centre) => {
      const point = project(anchor, centre);
      label.style.opacity = point ? fade(t) : 0;
      if (point) place(label, { left: keep(point[0] - label.offsetWidth / 2, label.offsetWidth), top: point[1] - 22 });
    };
  });

  const places = visual.places.map((spot) => {
    const dot = svg(overlay, "circle", { fill: colour.ink, stroke: "#fff", "stroke-width": 4 });
    const ripple = svg(overlay, "circle", { fill: "none", stroke: colour.signal, "stroke-width": 6 });
    const label = el(labels, "place", spot.label);
    label.dataset.text = spot.label;
    const appear = tween(at(spot.cue), time.quick);
    return (t, centre) => {
      const point = project(spot.at, centre);
      const p = point ? appear(t) : 0;
      dot.setAttribute("r", 11 * p);
      dot.style.display = p > 0 ? "" : "none";
      ripple.style.display = p > 0 ? "" : "none";
      label.style.opacity = p;
      if (!point) return;
      dot.setAttribute("cx", point[0]);
      dot.setAttribute("cy", point[1]);
      const beat = ((t - at(spot.cue)) / 1.8) % 1;
      ripple.setAttribute("cx", point[0]);
      ripple.setAttribute("cy", point[1]);
      ripple.setAttribute("r", 14 + 48 * beat);
      ripple.style.opacity = p * (1 - beat);
      // A label that would leave the frame goes to the other side of its dot.
      const width = label.offsetWidth;
      const left = spot.side === "left" ? point[0] - 26 - width >= textEdge : point[0] + 26 + width > 1896;
      const x = left ? point[0] - 26 - width : point[0] + 26;
      place(label, { left: keep(x + (1 - p) * (left ? 14 : -14), width), top: point[1] - 25 });
    };
  });

  let blockage = () => {};
  if (visual.blockage) {
    const { at: position, bearing, cue } = visual.blockage;
    const ring = svg(overlay, "circle", { fill: "none", stroke: colour.signal, "stroke-width": 7 });
    const ship = svg(overlay, "g");
    svg(ship, "path", { d: "M 150 0 L 112 -27 L -140 -27 L -150 0 L -140 27 L 112 27 Z", fill: "#fff", stroke: colour.ink, "stroke-width": 5 });
    for (let i = 0; i < 8; i++) {
      svg(ship, "rect", { x: -108 + i * 26, y: -18, width: 22, height: 36, fill: i % 2 ? colour.signal : colour.ocean });
    }
    const appear = tween(at(cue), 0.5);
    const swing = tween(at(cue, 0.4), 1.8, ease.inOut);
    blockage = (t, centre) => {
      const point = project(position, centre);
      const p = point ? appear(t) : 0;
      ship.style.opacity = p;
      ring.style.opacity = 0;
      if (!point) return;
      // Compass bearing to screen angle; the ship starts in line with the channel and swings across it.
      ship.setAttribute("transform", `translate(${point}) rotate(${bearing - 90 + 62 * swing(t)})`);
      const pulse = (t - at(cue, 2.2)) / 1.1;
      if (pulse > 0 && pulse < 3) {
        ring.setAttribute("cx", point[0]);
        ring.setAttribute("cy", point[1]);
        ring.setAttribute("r", 120 + 110 * (pulse % 1));
        ring.style.opacity = 1 - (pulse % 1);
      }
    };
  }

  header(visual, { width: 640 });

  if (visual.stat) {
    const { value, prefix, unit, label, cue } = visual.stat;
    const box = el(stage, "stat");
    if (prefix) el(box, "label", prefix);
    const line = el(box, "number");
    const figure = el(line, "");
    Object.assign(figure.style, { display: "inline-block" });
    count(figure, value, at(cue));
    if (unit) {
      const suffix = el(line, "", unit);
      Object.assign(suffix.style, { display: "inline-block", fontSize: "76px", marginLeft: "20px" });
    }
    el(box, "body", label).dataset.text = label;
    enter(box, at(cue));
  }

  if (visual.strip) {
    const { labels: cells, caption, cue, seconds } = visual.strip;
    const box = place(el(stage, "strip"), { top: visual.stat ? 380 : 780 });
    cells.forEach((text, i) => {
      const cell = place(el(box, "cell", text), { left: i * 96 });
      const start = at(cue) + (seconds * i) / cells.length;
      on((t) => {
        const lit = t >= start;
        cell.style.background = lit ? colour.signal : colour.nightSoft;
        cell.style.color = lit ? "#fff" : colour.mist;
      });
    });
    el(box, "label", caption).dataset.text = caption;
    enter(box, at(cue, -0.3));
  }

  footnote(visual.source);

  /** Moves a label down past the ones already placed, so none covers another or a marked spot. */
  const named = [...labels.children];
  function untangle(centre) {
    const taken = visual.places.flatMap((spot) => {
      const point = project(spot.at, centre);
      return point ? [{ x: point[0] - 16, y: point[1] - 16, w: 32, h: 32 }] : [];
    });
    // Place labels first: they belong beside their dots.
    for (const label of [...named].sort((a, b) => b.classList.contains("place") - a.classList.contains("place"))) {
      if (Number(label.style.opacity) === 0) continue;
      const box = { x: parseFloat(label.style.left), y: parseFloat(label.style.top), w: label.offsetWidth, h: label.offsetHeight };
      for (let tries = 0; tries < 8; tries++) {
        const hit = taken.find((o) => box.x < o.x + o.w && o.x < box.x + box.w && box.y < o.y + o.h && o.y < box.y + box.h);
        if (!hit) break;
        // Away from what it hit, towards its own side.
        box.y = box.y + box.h / 2 < hit.y + hit.h / 2 ? hit.y - box.h - 4 : hit.y + hit.h + 4;
      }
      label.style.top = `${box.y}px`;
      taken.push(box);
    }
  }

  const shades = visual.countries.map((c) => tween(at(c.cue), 0.9, ease.inOut));
  on((t) => {
    const view = viewAt(t);
    const [lon, lat] = view.center;
    const radius = RADIUS * view.zoom;
    projection.rotate([-lon, -lat]).scale(radius);
    const close = clamp((radius - 900) / 600);
    textEdge = close > 0.5 ? 860 : 640;
    column.style.transform = `translateX(${(close - 1) * 900}px)`;
    column.style.visibility = close > 0 ? "visible" : "hidden";
    fade.style.opacity = 1 - close;
    drawGlobe(view, shades.map((s) => Math.round(s(t) * 100) / 100), t);
    for (const update of [...routes, ...seas, ...countryLabels, ...places]) update(t, view.center);
    untangle(view.center);
    blockage(t, view.center);
  });
};

window.TEMPLATES.map = (T) => {
  const { visual, scene, stage, colour, ease, time, clamp, el, drawing, canvas, svg, place, on, tween, at } = T;
  const { enter, count, header, footnote, cameraTrack } = T;
  const { land, borders, highlights } = scene.map;
  const CENTRE = [1220, 560];
  const RADIUS = 470;

  stage.classList.add("dark");
  const globe = canvas();
  const projection = d3.geoOrthographic().clipAngle(90).translate(CENTRE).precision(0.2)
    .clipExtent([[-40, -40], [1960, 1120]]);
  const camera = cameraTrack(visual.camera);
  const graticule = d3.geoGraticule().step([15, 15])();

  const overlay = drawing();
  // Behind the text: a soft fade beside a globe, a solid column over a close-up (a fade across
  // land turns muddy).
  const closeUp = RADIUS * visual.camera[0].zoom > 1400;
  const textEdge = closeUp ? 860 : 640;
  el(stage, closeUp ? "map-shade column" : "map-shade");
  const labels = el(stage, "fill");

  /** Screen position, or null when the point is behind the globe or under the text column. */
  function project(point, centre) {
    if (d3.geoDistance(point, centre) > Math.PI / 2 - 0.02) return null;
    const [x, y] = projection(point);
    return x < textEdge || x > 1900 || y < 20 || y > 1060 ? null : [x, y];
  }

  // Redrawing coastlines is the expensive part, so it happens only when the view changes.
  let drawn = "";
  function drawGlobe(view, shades) {
    const key = JSON.stringify([view.center, view.zoom, shades]);
    if (key === drawn) return;
    drawn = key;
    const path = d3.geoPath(projection, globe);
    globe.clearRect(0, 0, 1920, 1080);
    const radius = RADIUS * view.zoom;
    if (radius < 1400) {
      const halo = globe.createRadialGradient(...CENTRE, radius * 0.98, ...CENTRE, radius * 1.16);
      halo.addColorStop(0, "rgba(127, 169, 176, 0.35)");
      halo.addColorStop(1, "rgba(127, 169, 176, 0)");
      globe.fillStyle = halo;
      globe.fillRect(0, 0, 1920, 1080);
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
        if (point) place(tag, { left: point[0] - tag.offsetWidth / 2, top: point[1] - 24 });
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
      if (point) place(label, { left: point[0] - label.offsetWidth / 2, top: point[1] - 16 });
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
      if (point) place(label, { left: point[0] - label.offsetWidth / 2, top: point[1] - 13 });
    };
  });

  const places = visual.places.map((spot) => {
    const dot = svg(overlay, "circle", { fill: colour.ink, stroke: "#fff", "stroke-width": 4 });
    const label = el(labels, "place", spot.label);
    label.dataset.text = spot.label;
    const appear = tween(at(spot.cue), time.quick);
    return (t, centre) => {
      const point = project(spot.at, centre);
      const p = point ? appear(t) : 0;
      dot.setAttribute("r", 11 * p);
      dot.style.display = p > 0 ? "" : "none";
      label.style.opacity = p;
      if (!point) return;
      dot.setAttribute("cx", point[0]);
      dot.setAttribute("cy", point[1]);
      const x = spot.side === "left" ? point[0] - 26 - label.offsetWidth : point[0] + 26;
      place(label, { left: x + (1 - p) * (spot.side === "left" ? 14 : -14), top: point[1] - 25 });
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

  const shades = visual.countries.map((c) => tween(at(c.cue), 0.9, ease.inOut));
  on((t) => {
    const view = camera(t);
    const [lon, lat] = view.center;
    projection.rotate([-lon, -lat]).scale(RADIUS * view.zoom);
    drawGlobe(view, shades.map((s) => Math.round(s(t) * 100) / 100));
    for (const update of [...routes, ...seas, ...countryLabels, ...places]) update(t, view.center);
    blockage(t, view.center);
  });
};

window.TEMPLATES.map = (T) => {
  const { visual, duration, scene, stage, colour: base, ease, time, clamp, el, drawing, canvas, svg, place, on, tween, at, paper } = T;
  const { enter, count, words, fit, settle, footnote, cameraTrack } = T;
  const { land, borders, highlights } = scene.map;
  // Looks change only the colours of water and land, so the text column and labels stay readable.
  const LOOKS = {
    paper: {},
    dusk: { ocean: "#14243f", land: "#34456a", landLine: "#566b96", coast: "#8fa6d6", graticule: "rgba(170, 190, 230, 0.10)" },
    blueprint: { ocean: "#0b2f57", land: "#17508c", landLine: "#7fb0e0", coast: "#cfe3f8", graticule: "rgba(207, 227, 248, 0.16)" },
    ink: { ocean: "#e7e4db", land: "#2b2c31", landLine: "#76767c", coast: "#17181c", graticule: "rgba(23, 24, 28, 0.08)" },
    coral: { ocean: "#2a7078", land: "#f2dcc6", landLine: "#cba98c", coast: "#b5826a", graticule: "rgba(255, 255, 255, 0.10)" },
  };
  const colour = { ...base, ...LOOKS[visual.look || "paper"] };
  const flat = visual.projection === "flat";
  const opening = visual.opening || "globe";
  const CENTRE = [1220, 560];
  const RADIUS = 470;

  paper();
  const globe = canvas();
  const projection = (flat ? d3.geoMercator() : d3.geoOrthographic().clipAngle(90)).translate(CENTRE).precision(0.2)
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
  const journey = duration >= 3.5 && !visual.from && !flat && opening === "globe";
  // The other arrivals: a tight start that widens, a wide start that closes in, or no arrival at all.
  const arrive = tween(0.2, 2.4, ease.inOut);
  // After another map nearby the camera glides on from where that one ended; the globe is not replayed.
  const glide = visual.from ? tween(0, 2.2, ease.inOut) : null;
  const wrap = (a, b) => ((((b - a + 180) % 360) + 360) % 360) - 180;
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
    if (!glide && !journey && duration >= 3.5) {
      const p = arrive(t);
      if (opening === "pullback") zoom *= 1 + 2.4 * (1 - p);
      if (opening === "push") zoom /= 1 + 1.6 * (1 - p);
      if (opening === "drift") lon += (6 / Math.sqrt(zoom)) * (t / duration - 0.5);
    }
    if (glide) {
      const p = glide(t);
      lon = visual.from.center[0] + wrap(visual.from.center[0], lon) * p;
      lat = visual.from.center[1] + (lat - visual.from.center[1]) * p;
      zoom = visual.from.zoom * Math.pow(zoom / visual.from.zoom, p);
    }
    return { center: [lon, lat], zoom };
  }

  const overlay = drawing();
  // The text sits on torn notes laid over the map, each only as large as what it holds, so the map
  // fills the frame. Labels keep off the notes; places under a note are not marked.
  let notes = [];
  const under = (x, y, pad = 0) => notes.some((n) => x > n.x - pad && x < n.x + n.w + pad && y > n.y - pad && y < n.y + n.h + pad);
  /** Keeps a label of this width inside the frame. */
  const keep = (left, width) => Math.max(24, Math.min(1896 - width, left));
  const labels = el(stage, "fill");
  /** Marks whether a label's spot is on screen now; only those take part in the layout. */
  const onScreen = (label, point) => {
    label.dataset.off = point ? "" : "1";
    return point;
  };

  /** Screen position, or null when the point is behind the globe, off the frame or under a note. */
  function project(point, centre) {
    if (!flat && d3.geoDistance(point, centre) > Math.PI / 2 - 0.02) return null;
    const [x, y] = projection(point);
    return x < 20 || x > 1900 || y < 20 || y > 1060 || under(x, y, 14) ? null : [x, y];
  }

  // Islands under about 300 square kilometres, found once.
  const tiny = { type: "FeatureCollection", features: land.features.filter((f) => d3.geoArea(f) * 6371 * 6371 < 300) };
  const TONES = { signal: colour.signal, muted: "#8c9199", water: "#4fa3b8" };
  // Circles of a given radius, shrunk towards their centre while they grow in. Drawn with the land.
  const areas = visual.marks.filter((m) => m.kind === "area" && m.radiusKm).map((m) => {
    const ring = d3.geoCircle().center(m.at).radius(m.radiusKm / 111.195).precision(2)();
    return { circle: { ...ring, centre: m.at }, tone: m.tone, grow: tween(at(m.cue), 1.2, ease.inOut) };
  });

  // Shaded relief from a picture of the whole Earth, when the scene gives one. Its pixels are only
  // about ten kilometres across, so it fades out as the camera closes in.
  const reliefLayer = visual.relief ? T.relief(visual.relief.file) : null;
  const reliefShare = (zoom) => (reliefLayer ? clamp((9 - zoom) / 4) : 0);

  // Lines along the coast out to sea, as on old engraved charts; drawn on their own canvas so the
  // inner part of each band can be cut away without touching the sea under it.
  const rings = document.createElement("canvas");
  rings.width = 1920 * window.devicePixelRatio;
  rings.height = 1080 * window.devicePixelRatio;
  const ringContext = rings.getContext("2d");
  ringContext.scale(window.devicePixelRatio, window.devicePixelRatio);
  function waterLines(share) {
    if (share <= 0) return;
    const path = d3.geoPath(projection, ringContext);
    ringContext.clearRect(0, 0, 1920, 1080);
    ringContext.lineJoin = "round";
    for (const d of [44, 30, 19, 10]) {
      ringContext.beginPath();
      path(land);
      ringContext.globalCompositeOperation = "source-over";
      ringContext.strokeStyle = `rgba(255, 255, 255, ${0.9 - d / 80})`;
      ringContext.lineWidth = 2 * d + 1.6;
      ringContext.stroke();
      ringContext.globalCompositeOperation = "destination-out";
      ringContext.lineWidth = 2 * d - 1.6;
      ringContext.stroke();
    }
    ringContext.globalCompositeOperation = "source-over";
    globe.save();
    globe.globalAlpha = 0.32 * share;
    globe.drawImage(rings, 0, 0, 1920, 1080);
    globe.restore();
  }

  // A fine printed stipple over the land.
  const stipple = (() => {
    const tile = document.createElement("canvas");
    tile.width = tile.height = 96;
    const c = tile.getContext("2d");
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    for (let i = 0; i < 260; i++) {
      c.fillStyle = rnd() < 0.7 ? "rgba(60, 45, 25, 0.5)" : "rgba(255, 255, 255, 0.7)";
      c.beginPath();
      c.arc(rnd() * 96, rnd() * 96, 0.5 + rnd() * 0.9, 0, Math.PI * 2);
      c.fill();
    }
    return globe.createPattern(tile, "repeat");
  })();

  /** Graticule lines about as far apart on screen at any zoom: a finer set fades in as the camera closes. */
  function grid(view, path, ink) {
    const level = Math.log2(Math.max(1, view.zoom));
    const step = 15 / Math.pow(2, Math.floor(level));
    const span = Math.min(180, 260 / view.zoom + step * 2);
    const [lon, lat] = view.center;
    const lines = (size) => (view.zoom < 1.5
      ? d3.geoGraticule().step([size, size])()
      : d3.geoGraticule().extent([[lon - span, Math.max(-89, lat - span)], [lon + span, Math.min(89, lat + span)]]).step([size, size])());
    const style = ink || colour.graticule || "rgba(255, 255, 255, 0.08)";
    globe.beginPath();
    path(lines(step));
    globe.strokeStyle = style;
    globe.lineWidth = 1;
    globe.stroke();
    const finer = level - Math.floor(level);
    if (view.zoom >= 1.5 && finer > 0.05) {
      globe.globalAlpha = finer;
      globe.beginPath();
      path(lines(step / 2));
      globe.stroke();
      globe.globalAlpha = 1;
    }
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
    if (flat) {
      globe.fillStyle = colour.ocean;
      globe.fillRect(0, 0, 1920, 1080);
    }
    if (radius < 900 && !flat) {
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
    const shown = reliefShare(view.zoom);
    if (shown > 0) {
      const image = reliefLayer.draw({ flat, centre: view.center, at: CENTRE, radius });
      globe.save();
      globe.globalAlpha = shown;
      globe.imageSmoothingQuality = "high";
      globe.drawImage(image, 0, 0, 1920, 1080);
      globe.restore();
    }
    grid(view, path);
    if (shown < 1) {
      waterLines(clamp((view.zoom - 1.2) / 2) * (1 - shown));
      globe.globalAlpha = 1 - shown;
      fill(land, colour.land);
      globe.globalAlpha = 0.16 * (1 - shown);
      fill(land, stipple);
      globe.globalAlpha = 1;
      // On pale land the grid carries on over it in ink, as on a printed chart.
      if (light) {
        globe.save();
        globe.beginPath();
        path(land);
        globe.clip();
        globe.globalAlpha = 0.5 * (1 - shown);
        grid(view, path, "rgba(23, 24, 28, 0.09)");
        globe.restore();
      }
    }
    // Atolls and small islands are specks at this scale; a halo keeps them in the picture.
    if (tiny.features.length && shown < 1) {
      globe.save();
      globe.lineJoin = "round";
      stroke(tiny, colour.islandHalo || colour.coast || "#6f8f93", Math.min(9, 3 + view.zoom / 12));
      fill(tiny, colour.land);
      globe.restore();
    }
    highlights.forEach((country, i) => {
      globe.globalAlpha = shades[i] * (1 - 0.45 * shown);
      fill(country, colour.highlight);
      globe.globalAlpha = 1;
    });
    stroke(borders, shown > 0.5 ? "rgba(255, 255, 255, 0.45)" : colour.landLine, 1);
    stroke(land, shown > 0.5 ? "rgba(255, 255, 255, 0.5)" : colour.coast || "#6f8f93", 1.2);
    areas.forEach(({ circle, tone, grow }) => {
      const p = grow(t);
      if (p <= 0) return;
      globe.beginPath();
      path({ ...circle, coordinates: circle.coordinates.map((ring) => ring.map(([x, y]) => [circle.centre[0] + (x - circle.centre[0]) * p, circle.centre[1] + (y - circle.centre[1]) * p])) });
      globe.fillStyle = TONES[tone] + "55";
      globe.fill();
      globe.strokeStyle = TONES[tone];
      globe.lineWidth = 4;
      globe.setLineDash([14, 10]);
      globe.stroke();
      globe.setLineDash([]);
    });
    highlights.forEach((country, i) => {
      if (shades[i] > 0) stroke(country, colour.ink, 2.5 * shades[i]);
    });
    if (radius < 1400) stroke({ type: "Sphere" }, "rgba(255, 255, 255, 0.28)", 1.5);
    scaleBar(view, radius);
  }

  const light = ["paper", "coral", "ink"].includes(visual.look || "paper");
  /** A bar of a round distance at the centre of the view, on close views only. */
  function scaleBar(view, radius) {
    if (view.zoom < 3) return;
    const kmPerPixel = (6371 / radius) * (flat ? Math.cos((view.center[1] * Math.PI) / 180) : 1);
    let km = 1;
    for (const size of [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000]) if (size / kmPerPixel <= 300) km = size;
    const width = km / kmPerPixel;
    const right = 1860;
    const y = 1036;
    if (under(right - width, y, 10) || under(right, y, 10)) return;
    const ink = light && visual.look !== "ink" ? colour.ink : colour.paper;
    globe.save();
    globe.fillStyle = light && visual.look !== "ink" ? "rgba(255, 255, 255, 0.55)" : "rgba(0, 0, 0, 0.35)";
    globe.fillRect(right - width - 14, y - 34, width + 28, 52);
    for (let i = 0; i < 4; i++) {
      globe.fillStyle = i % 2 ? ink : light ? "#fff" : colour.ocean;
      globe.fillRect(right - width + (i * width) / 4, y, width / 4, 8);
    }
    globe.strokeStyle = ink;
    globe.lineWidth = 1.5;
    globe.strokeRect(right - width, y, width, 8);
    globe.fillStyle = ink;
    globe.font = "600 19px Inter";
    globe.textBaseline = "alphabetic";
    globe.textAlign = "left";
    globe.fillText("0", right - width - 4, y - 8);
    globe.textAlign = "right";
    globe.fillText(`${km.toLocaleString("en")} km`, right + 4, y - 8);
    globe.restore();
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
        const point = onScreen(tag, project(DocGeo.along(line, lengths, route.tagAt).point, centre));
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
      const point = onScreen(label, project(sea.at, centre));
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
      const point = onScreen(label, project(anchor, centre));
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
      const point = onScreen(label, project(spot.at, centre));
      const p = point ? appear(t) : 0;
      dot.setAttribute("r", 11 * p);
      dot.style.display = p > 0 ? "" : "none";
      ripple.style.display = p > 0 ? "" : "none";
      label.style.opacity = p;
      if (!point) return;
      dot.setAttribute("cx", point[0]);
      dot.setAttribute("cy", point[1]);
      const beat = ((((t - at(spot.cue)) / 1.8) % 1) + 1) % 1;
      ripple.setAttribute("cx", point[0]);
      ripple.setAttribute("cy", point[1]);
      ripple.setAttribute("r", 14 + 48 * beat);
      ripple.style.opacity = p * (1 - beat);
      // A label that would leave the frame goes to the other side of its dot.
      const width = label.offsetWidth;
      const left = spot.side === "left" ? point[0] - 26 - width >= 24 : point[0] + 26 + width > 1896;
      const x = left ? point[0] - 26 - width : point[0] + 26;
      // The layout uses where the label comes to rest; the slide in is drawn on top of it.
      place(label, { left: keep(x, width), top: point[1] - 25, transform: `translateX(${(1 - p) * (left ? 14 : -14)}px)` });
    };
  });

  const marks = visual.marks.filter((m) => m.kind !== "area").map((m) => {
    const tone = TONES[m.tone];
    const appear = tween(at(m.cue), time.quick);
    const chip = (text, size) => {
      const box = el(labels, "route-tag", text);
      box.dataset.text = text;
      Object.assign(box.style, { background: m.tone === "muted" ? colour.paper : tone, color: m.tone === "muted" ? colour.ink : "#fff", ...(size && { fontSize: `${size}px` }) });
      return box;
    };
    if (m.kind === "pulse") {
      const rings = [0, 1, 2].map(() => svg(overlay, "circle", { fill: "none", stroke: tone, "stroke-width": 6 }));
      return (t, centre) => {
        const point = project(m.at, centre);
        rings.forEach((ring, i) => {
          const beat = (((t - at(m.cue)) / 2.4 + i / 3) % 1 + 1) % 1;
          const p = point ? appear(t) : 0;
          ring.style.opacity = p * (1 - beat);
          if (!point) return;
          ring.setAttribute("cx", point[0]);
          ring.setAttribute("cy", point[1]);
          ring.setAttribute("r", 12 + 120 * beat);
        });
      };
    }
    if (m.kind === "badge") {
      const dot = svg(overlay, "circle", { fill: tone, stroke: "#fff", "stroke-width": 4 });
      const box = chip(m.label || "", 40);
      return (t, centre) => {
        const point = onScreen(box, project(m.at, centre));
        const p = point ? appear(t) : 0;
        box.style.opacity = p;
        dot.setAttribute("r", 9 * p);
        if (!point) return;
        dot.setAttribute("cx", point[0]);
        dot.setAttribute("cy", point[1]);
        place(box, { left: keep(point[0] - box.offsetWidth / 2, box.offsetWidth), top: point[1] - box.offsetHeight - 22, transform: `translateY(${(1 - p) * 12}px)` });
      };
    }
    // measure: a line between two points, with its length written on it.
    const line = svg(overlay, "line", { stroke: tone, "stroke-width": 7, "stroke-linecap": "round" });
    const ends = [0, 1].map(() => svg(overlay, "circle", { fill: tone, stroke: "#fff", "stroke-width": 3 }));
    const box = chip(m.label || "", 30);
    const draw = tween(at(m.cue), 1.2, ease.inOut);
    return (t, centre) => {
      const a = project(m.at, centre);
      const b = m.to && project(m.to, centre);
      onScreen(box, a && b);
      const p = a && b ? draw(t) : 0;
      box.style.opacity = p > 0.9 ? 1 : 0;
      line.style.opacity = p > 0 ? 1 : 0;
      ends.forEach((end) => (end.style.opacity = p > 0 ? 1 : 0));
      if (!a || !b) return;
      const x2 = a[0] + (b[0] - a[0]) * p;
      const y2 = a[1] + (b[1] - a[1]) * p;
      line.setAttribute("x1", a[0]); line.setAttribute("y1", a[1]); line.setAttribute("x2", x2); line.setAttribute("y2", y2);
      [[a, 1], [[x2, y2], p]].forEach(([point, scale], i) => {
        ends[i].setAttribute("cx", point[0]); ends[i].setAttribute("cy", point[1]); ends[i].setAttribute("r", 9 * scale);
      });
      place(box, { left: keep((a[0] + b[0]) / 2 - box.offsetWidth / 2, box.offsetWidth), top: (a[1] + b[1]) / 2 - box.offsetHeight - 16 });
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

  // Kicker and headline: a chip and a torn note, put down once at a fixed pace.
  const { torn: tornScrap, chip, tape, drop } = T;
  const head = el(stage, "map-head");
  if (visual.kicker) drop(chip(head, visual.kicker), 0.15, { x: -60, y: 0 });
  if (visual.heading) {
    const note = tornScrap(head, "map-note");
    fit(words(note, "h1", visual.heading, { start: 0.45, highlight: visual.highlight }), 250, 44);
    tape(note, { left: -50, top: -12 }, -34);
    drop(note, 0.3, { x: -90, y: 20, tilt: -0.8 });
  }

  if (visual.stat) {
    const { value, prefix, unit, label, cue } = visual.stat;
    const box = tornScrap(stage, "stat");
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
  stage.querySelector(".footnote")?.classList.add("on-map");

  // The notes' final boxes, measured once the type has its size (transforms do not count).
  settle(() => {
    const box = (element) => {
      let x = 0, y = 0;
      for (let node = element; node && node !== stage; node = node.offsetParent) { x += node.offsetLeft; y += node.offsetTop; }
      return { x, y, w: element.offsetWidth, h: element.offsetHeight };
    };
    notes = [...stage.querySelectorAll(".map-head > div, .stat, .strip, .footnote")].map(box).filter((b) => b.w && b.h);
  });

  /**
   * Moves labels so none covers another or a marked spot. Place names come first, then route tags,
   * countries and seas. Each label tries nearby positions above, below and beside where it wanted
   * to be and takes the first that is free; when none is, the one that covers the least.
   */
  const named = [...labels.children];
  const rank = (label) => ["place", "route-tag", "country", "sea"].findIndex((name) => label.classList.contains(name));
  const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  function untangle(centre) {
    const taken = [...notes, ...visual.places.flatMap((spot) => {
      const point = project(spot.at, centre);
      return point ? [{ x: point[0] - 16, y: point[1] - 16, w: 32, h: 32 }] : [];
    })];
    // Every label whose spot is on screen keeps its room from the start, so one appearing later
    // never pushes another that is already showing.
    for (const label of [...named].sort((a, b) => rank(a) - rank(b))) {
      if (label.dataset.off) continue;
      const w = label.offsetWidth;
      const h = label.offsetHeight;
      const x0 = parseFloat(label.style.left);
      const y0 = parseFloat(label.style.top);
      const margin = 6;
      let best = null;
      // Nearest candidates first: a row up or down is a smaller move than a sideways one.
      const moves = [];
      for (const dx of [0, 0.6, -0.6, 1.2, -1.2]) for (const step of [0, 1, -1, 2, -2, 3, -3, 4, -4]) moves.push({ dx, step, far: Math.abs(step) + Math.abs(dx) * 2 });
      for (const { dx, step, far } of moves.sort((a, b) => a.far - b.far)) {
        const x = keep(x0 + dx * w, w);
        const y = y0 + step * (h + margin);
        if (y < 0 || y + h > 1080) continue;
        const box = { x: x - margin, y: y - margin, w: w + 2 * margin, h: h + 2 * margin };
        const cost = taken.reduce((sum, other) => sum + overlap(box, other), 0);
        if (!best || cost < best.cost) best = { x, y, cost };
        if (cost === 0) break;
      }
      best ??= { x: x0, y: y0 };
      label.style.left = `${best.x}px`;
      label.style.top = `${best.y}px`;
      taken.push({ x: best.x, y: best.y, w, h });
    }
  }

  const shades = visual.countries.map((c) => tween(at(c.cue), 0.9, ease.inOut));
  on((t) => {
    const view = viewAt(t);
    const [lon, lat] = view.center;
    const radius = RADIUS * view.zoom;
    if (flat) projection.rotate([-lon, 0]).center([0, lat]).scale(radius);
    else projection.rotate([-lon, -lat]).scale(radius);
    drawGlobe(view, shades.map((s) => Math.round(s(t) * 100) / 100), t);
    for (const update of [...routes, ...seas, ...countryLabels, ...places, ...marks]) update(t, view.center);
    untangle(view.center);
    blockage(t, view.center);
  });
};

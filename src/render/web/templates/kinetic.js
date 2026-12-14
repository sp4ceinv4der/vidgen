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

  /**
   * Two banks close on a narrow channel, seen from above; container ships queue from both ends
   * behind one that has turned across it.
   */
  function drawNarrows() {
    const { canvas, clamp, duration } = T;
    const c = canvas();
    const ratio = window.devicePixelRatio;
    const TOP = 700;
    const MID = 885;
    let seed = 4211;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

    // Sand, drawn once: a warm field with grain, wind ripples and scrub.
    const sand = document.createElement("canvas");
    sand.width = 1920 * ratio;
    sand.height = 380 * ratio;
    {
      const s = sand.getContext("2d");
      s.scale(ratio, ratio);
      const g = s.createLinearGradient(0, 0, 1920, 380);
      g.addColorStop(0, "#d9c9a3");
      g.addColorStop(0.5, "#e6d7b2");
      g.addColorStop(1, "#d4c198");
      s.fillStyle = g;
      s.fillRect(0, 0, 1920, 380);
      for (let i = 0; i < 26000; i++) {
        s.fillStyle = rnd() < 0.5 ? "rgba(120, 96, 60, 0.16)" : "rgba(255, 248, 228, 0.3)";
        s.fillRect(rnd() * 1920, rnd() * 380, 1 + rnd() * 1.5, 1 + rnd() * 1.5);
      }
      s.strokeStyle = "rgba(140, 112, 70, 0.18)";
      s.lineWidth = 1.4;
      for (let y = -10; y < 390; y += 9 + rnd() * 6) {
        s.beginPath();
        const phase = rnd() * 6;
        for (let x = 0; x <= 1920; x += 20) {
          const yy = y + Math.sin(x * 0.012 + phase) * 6 + Math.sin(x * 0.041 + phase * 2) * 2;
          if (x === 0) s.moveTo(x, yy);
          else s.lineTo(x, yy);
        }
        s.stroke();
      }
      for (let i = 0; i < 160; i++) {
        s.fillStyle = `rgba(${90 + rnd() * 30}, ${100 + rnd() * 20}, 60, ${0.25 + rnd() * 0.3})`;
        s.beginPath();
        s.arc(rnd() * 1920, rnd() < 0.5 ? rnd() * 50 : 330 + rnd() * 50, 1.5 + rnd() * 3, 0, Math.PI * 2);
        s.fill();
      }
    }

    // Ripples on the water: short strokes drifting with the current.
    const ripples = Array.from({ length: 140 }, () => ({ x: rnd() * 2100, y: TOP + 20 + rnd() * 340, w: 8 + rnd() * 22, phase: rnd() * 6 }));
    const palette = ["#c9463d", "#2f6f8f", "#d89b2b", "#557a46", "#8a5a3b", "#6b5b95", "#d4d0c4", "#3c7a7a"];
    const loads = Array.from({ length: 9 }, () => Array.from({ length: 60 }, () => palette[Math.floor(rnd() * palette.length)]));

    function shore(gap) {
      const a = MID - gap / 2;
      const b = MID + gap / 2;
      return [
        (path) => {
          path.moveTo(-20, 720);
          path.lineTo(600, 720);
          path.bezierCurveTo(820, 720, 860, a, 1000, a);
          path.lineTo(1200, a);
          path.bezierCurveTo(1340, a, 1380, 720, 1600, 720);
          path.lineTo(1940, 720);
        },
        (path) => {
          path.moveTo(-20, 1050);
          path.lineTo(600, 1050);
          path.bezierCurveTo(820, 1050, 860, b, 1000, b);
          path.lineTo(1200, b);
          path.bezierCurveTo(1340, b, 1380, 1050, 1600, 1050);
          path.lineTo(1940, 1050);
        },
      ];
    }

    function bank(line, edge, t) {
      c.save();
      c.beginPath();
      line(c);
      c.lineTo(1940, edge);
      c.lineTo(-20, edge);
      c.closePath();
      c.clip();
      c.drawImage(sand, 0, TOP, 1920, 380);
      c.restore();
      // Wet sand, then foam where the water meets it.
      c.beginPath();
      line(c);
      c.strokeStyle = "rgba(120, 100, 70, 0.35)";
      c.lineWidth = 16;
      c.stroke();
      c.strokeStyle = "rgba(255, 255, 255, 0.22)";
      c.lineWidth = 9;
      c.stroke();
      c.setLineDash([26, 14, 8, 18]);
      c.lineDashOffset = -t * 22;
      c.strokeStyle = "rgba(255, 255, 255, 0.7)";
      c.lineWidth = 2.5;
      c.stroke();
      c.setLineDash([]);
    }

    /** A container ship from above: pointed bow, bays of boxes, the bridge near the stern. */
    function ship(x, y, angle, length, load, speed, accent = "#7d2b23") {
      const width = length * 0.16;
      c.save();
      c.translate(x, y);
      c.rotate(angle);
      if (speed > 0.02) {
        c.strokeStyle = `rgba(255, 255, 255, ${Math.min(0.6, speed * 3)})`;
        c.lineWidth = 2;
        for (const side of [-1, 1]) {
          c.beginPath();
          c.moveTo(length * 0.48, side * width * 0.3);
          c.quadraticCurveTo(0, side * width * 1.1, -length * 0.75, side * width * 2);
          c.stroke();
        }
        c.fillStyle = `rgba(255, 255, 255, ${Math.min(0.35, speed * 2)})`;
        c.fillRect(-length * 0.95, -width * 0.3, length * 0.45, width * 0.6);
      }
      c.shadowColor = "rgba(0, 0, 0, 0.35)";
      c.shadowBlur = 10;
      c.shadowOffsetY = 6;
      c.beginPath();
      c.moveTo(-length / 2, -width / 2 + 3);
      c.quadraticCurveTo(-length / 2, -width / 2, -length / 2 + 3, -width / 2);
      c.lineTo(length * 0.28, -width / 2);
      c.quadraticCurveTo(length * 0.46, -width / 2, length / 2, 0);
      c.quadraticCurveTo(length * 0.46, width / 2, length * 0.28, width / 2);
      c.lineTo(-length / 2 + 3, width / 2);
      c.quadraticCurveTo(-length / 2, width / 2, -length / 2, width / 2 - 3);
      c.closePath();
      c.fillStyle = "#24272d";
      c.fill();
      c.shadowColor = "transparent";
      c.strokeStyle = accent;
      c.lineWidth = accent === "#7d2b23" ? 2 : 5;
      c.stroke();
      const bays = Math.floor(length * 0.62 / 9);
      const across = Math.max(3, Math.floor((width - 6) / 5));
      const cell = (width - 6) / across;
      for (let b = 0; b < bays; b++) {
        for (let k = 0; k < across; k++) {
          c.fillStyle = load[(b * across + k) % load.length];
          c.fillRect(-length * 0.3 + b * 9, -width / 2 + 3 + k * cell, 8, cell - 0.8);
        }
      }
      c.fillStyle = "#f1ede2";
      c.fillRect(-length * 0.42, -width / 2 + 2, length * 0.08, width - 4);
      c.fillStyle = "rgba(0, 0, 0, 0.3)";
      c.fillRect(-length * 0.42 + length * 0.08 - 3, -width / 2 + 2, 3, width - 4);
      c.restore();
    }

    const close = tween(0.5, 2.4, ease.inOut);
    // Ships that queue: three come from the west, three from the east, each stopping short of the last.
    const queue = [
      ...[0, 1, 2].map((i) => ({ from: -200 - i * 260, to: 820 - i * 190, start: 1 + i * 0.35, y: MID - 6 + i * 4, dir: 1, length: 150 })),
      ...[0, 1, 2].map((i) => ({ from: 2150 + i * 260, to: 1480 + i * 190, start: 2.1 + i * 0.4, y: MID + 10 - i * 5, dir: -1, length: 140 })),
    ];
    const arrive = tween(0.6, 1.4, ease.out);
    const turn = tween(2.2, 0.9, ease.inOut);
    const warn = 3.1;

    on((t) => {
      c.clearRect(0, 0, 1920, 1080);
      c.save();
      // A slow push in on the narrows.
      const zoom = 1 + 0.05 * clamp(t / Math.max(duration, 1));
      c.translate(1100, MID);
      c.scale(zoom, zoom);
      c.translate(-1100, -MID);
      const g = c.createLinearGradient(0, TOP, 0, 1080);
      g.addColorStop(0, "#163c4a");
      g.addColorStop(0.5, colour.ocean);
      g.addColorStop(1, "#143745");
      c.fillStyle = g;
      c.fillRect(-100, TOP, 2120, 500);
      for (const r of ripples) {
        const x = ((r.x - t * 18) % 2100 + 2100) % 2100 - 90;
        c.strokeStyle = `rgba(160, 210, 220, ${0.12 + 0.1 * Math.sin(t * 2 + r.phase)})`;
        c.lineWidth = 2;
        c.beginPath();
        c.moveTo(x, r.y);
        c.quadraticCurveTo(x + r.w / 2, r.y - 3, x + r.w, r.y);
        c.stroke();
      }

      const [north, south] = shore(330 - 210 * close(t));
      bank(north, TOP - 30, t);
      bank(south, 1110, t);

      queue.forEach((q, i) => {
        const p = ease.out(clamp((t - q.start) / 1.8));
        const before = ease.out(clamp((t - 0.06 - q.start) / 1.8));
        const x = q.from + (q.to - q.from) * p;
        const bob = Math.sin(t * 1.3 + i) * 0.012;
        ship(x, q.y, (q.dir < 0 ? Math.PI : 0) + bob, q.length, loads[i], Math.abs(p - before) * 4);
      });

      const a = arrive(t);
      const before = arrive(Math.max(0, t - 0.06));
      const bx = 2020 - 920 * a;
      const angle = Math.PI - (62 * Math.PI / 180) * turn(t);
      ship(bx, MID, angle, 240, loads[8], Math.abs(a - before) * 6, colour.signal);
      if (t > warn) {
        // A warning pulse from the stuck ship.
        for (let k = 0; k < 2; k++) {
          const p = ((t - warn) * 0.7 + k / 2) % 1;
          c.strokeStyle = `rgba(228, 73, 46, ${0.85 * (1 - p)})`;
          c.lineWidth = 4;
          c.beginPath();
          c.arc(bx, MID, 70 + p * 170, 0, Math.PI * 2);
          c.stroke();
        }
        c.strokeStyle = colour.signal;
        c.lineWidth = 3;
        c.setLineDash([8, 6]);
        c.beginPath();
        c.arc(bx, MID, 128, 0, Math.PI * 2);
        c.stroke();
        c.setLineDash([]);
      }

      c.restore();
    });
  }
};

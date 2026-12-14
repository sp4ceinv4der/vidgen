// The toolkit templates are built from. A template creates its elements once and registers
// functions of time; nothing may depend on the clock or on randomness without a fixed seed,
// so any frame can be drawn on its own.
window.TEMPLATES = {};
(() => {
  const { colour, ease, time, clamp } = window.DS;
  const scene = window.SCENE;
  const { visual, cues, duration } = scene;
  const stage = document.getElementById("stage");
  const updates = [];
  const fits = [];

  for (const [name, value] of Object.entries(colour)) {
    document.documentElement.style.setProperty(`--${name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`, value);
  }

  function el(parent, className, text) {
    const element = document.createElement("div");
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    parent.appendChild(element);
    return element;
  }

  function svg(parent, tag, attributes = {}) {
    const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    parent.appendChild(element);
    return element;
  }

  const drawing = (parent = stage) => svg(parent, "svg", { class: "fill", width: 1920, height: 1080, viewBox: "0 0 1920 1080" });

  function canvas(parent = stage) {
    const element = document.createElement("canvas");
    element.className = "fill";
    // Backing pixels match output pixels, so drawings stay sharp at any resolution.
    element.width = Math.round(1920 * window.devicePixelRatio);
    element.height = Math.round(1080 * window.devicePixelRatio);
    parent.appendChild(element);
    const context = element.getContext("2d");
    context.scale(window.devicePixelRatio, window.devicePixelRatio);
    return context;
  }

  const place = (element, style) => {
    for (const [key, value] of Object.entries(style)) element.style[key] = typeof value === "number" ? `${value}px` : value;
    return element;
  };

  const on = (update) => updates.push(update);
  /** Eased progress from 0 to 1 of something that starts at `start` seconds. */
  const tween = (start, length = time.enter, curve = ease.out) => (t) => curve(clamp((t - start) / length));
  /** When narration reaches sentence `cue`; undefined means the scene's opening. */
  const at = (cue, delay = 0) => (cue === undefined ? 0.25 : Math.max(0.15, cues[cue] - 0.15)) + delay;

  /** Fade in with a short rise. The one entrance for blocks. */
  function enter(element, start, { x = 0, y = 26, scale = 1 } = {}) {
    const p = tween(start);
    on((t) => {
      const v = p(t);
      element.style.opacity = v;
      element.style.transform = `translate(${x * (1 - v)}px, ${y * (1 - v)}px) scale(${scale + (1 - scale) * v})`;
    });
    return element;
  }

  function grow(element, start, axis = "X", length = time.enter) {
    const p = tween(start, length);
    on((t) => (element.style.transform = `scale${axis}(${p(t)})`));
    return element;
  }

  /**
   * Headline text: fades in whole and stays still; words inside `highlight` then get a marker
   * stroke.
   */
  function words(parent, className, text, { start = 0.25, highlight, highlightAt } = {}) {
    const block = el(parent, className);
    block.dataset.text = text;
    const from = highlight ? text.toLowerCase().indexOf(highlight.toLowerCase()) : -1;
    let offset = 0;
    const list = text.split(" ");
    list.forEach((word, i) => {
      const marked = from >= 0 && offset < from + highlight.length && offset + word.length > from;
      offset += word.length + 1;
      // The marker sits behind the mask, so it can join up with the next word's marker.
      const unit = el(block, "word");
      const mark = marked ? el(unit, "mark") : undefined;
      if (mark && i + 1 < list.length && offset < from + highlight.length) mark.classList.add("joined");
      const inner = el(el(unit, "clip"), "inner", word);
      const p = tween(start);
      on((t) => (inner.style.opacity = p(t)));
      if (mark) {
        const swipe = tween(highlightAt ?? start + time.enter, time.swipe, ease.inOut);
        on((t) => {
          mark.style.transform = `scaleX(${swipe(t)})`;
          inner.style.color = swipe(t) > 0.5 ? colour.ink : "";
        });
      }
    });
    return block;
  }

  /** A number that counts up, keeping the decimal places of its final value. */
  function count(element, value, start, length = time.count) {
    const places = (String(value).split(".")[1] || "").length;
    const format = (v) => v.toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places });
    element.dataset.text = format(value);
    const p = tween(start, length, ease.inOut);
    on((t) => {
      element.textContent = format(value * p(t));
      element.style.opacity = clamp((t - start) / 0.25);
    });
    return element;
  }

  /** Shrinks text until it fits the box; runs once, after fonts have loaded. */
  const fit = (element, maxHeight, minimum = 28) => {
    fits.push(() => {
      let size = parseFloat(getComputedStyle(element).fontSize);
      while ((element.offsetHeight > maxHeight || element.scrollWidth > element.clientWidth + 1) && size > minimum) {
        element.style.fontSize = `${(size -= 2)}px`;
      }
    });
    return element;
  };

  /** Runs once after the text before it has been fitted, to place what depends on its size. */
  const settle = (run) => fits.push(run);

  /** Kicker and headline in their fixed position at the top left. */
  function header({ kicker, heading, highlight }, { width = 1300, start = 0.2 } = {}) {
    const block = el(stage, "header");
    block.style.width = `${width}px`;
    if (kicker) enter(el(block, "kicker", kicker), start, { y: 14 }).dataset.text = kicker;
    if (heading) fit(words(block, "h1", heading, { start: start + 0.15, highlight }), 200, 54);
    return block;
  }

  function footnote(text, start = 1) {
    if (!text) return;
    const note = el(stage, "footnote", text);
    note.dataset.text = text;
    enter(note, start, { y: 0 });
  }

  /** Whether a picture can fill the 16:9 frame without losing much of what it shows. */
  const fitsFrame = (file) => {
    const [w, h] = scene.sizes[file];
    return w / h >= 1.6 && w / h <= 2 && w >= 1280;
  };

  /** The whole picture mounted like a print, against the right margin, for one that does not fit. */
  function framed(parent, image, { maxWidth, maxHeight }) {
    const [w, h] = scene.sizes[image.file];
    const scale = Math.min(maxWidth / w, maxHeight / h);
    const size = { width: Math.round(w * scale), height: Math.round(h * scale) };
    const mount = place(el(parent, "print"), {
      left: 1800 - size.width - 36, top: (1080 - size.height - 36) / 2, width: size.width + 36, height: size.height + 36,
    });
    picture(mount, image, { left: 18, top: 18, ...size });
    return mount;
  }

  /** A photograph covering `box`, framed by moving the focus point and zoom over time. */
  function picture(parent, image, box, keyframes) {
    const frame = place(el(parent, "picture"), box);
    const img = document.createElement("img");
    img.src = scene.images[image.file];
    frame.appendChild(img);
    const camera = cameraTrack(keyframes ?? [{ x: 0.5, y: 0.5, zoom: 1 }]);
    on((t) => {
      const { x, y, zoom } = camera(t);
      const width = frame.clientWidth;
      const height = frame.clientHeight;
      const scale = Math.max(width / img.naturalWidth, height / img.naturalHeight) * zoom;
      const w = img.naturalWidth * scale;
      const h = img.naturalHeight * scale;
      const left = Math.min(0, Math.max(width - w, width / 2 - x * w));
      const top = Math.min(0, Math.max(height - h, height / 2 - y * h));
      Object.assign(img.style, { width: `${w}px`, height: `${h}px`, transform: `translate(${left}px, ${top}px)` });
      frame.project = (px, py) => [left + px * w, top + py * h];
    });
    return frame;
  }

  /**
   * Interpolates keyframes of numbers (or arrays of numbers). A keyframe with a cue starts
   * moving there when narration reaches it; zoom is interpolated geometrically.
   */
  function cameraTrack(keyframes) {
    const steps = keyframes.map((k, i) => ({
      ...k,
      start: i === 0 ? 0 : at(k.cue),
      length: k.seconds ?? time.camera,
    }));
    const mix = (a, b, p, key) => {
      if (Array.isArray(a)) return a.map((v, i) => v + (b[i] - v) * p);
      if (key === "zoom") return a * Math.pow(b / a, p);
      return a + (b - a) * p;
    };
    return (t) => {
      const state = { ...steps[0] };
      for (const step of steps.slice(1)) {
        const p = ease.inOut((t - step.start) / step.length);
        if (p <= 0) continue;
        for (const [key, value] of Object.entries(step)) {
          if (key === "cue" || key === "start" || key === "length" || key === "seconds") continue;
          state[key] = mix(state[key], value, p, key);
        }
      }
      return state;
    };
  }

  /** Seeded noise, identical on every render: gives flat colour the tooth of printed paper. */
  function grain(strength) {
    const tile = document.createElement("canvas");
    tile.width = tile.height = 256;
    const context = tile.getContext("2d");
    const pixels = context.createImageData(256, 256);
    let seed = 20261207;
    for (let i = 0; i < pixels.data.length; i += 4) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const v = seed >>> 24;
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = v;
      pixels.data[i + 3] = 255;
    }
    context.putImageData(pixels, 0, 0);
    const layer = el(stage, "grain");
    layer.style.backgroundImage = `url(${tile.toDataURL()})`;
    layer.style.opacity = strength;
  }

  const toolkit = {
    visual, cues, duration, scene, stage, colour, ease, time, clamp,
    el, svg, drawing, canvas, place, on, tween, at, enter, grow, words, count, fit, header, footnote,
    picture, cameraTrack, fits: fitsFrame, framed, settle,
  };
  window.TOOLKIT = toolkit;

  window.seek = (t) => {
    for (const update of updates) update(t);
  };

  window.ready = async () => {
    // Text is measured to fit it, so every font must be there before anything is laid out: left to
    // itself a font loads only once text uses it, after the measuring.
    await Promise.all([...document.fonts].map((face) => face.load()));
    // Templates may size layouts from the pictures, so load those first.
    scene.sizes = {};
    // Kept decoded, for templates that read a picture's pixels.
    scene.decoded = {};
    for (const [file, url] of Object.entries(scene.images)) {
      const image = new Image();
      image.src = url;
      await image.decode();
      scene.sizes[file] = [image.naturalWidth, image.naturalHeight];
      scene.decoded[file] = image;
    }
    window.TEMPLATES[visual.template](toolkit);
    grain(stage.classList.contains("dark") ? 0.07 : 0.11);
    await Promise.all([...document.images].map((image) => image.decode()));
    window.seek(duration);
    for (const run of fits) run();
    window.seek(0);
  };
})();

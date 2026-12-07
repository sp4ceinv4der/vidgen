// The visual design system's values. Rules for using them: docs/DESIGN_SYSTEM.md.
// Colours, spacing and motion live here only; style.css reads them as CSS variables.
window.DS = (() => {
  const colour = {
    paper: "#efe8da",
    paperDeep: "#ded3bd",
    ink: "#17181c",
    inkSoft: "#5d5a53",
    night: "#0f151e",
    nightSoft: "#1c2735",
    mist: "#aab3bf",
    /** The subject of the story: the key route, bar or word. */
    signal: "#e4492e",
    /** Marker-pen emphasis and key figures on dark backgrounds. */
    highlight: "#f5c33b",
    /** Water. */
    ocean: "#1d4b5c",
    oceanLight: "#7fa9b0",
    land: "#e9dfc6",
    landLine: "#a89878",
    /** Whatever the subject is being compared with. */
    muted: "#8c9199",
  };

  const clamp = (v) => Math.min(1, Math.max(0, v));
  const ease = {
    /** Entrances: arrive fast, settle gently. */
    out: (p) => (p >= 1 ? 1 : 1 - Math.pow(2, -9 * clamp(p))),
    /** Camera moves, lines being drawn: no visible start or stop. */
    inOut: (p) => {
      const x = clamp(p);
      return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    },
    linear: clamp,
  };

  /** Seconds. */
  const time = { enter: 0.7, quick: 0.45, stagger: 0.09, camera: 2.2, draw: 2.8, count: 1.4, swipe: 0.55 };

  return { colour, ease, time, clamp };
})();

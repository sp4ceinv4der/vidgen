/** Shared by the planner and the final review, after casting and missing footage can change the mix. */
export const WORD_CARDS = ["kinetic", "statement", "unfold", "paper", "title", "ledger"];

export const FILM_LIMITS: Record<string, number> = {
  morph: 3, counter: 4, stopmotion: 4, sketch: 6, flow: 5, statement: 4, kinetic: 8,
  hall: 2, globe: 3, clipping: 5, outline: 10, conduit: 5, units: 3, ledger: 5,
};

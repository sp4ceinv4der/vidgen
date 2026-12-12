// The template registry: what animations exist and which parameters each accepts.
// Visual logic lives in ./web/templates/<id>.js and follows docs/DESIGN_SYSTEM.md.
// Templates hold no documentary content.
import { z } from "zod";

/** Bump when the design system changes how existing parameters look. */
export const DESIGN_VERSION = 3;

const text = z.string().trim().min(1);
/** Index of the narration sentence at whose start something happens. */
const cue = z.number().int().nonnegative();
const unit = z.number().min(0).max(1);
const lonLat = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);

/** An image under content/images or from the media library, with the credit it must be shown with. */
const image = z.object({
  file: z
    .string()
    .regex(/^(?:content\/images\/(?:[a-z0-9][a-z0-9-]*\/)*[a-z0-9][a-z0-9-]*|media\/[a-f0-9]{64})\.(?:jpg|png)$/),
  credit: text,
});

/** A picture cut into a card: a library picture, or one frame of library footage. */
const still = z
  .object({
    file: z.string().regex(/^(?:content\/images\/(?:[a-z0-9-]+\/)*[a-z0-9-]+\.(?:jpg|png)|media\/[a-f0-9]{64}\.(?:jpg|png|mp4|mov|webm))$/),
    credit: text,
    /** A subject lifted from its background: drawn as a figure with a yellow edge. */
    cutout: z.boolean().optional(),
  })
  .optional();

/** The newspaper page behind a card: the documentary's own title, chapter and narration. */
const press = z.object({ masthead: text, section: text.optional(), copy: text.max(4000).optional() }).optional();

/** Where to look in an image (0 to 1) and how close. */
const framing = z.object({ x: unit, y: unit, zoom: z.number().min(1).max(5), cue: cue.optional(), seconds: z.number().positive().optional() });


/** Where a label sits on the frame. Chosen by the system so it stays off the subject. */
const corner = z.enum(["top-left", "top-right", "bottom-left", "bottom-right"]);

/** Overlays sit on top of footage on a transparent frame: a label, one figure, or a line round an object. */
const calloutParams = z.object({
  /** Where we are: a place, a year, a step. */
  kicker: text.max(30).optional(),
  /** The thing on screen: a name, place or term. */
  title: text.max(52),
  sub: text.max(70).optional(),
  corner: corner.optional(),
  cue: cue.optional(),
});
const statParams = z.object({
  kicker: text.max(30).optional(),
  /** One figure the narration states, as it is spoken: "176 TWh". */
  figure: text.max(14),
  caption: text.max(70),
  corner: corner.optional(),
  cue: cue.optional(),
});
/** An orange line drawn round the one object in the footage, with an optional label. */
const traceParams = z.object({
  /** The object's edge, across the frame from 0 to 1. Found by the system, never written by the model. */
  outline: z.array(z.tuple([unit, unit])).min(8).max(300),
  kicker: text.max(30).optional(),
  title: text.max(52).optional(),
  sub: text.max(70).optional(),
  corner: corner.optional(),
  cue: cue.optional(),
});
/** Points at the one object in view: a yellow fill over its shape, a red ring, an arrow, or a pulsing marker. */
const markParams = z.object({
  style: z.enum(["highlight", "ring", "arrow", "pulse"]),
  /** The object's edge and its bounding box, across the frame from 0 to 1. Found by the system. */
  outline: z.array(z.tuple([unit, unit])).min(8).max(300),
  box: z.tuple([unit, unit, unit, unit]),
  kicker: text.max(30).optional(),
  title: text.max(52).optional(),
  sub: text.max(70).optional(),
  corner: corner.optional(),
  cue: cue.optional(),
});
/** A company's logo on a card, framed by hand in a colour taken from the logo. */
const logoParams = z.object({
  picture: z.object({ file: z.string().regex(/^(?:content\/images\/(?:[a-z0-9-]+\/)*[a-z0-9-]+\.(?:jpg|png)|media\/[a-f0-9]{64}\.(?:jpg|png))$/), credit: text }),
  /** The company, as the narration names it. */
  name: text.max(40).optional(),
  kicker: text.max(30).optional(),
  /** Colour of the frame: the logo's own main colour, or orange when it has none. */
  frame: z.string().regex(/^#[0-9a-f]{6}$/i).default("#ff8a1f"),
  corner: corner.optional(),
  cue: cue.optional(),
});
const overlay = z.discriminatedUnion("template", [
  calloutParams.extend({ template: z.literal("callout") }),
  statParams.extend({ template: z.literal("stat") }),
  traceParams.extend({ template: z.literal("trace") }),
  markParams.extend({ template: z.literal("mark") }),
  logoParams.extend({ template: z.literal("logo") }),
]);

export const OVERLAYS = ["callout", "stat", "trace", "mark", "logo"] as const;

export interface TemplateDefinition {
  /** Bump on any intentional visual change. Source edits also invalidate cached renders. */
  version: number;
  description: string;
  tags: string[];
  params: z.ZodObject;
}

export const TEMPLATES = {
  title: {
    version: 2,
    description: "Cover or closing card over a photograph, with marker-pen emphasis",
    tags: ["text", "title", "image"],
    params: z.object({
      kicker: text.optional(),
      title: text,
      highlight: text.optional(),
      subtitle: text.optional(),
      image: image.optional(),
      footnotes: z.array(text).optional(),
      cue: cue.optional(),
      press,
    }),
  },
  photo: {
    version: 1,
    description: "Photographs and documents revealed in turn, with large dates and captions",
    tags: ["image", "archive", "document"],
    params: z.object({
      slides: z
        .array(
          z.object({
            image,
            cue: cue.optional(),
            /** full: image fills the frame. print: mounted beside the text, for portraits and documents. */
            layout: z.enum(["full", "print"]),
            kicker: text.optional(),
            /** The date in large type; left out for a photograph of the present, which has none worth showing. */
            year: text.optional(),
            caption: text,
            camera: z.array(framing).optional(),
          }),
        )
        .min(1)
        .max(4),
    }),
  },
  map: {
    version: 2,
    description: "Globe with camera moves, highlighted countries, curved sea routes and moving ships",
    tags: ["map", "geography", "route", "zoom"],
    params: z.object({
      kicker: text.optional(),
      heading: text,
      /** zoom 1 shows the whole globe 940 pixels across. */
      camera: z
        .array(z.object({ center: lonLat, zoom: z.number().min(0.5).max(150), cue: cue.optional(), seconds: z.number().positive().optional() }))
        .min(1),
      /**
       * Where the previous map ended. When set, this map glides on from there instead of opening
       * on the whole globe, so neighbouring maps read as one continuous camera.
       */
      from: z.object({ center: lonLat, zoom: z.number().min(0.5).max(150) }).optional(),
      /** Colours of the map. Left out, it is the cream paper look. */
      look: z.enum(["paper", "dusk", "blueprint", "ink", "coral"]).optional(),
      /** A globe, or a flat map for coasts, deltas and routes along a coast. Left out, a globe. */
      projection: z.enum(["globe", "flat"]).optional(),
      /**
       * How the camera arrives. globe: from the whole globe. pullback: starts tight on the place and
       * widens. push: starts wide and closes in. drift: no arrival, a slow sideways drift. Left out, globe.
       */
      opening: z.enum(["globe", "pullback", "push", "drift"]).optional(),
      /** Markings on the map besides places and routes. */
      marks: z
        .array(
          z.object({
            /** pulse: rings spreading from a point. area: a circle of the given radius. badge: a figure beside a point. measure: a line between two points with its length. */
            kind: z.enum(["pulse", "area", "badge", "measure"]),
            at: lonLat,
            cue,
            label: text.optional(),
            to: lonLat.optional(),
            radiusKm: z.number().positive().max(5000).optional(),
            tone: z.enum(["signal", "muted", "water"]).default("signal"),
          }),
        )
        .max(8)
        .default([]),
      /** Use 10m coastlines for close-ups. */
      detail: z.enum(["50m", "10m"]).default("50m"),
      countries: z.array(z.object({ name: text, cue, label: text.optional(), labelAt: lonLat.optional() })).default([]),
      seas: z.array(z.object({ label: text, at: lonLat })).default([]),
      routes: z
        .array(
          z.object({
            label: text.optional(),
            tone: z.enum(["signal", "muted", "water"]),
            cue,
            seconds: z.number().positive().default(3),
            ship: z.boolean().default(false),
            /** Where along the route its label sits. */
            tagAt: unit.default(0.5),
            /** Waypoints the curve passes through, in order. */
            points: z.array(lonLat).min(2),
          }),
        )
        .default([]),
      places: z.array(z.object({ label: text, at: lonLat, cue, side: z.enum(["left", "right"]).default("right") })).default([]),
      stat: z.object({ value: z.number(), prefix: text.optional(), unit: text.optional(), label: text, cue }).optional(),
      /** A row of cells lighting one by one, such as days passing. */
      strip: z.object({ labels: z.array(text).min(2).max(7), caption: text, cue, seconds: z.number().positive() }).optional(),
      /** A ship turned across a waterway. */
      blockage: z.object({ at: lonLat, bearing: z.number(), cue }).optional(),
      source: text.optional(),
      /** Where a route is expected to touch land: ports and canals. Used by the route check only. */
      routeAllowances: z.array(z.object({ at: lonLat, km: z.number().positive().max(200) })).default([]),
    }),
  },
  timeline: {
    version: 2,
    description: "Large year over a to-scale axis, with an optional shaded period",
    tags: ["timeline", "history"],
    params: z.object({
      kicker: text.optional(),
      heading: text,
      from: z.number().int(),
      to: z.number().int(),
      events: z.array(z.object({ year: z.number().int(), title: text, label: text, cue })).min(1).max(6),
      period: z.object({ from: z.number().int(), to: z.number().int(), label: text, cue }).optional(),
      press,
    }),
  },
  bars: {
    version: 2,
    description: "Bar chart with counting values",
    tags: ["chart", "data"],
    params: z.object({
      kicker: text.optional(),
      heading: text,
      unit: text,
      source: text.optional(),
      press,
      bars: z
        .array(z.object({ label: text, value: z.number().positive(), cue, highlight: z.boolean().default(false) }))
        .min(2)
        .max(6),
    }),
  },
  compare: {
    version: 1,
    description: "Two quantities drawn as fields of ships, one icon per unit",
    tags: ["chart", "comparison", "data"],
    params: z.object({
      kicker: text.optional(),
      heading: text,
      unit: text,
      source: text.optional(),
      sides: z.array(z.object({ label: text, value: z.number().int().min(1).max(150), cue })).length(2),
    }),
  },
  line: {
    version: 1,
    description: "Line chart drawn left to right, linear or logarithmic, with annotated moments",
    tags: ["chart", "data", "growth"],
    params: z.object({
      kicker: text.optional(),
      heading: text,
      unit: text,
      source: text.optional(),
      /** linear shows the true shape of growth; log makes each ×10 an equal step; morph bends one into the other at morphCue. */
      scale: z.enum(["linear", "log", "morph"]).default("linear"),
      morphCue: cue.optional(),
      press,
      points: z.array(z.object({ x: z.number(), value: z.number().positive() })).min(3).max(60),
      notes: z.array(z.object({ x: z.number(), label: text, cue })).max(4).default([]),
    }),
  },
  race: {
    version: 1,
    description: "Bar chart race: ranked bars that overtake each other as the years pass",
    tags: ["chart", "data", "ranking"],
    params: z.object({
      kicker: text.optional(),
      heading: text,
      unit: text,
      source: text.optional(),
      press,
      steps: z
        .array(z.object({ label: text, cue, values: z.array(z.object({ name: text, value: z.number().min(0) })).min(2).max(10) }))
        .min(2)
        .max(12),
    }),
  },
  network: {
    version: 1,
    description: "A network of dots that grows from a few nodes to thousands, with a counting total",
    tags: ["growth", "data", "internet"],
    params: z.object({
      kicker: text.optional(),
      heading: text,
      source: text.optional(),
      press,
      stages: z.array(z.object({ label: text, value: z.number().positive(), cue })).min(2).max(6),
    }),
  },
  globe: {
    version: 1,
    description: "Rotating night globe that turns to each place and draws connections between them",
    tags: ["map", "globe", "internet"],
    params: z.object({
      kicker: text.optional(),
      heading: text,
      source: text.optional(),
      press,
      places: z.array(z.object({ label: text, lon: z.number().min(-180).max(180), lat: z.number().min(-90).max(90), cue })).min(2).max(8),
      links: z.array(z.object({ from: z.number().int().min(0), to: z.number().int().min(0) })).max(10).default([]),
    }),
  },
  search: {
    version: 1,
    description: "A generic search box typing a query, then ranked results appear",
    tags: ["mockup", "internet"],
    params: z.object({
      kicker: text.optional(),
      source: text.optional(),
      press,
      query: text.max(80),
      results: z
        .array(z.object({ site: text, title: text.max(70), snippet: text.max(110), cue: cue.optional(), highlight: z.boolean().default(false) }))
        .min(2)
        .max(5),
    }),
  },
  portrait: {
    version: 1,
    description: "A real portrait with an emotion drawn on it: lamp for an idea, question marks for confusion, alarm, doubt, anger, greed",
    tags: ["portrait", "person", "emotion"],
    params: z.object({
      kicker: text.optional(),
      /** The person's name, on a label under the words. */
      name: text.optional(),
      lines: z.array(z.object({ text, cue: cue.optional(), highlight: text.optional() })).max(2).default([]),
      picture: image.extend({ cutout: z.boolean().optional() }),
      mood: z.enum(["idea", "confusion", "shock", "thinking", "anger", "money"]),
      /** When the sentence that shows the emotion starts. */
      cue: cue.optional(),
      /** Top of the head, as a share of the picture, if it is not where a portrait usually has it. */
      head: z.object({ x: unit, y: unit }).optional(),
      press,
    }),
  },
  place: {
    version: 1,
    description: "A photograph of a place: the camera moves in on one spot, a target closes round it, a pin drops with a name",
    tags: ["place", "photo", "map"],
    params: z.object({
      kicker: text.optional(),
      /** The name of the place, on the tag. */
      label: text,
      sub: text.optional(),
      picture: image,
      /** The spot to move in on, as a share of the picture. */
      focus: z.object({ x: unit, y: unit }),
      zoom: z.number().min(1.2).max(4).default(2),
      cue: cue.optional(),
    }),
  },
  artifact: {
    version: 1,
    description: "A period computer or device as a halftone print on crumpled graph paper: marker-strip headline, coloured block, typed specifications",
    tags: ["object", "history", "computer"],
    params: z.object({
      kicker: text.optional(),
      /** One to three marker strips, one per line. */
      lines: z.array(text.max(28)).min(1).max(3),
      year: text.max(10).optional(),
      /** The object; cutout true when the picture is the object on nothing (a transparent PNG). */
      picture: image.extend({ cutout: z.boolean().optional() }),
      block: z.enum(["blue", "yellow", "coral", "green"]).default("blue"),
      /** Short lines typed out under the headline: processor, memory, size. Only verified facts. */
      specs: z.array(z.object({ text: text.max(48), cue })).max(4).default([]),
      /** When the object arrives. */
      cue: cue.optional(),
      /** Seconds, if the object should arrive at a fixed time instead of a cue. */
      start: z.number().min(0).optional(),
    }),
  },
  unfold: {
    version: 1,
    description: "A crumpled ball of paper drops on a desk and opens out into a sheet, with the text printed on it warping as the folds flatten",
    tags: ["paper", "text", "reveal"],
    params: z.object({
      kicker: text.optional(),
      /** One to three marker strips, one per line. */
      lines: z.array(text.max(28)).min(1).max(3),
      year: text.max(10).optional(),
      /** Short lines under the headline. */
      body: z.array(text.max(52)).max(3).default([]),
      /** When the ball starts to open: a sentence of the narration. */
      cue: cue.optional(),
      /** Seconds, if it should open at a fixed time instead. */
      start: z.number().min(0).optional(),
    }),
  },
  counter: {
    version: 1,
    description: "One large number counting up beside a field of units",
    tags: ["counter", "data"],
    params: z.object({
      kicker: text,
      prefix: text.optional(),
      value: z.number().positive(),
      label: text,
      /** How much each icon stands for. */
      perIcon: z.number().positive(),
      iconLabel: text,
      /** What each icon is: a person, a computer, a ship (the default) or a plain dot. */
      icon: z.enum(["ship", "person", "computer", "dot"]).default("ship"),
      cue: cue.optional(),
      source: text.optional(),
    }),
  },
  section: {
    version: 2,
    description: "Side views comparing a canal with locks to one at a single level",
    tags: ["diagram", "explainer", "comparison"],
    params: z.object({
      kicker: text.optional(),
      heading: text,
      highlight: text.optional(),
      lockLabel: text,
      levelLabel: text,
      startLabel: text,
      endLabel: text,
      cue,
      note: text,
    }),
  },
  kinetic: {
    version: 1,
    description: "A sentence set in large type, word by word",
    tags: ["text", "typography"],
    params: z.object({
      kicker: text.optional(),
      lines: z.array(z.object({ text, cue: cue.optional(), highlight: text.optional() })).min(1).max(3),
      /** narrows: two banks closing on a gap, for bottlenecks and limits. */
      motif: z.enum(["none", "narrows"]).default("none"),
      picture: still,
      press,
    }),
  },
  statement: {
    version: 2,
    description: "Headline beside one large figure, with supporting points",
    tags: ["text", "counter"],
    params: z.object({
      kicker: text,
      headline: text,
      figure: z.object({ value: text, label: text, cue }),
      details: z.array(z.object({ text, cue })).max(3),
      press,
    }),
  },
  outro: {
    version: 1,
    description: "The closing card: the documentary's title, held while the video ends",
    tags: ["text", "ending"],
    params: z.object({ kicker: text.optional(), title: text, note: text.optional(), picture: still, press }),
  },
  callout: {
    version: 1,
    description: "Overlay on footage: a torn label with a kicker, a name and a line under it",
    tags: ["overlay", "label", "footage"],
    params: calloutParams,
  },
  stat: {
    version: 1,
    description: "Overlay on footage: one large figure on a torn scrap, with a caption",
    tags: ["overlay", "figure", "footage"],
    params: statParams,
  },
  trace: {
    version: 1,
    description: "Overlay on footage: an orange hand-drawn line round the one object in view",
    tags: ["overlay", "outline", "footage"],
    params: traceParams,
  },
  mark: {
    version: 1,
    description: "Overlay on footage: yellow fill, red ring, arrow or pulsing marker on the one object in view",
    tags: ["overlay", "marker", "footage"],
    params: markParams,
  },
  logo: {
    version: 1,
    description: "Overlay on footage: a company's logo on a card with a hand-drawn frame in the logo's colour",
    tags: ["overlay", "logo", "footage"],
    params: logoParams,
  },
  brand: {
    version: 1,
    description: "A company's logo, large on a paper page and framed by hand in the logo's colour: for the moment the narration names a company",
    tags: ["logo", "company", "brand"],
    params: logoParams.omit({ corner: true }).extend({
      /** The company, as the narration names it. */
      name: text.max(40),
      /** One line under the name: what the company did, from the facts. */
      sub: text.max(70).optional(),
      /** The name on a strip under the card: only for a logo that does not spell it (an icon). */
      showName: z.boolean().default(false),
      /** A white logo needs a dark card. */
      card: z.enum(["light", "dark"]).default("light"),
      press,
    }),
  },
  /** Not drawn by a web template: footage is conformed with FFmpeg (see render/clip.ts). */
  clip: {
    version: 1,
    description: "Footage from the media library, cropped to the frame and fitted to the narration",
    tags: ["footage", "video"],
    params: z.object({
      source: z.string().regex(/^media\/[a-f0-9]{64}\.(?:mp4|mov|webm)$/),
      /** Taken from the media record when production starts. */
      credit: text.optional(),
      label: text.optional(),
      /** Seconds into the footage at which to begin. */
      start: z.number().nonnegative().default(0),
      /** Seconds into the footage at which to stop, to leave out what follows (a gesture that turns into another). */
      end: z.number().positive().optional(),
      /** The point to keep in view when cropping, from 0 to 1. */
      focus: z.object({ x: unit, y: unit }).default({ x: 0.5, y: 0.5 }),
      /** An animation drawn on a transparent frame over the footage. */
      overlay: overlay.optional(),
    }),
  },
} satisfies Record<string, TemplateDefinition>;

export type TemplateId = keyof typeof TEMPLATES;
export type Overlay = z.infer<typeof overlay>;

type VisualOf<Id extends TemplateId> = { template: Id } & z.infer<(typeof TEMPLATES)[Id]["params"]>;
export type Visual = { [Id in TemplateId]: VisualOf<Id> }[TemplateId];

const variants = (Object.keys(TEMPLATES) as TemplateId[]).map((id) =>
  (TEMPLATES[id].params as z.ZodObject).extend({ template: z.literal(id) }),
);

export const visualSchema = z.discriminatedUnion(
  "template",
  variants as [(typeof variants)[number], ...(typeof variants)[number][]],
) as unknown as z.ZodType<Visual>;

function collect(value: unknown, key: string): unknown[] {
  if (Array.isArray(value)) return value.flatMap((child) => collect(child, key));
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([k, child]) => (k === key ? [child] : collect(child, key)));
}

/** Every sentence index the parameters refer to. */
export const cuesIn = (value: unknown) => collect(value, "cue") as number[];

/** Every image file the parameters refer to. */
export const imagesIn = (value: unknown) => [...new Set(collect(value, "file") as string[])].sort();

// The template registry: what animations exist and which parameters each accepts.
// Visual logic lives in ./web/templates/<id>.js and follows docs/DESIGN_SYSTEM.md.
// Templates hold no documentary content.
import { z } from "zod";

/** Bump when the design system changes how existing parameters look. */
export const DESIGN_VERSION = 4;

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

/**
 * A moving cut-out: the picture is a sprite sheet cut from footage (src/media/motion.ts), its
 * frames laid out left to right and top to bottom, played at their own rate. pace: how fast the
 * subject travelled in the footage, in its own heights a second.
 */
const motion = z
  .object({
    frames: z.number().int().min(2).max(120),
    columns: z.number().int().min(1).max(64),
    rate: z.number().min(4).max(30).default(12),
    pace: z.number().min(0).max(5).optional(),
  })
  .optional();

/** The newspaper page behind a card: the documentary's own title, chapter and narration. */
const press = z.object({ masthead: text, section: text.optional(), copy: text.max(4000).optional() }).optional();

/** Where to look in an image (0 to 1) and how close. */
const framing = z.object({ x: unit, y: unit, zoom: z.number().min(1).max(5), cue: cue.optional(), seconds: z.number().positive().optional() });


/** Pictograms drawn by the diagram templates, from src/render/web/icons.js. */
export const ICONS = [
  "cloud", "building", "datacentre", "server", "database", "phone", "laptop", "chip", "globe", "tower", "satellite", "cable",
  "factory", "house", "ship", "truck", "person", "people", "coins", "lightning", "battery", "drop", "fan", "document", "lock",
  "tree", "sun",
] as const;
const icon = z.enum(ICONS);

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
/**
 * Any other animation, shown as a card over the footage: the animation is drawn as it would be on
 * its own and then scaled down onto a transparent frame, so the footage shows round it.
 */
const insetParams = z.object({
  /** The animation's own parameters, checked against its template when it is chosen. */
  visual: z.record(z.string(), z.unknown()),
  scale: z.number().min(0.4).max(0.9).default(0.62),
  /** Seconds into the scene at which the card arrives; before that the footage plays alone. */
  start: z.number().min(0).max(300).default(0),
});
const overlay = z.discriminatedUnion("template", [
  insetParams.extend({ template: z.literal("inset") }),
  calloutParams.extend({ template: z.literal("callout") }),
  statParams.extend({ template: z.literal("stat") }),
  traceParams.extend({ template: z.literal("trace") }),
  markParams.extend({ template: z.literal("mark") }),
  logoParams.extend({ template: z.literal("logo") }),
]);

/** Every animation that can be drawn over footage, including a card holding any other animation. */
export const overlaySchema = overlay;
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
    version: 3,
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
      /**
       * A whole-Earth relief picture (equirectangular, longitude -180 to 180) drawn in place of the
       * flat land and sea colours on wide views; it fades out on close-ups, where it would blur.
       */
      relief: still,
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
    version: 3,
    description: "Rotating night globe that turns to each place and draws connections between them, optionally in shaded relief; a link can be a flight: an airliner flies a raised arc above the globe, which turns beneath it",
    tags: ["map", "globe", "internet", "planes"],
    params: z.object({
      kicker: text.optional(),
      heading: text,
      source: text.optional(),
      press,
      places: z.array(z.object({ label: text, lon: z.number().min(-180).max(180), lat: z.number().min(-90).max(90), cue })).min(2).max(8),
      /**
       * Connections. With fly, an airliner takes off from "from" as "to" is named and flies there
       * above the globe (for "seconds", or a time that grows with the distance), the camera
       * following it.
       */
      links: z
        .array(z.object({ from: z.number().int().min(0), to: z.number().int().min(0), fly: z.boolean().default(false), seconds: z.number().min(1.5).max(10).optional() }))
        .max(10)
        .default([]),
      /** Degrees a second the globe keeps turning on its own, for a slow drift. */
      spin: z.number().min(-6).max(6).default(0),
      /** A whole-Earth relief picture (equirectangular), painted on the globe with day and night sides. */
      relief: still,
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
  clipping: {
    version: 1,
    description: "A news clipping, report page or official statement lying on the desk: the camera moves down it while a yellow highlighter sweeps over the key lines on their cues, with the source and date",
    tags: ["document", "quote", "text", "highlighter", "news"],
    params: z.object({
      kicker: text.max(30).optional(),
      /** What the document is, as the narration names it: "Official statement", "Court filing", "Company report". Never a real outlet's name. */
      source: text.max(60),
      date: text.max(30).optional(),
      headline: text.max(100),
      /** The document's own words, set in type: only what the script quotes or reports. */
      paragraphs: z.array(text.max(500)).min(1).max(4),
      /** Phrases inside the paragraphs, written exactly as they are there, highlighted when the sentence is spoken. */
      marks: z.array(z.object({ text: text.max(140), cue })).min(1).max(5),
    }),
  },
  outline: {
    version: 1,
    description: "A real photograph with a hand-drawn marker outline round its subject and a label on a leader line, and up to two more callouts on cues",
    tags: ["photo", "outline", "label", "annotation", "object"],
    params: z.object({
      kicker: text.max(30).optional(),
      /** The subject's name, on the main label. */
      label: text.max(40),
      sub: text.max(70).optional(),
      picture: image,
      /** The subject's edge across the picture from 0 to 1, found by the system; without it a loose loop is drawn round "box". */
      outline: z.array(z.tuple([unit, unit])).max(300).default([]),
      /** The subject's bounding box as a share of the picture: left, top, right, bottom. */
      box: z.tuple([unit, unit, unit, unit]).default([0.3, 0.25, 0.7, 0.75]),
      /** Further points of interest: a short label on a leader line to a spot in the picture. */
      callouts: z.array(z.object({ label: text.max(36), at: z.object({ x: unit, y: unit }), cue })).max(2).default([]),
      /** When the outline is drawn. */
      cue: cue.optional(),
    }),
  },
  artifact: {
    version: 1,
    description: "A period computer or device as a halftone print on crumpled paper: marker-strip headline, coloured block, typed specifications",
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
    version: 2,
    description: "A crumpled ball of paper is tossed onto a desk in 3D and opens out in stages into a sheet, with the text printed on it warping as the creases flatten",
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
  paper: {
    version: 1,
    description: "Paper moving on a desk in 3D to reveal a page of text: a folded letter opens out, a cover sheet tears in two, or a cover page turns over",
    tags: ["paper", "text", "reveal", "3d"],
    params: z.object({
      /** fold: a letter in three opens out. tear: a cover sheet is torn in two. flip: a cover page turns over. */
      motion: z.enum(["fold", "tear", "flip"]),
      kicker: text.max(30).optional(),
      /** One to three marker strips on the page, one per line. */
      lines: z.array(text.max(28)).min(1).max(3),
      year: text.max(10).optional(),
      body: z.array(text.max(52)).max(3).default([]),
      /** Words on the cover sheet that is torn or turned: a question the page answers. Left out, the cover is blank. */
      cover: z.object({ kicker: text.max(30).optional(), lines: z.array(text.max(28)).min(1).max(2) }).optional(),
      /** When the motion starts: a sentence of the narration. */
      cue: cue.optional(),
      /** Seconds, if it should start at a fixed time instead. */
      start: z.number().min(0).optional(),
    }),
  },
  stopmotion: {
    version: 5,
    description: "Cut-out paper animation frame by frame: paper puppets walk, run, wave, point, cheer, shrug or hold up a sign; cars, buses, fuel trucks and bicycles pass; airliners taxi, stand or fly with a paper contrail; photo cut-outs, still or moving (cut from footage), walk, drive, fly, wave or pop in, alone or as a crowd with placards, over a drawn street, square, airport or sky, or a photograph printed in duotone",
    tags: ["collage", "people", "street", "stop-motion", "cut-out", "airport", "planes"],
    params: z.object({
      kicker: text.optional(),
      heading: text.optional(),
      highlight: text.optional(),
      /** A line set like a subtitle over the scene. */
      caption: text.max(60).optional(),
      /** A library photograph behind the cast, printed as a two-ink duotone. Left out, a drawn setting. */
      picture: still,
      /** Track past a terminal window, with a separate camera displacement for each depth. */
      windowTrack: z.enum(["left", "right"]).optional(),
      /**
       * The drawn setting without a photograph: a street, a civic square before a domed hall, an
       * airport's apron before its terminal and tower, or open sky with clouds drifting past.
       */
      setting: z.enum(["street", "square", "airport", "sky"]).default("street"),
      /** Under a photograph, what the cast stands on: a road, an apron, a terminal floor, or nothing (a sky). */
      ground: z.enum(["road", "tarmac", "floor", "none"]).default("road"),
      /** The duotone's inks; natural keeps the photograph's own colours (a real sky). */
      tone: z.enum(["blue", "red", "sepia", "green", "natural"]).default("blue"),
      /**
       * Library cut-outs of real clouds drifting across, the far ones slowly behind the cast and
       * the near ones faster in front. In the sky setting they replace the drawn clouds.
       */
      clouds: z.array(still.unwrap()).max(6).default([]),
      /** twos: 12 poses a second. threes: 8, choppier. */
      rate: z.enum(["twos", "threes"]).default("twos"),
      actors: z
        .array(
          z.object({
            /**
             * picture: a library cut-out (a picture with cutout: true). placard: a sign on a stick,
             * raised from a crowd. truck: a fuel truck. plane: an airliner.
             */
            kind: z.enum(["person", "car", "bus", "truck", "bicycle", "plane", "picture", "placard"]),
            /**
             * Left out: walk for people, fly for planes, drive for vehicles, pop for pictures. A plane
             * that drives taxis; one that stands waits at its stand.
             */
            action: z.enum(["walk", "run", "stand", "wave", "point", "cheer", "shrug", "sign", "megaphone", "drive", "fly", "pop", "bob", "pump"]).optional(),
            /** How high a flier starts: 0 on its lane (on the ground), 1 at the top of the frame. */
            altitude: unit.optional(),
            /** How much higher (or, below 0, lower) a flier ends: a take-off climbs from altitude 0. */
            climb: z.number().min(-1).max(1).optional(),
            /** A flier's dashed paper contrail; on unless false. */
            trail: z.boolean().optional(),
            picture: still,
            /** Silhouette uses only the alpha of a photographic cut-out, hiding all livery. */
            print: z.enum(["colour", "mono", "duotone", "silhouette"]).optional(),
            /** A picture's height in pixels on the front lane. */
            height: z.number().min(80).max(1000).optional(),
            /** Mirror a picture, so a car photographed facing left can drive right. */
            flip: z.boolean().optional(),
            /** The picture is a moving cut-out's sprite sheet: real movement from footage. */
            motion,
            /** Words on the placard of a person whose action is sign. */
            sign: text.max(32).optional(),
            /** Depth: back is small and far, front is large and near. */
            lane: z.enum(["back", "middle", "front"]).optional(),
            /** Across the frame, 0 just off the left edge and 1 just off the right. With from and to it travels. */
            from: unit.optional(),
            to: unit.optional(),
            /** Where it stands, when it does not travel: 0 at the left edge of the frame, 1 at the right. */
            at: unit.optional(),
            facing: z.enum(["left", "right"]).optional(),
            /** How long the journey takes. Left out, a natural pace. */
            seconds: z.number().positive().max(30).optional(),
            cue: cue.optional(),
            colour: z.enum(["signal", "navy", "ochre", "teal", "ink", "cream"]).optional(),
          }),
        )
        .max(8)
        .default([]),
      /**
       * Many drawn people in rows behind the actors: marching from "from" to "to" together, or
       * standing and cheering. About one in three holds a placard with one of the signs.
       */
      crowd: z
        .object({
          count: z.number().int().min(3).max(40),
          /** march: across the frame. stand: in place, bobbing. away: walking away towards the backdrop. */
          action: z.enum(["march", "stand", "away"]).default("stand"),
          /** Library cut-outs of people to build the crowd from, each used once (so as many people as pictures); left out, drawn puppets. */
          pictures: z.array(still.unwrap().extend({ motion, /** The way a person photographed from the side faces; marching turns them to where they go. */ faces: z.enum(["left", "right"]).optional() })).max(12).default([]),
          print: z.enum(["colour", "mono", "duotone"]).default("mono"),
          signs: z.array(text.max(32)).max(6).default([]),
          from: unit.optional(),
          to: unit.optional(),
          seconds: z.number().positive().max(30).optional(),
          cue: cue.optional(),
        })
        .optional(),
      source: text.optional(),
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
    version: 3,
    description: "Side views comparing a canal whose locks fill and drain to one cut at a single level",
    tags: ["diagram", "explainer", "comparison"],
    params: z.object({
      kicker: text.optional(),
      heading: text,
      highlight: text.optional(),
      lockLabel: text,
      levelLabel: text,
      startLabel: text,
      endLabel: text,
      /** A name for the dashed sea-level line in the upper drawing. */
      seaLabel: text.optional(),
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
  cutaway: {
    version: 1,
    description: "An exploded paper model of network equipment with three labelled layers",
    tags: ["diagram", "equipment", "infrastructure"],
    params: z.object({
      cover: text.max(24),
      board: text.max(24),
      ports: text.max(24),
      /** When to start lifting the case. */
      cue: cue.optional(),
    }),
  },
  relay: {
    version: 1,
    description: "Conceptual data flow from one source through a relay to multiple receivers",
    tags: ["diagram", "network", "signal"],
    params: z.object({
      sender: text.max(22),
      hub: text.max(22),
      receivers: z.array(z.object({
        label: text.max(22),
        device: z.enum(["display", "phone", "desk"]),
      })).min(2).max(3),
      /** Launch of the first message. */
      cue: cue.optional(),
    }),
  },
  conduit: {
    version: 1,
    description: "A cutaway of moving signals or fluid through a junction. A bottleneck, splice or branching path changes on a cue. Illustrative only.",
    tags: ["diagram", "system"],
    params: z.object({
      heading: text.max(48), left: text.max(25), right: text.max(25),
      before: text.max(62), after: text.max(62), cue: cue.optional(),
      mode: z.enum(["branch", "splice", "bottleneck"]),
      look: z.enum(["night", "paper"]).default("night"),
      source: text.max(90),
    }),
  },
  units: {
    version: 1,
    description: "An exact count or part of a whole. Each tile represents one unit. Supply verified whole numbers and a source.",
    tags: ["chart", "scale"],
    params: z.object({
      heading: text.max(44), label: text.max(34), source: text.max(90),
      total: z.number().int().min(2).max(1200), selected: z.number().int().min(1).max(1200).optional(),
      caption: text.max(78), cue: cue.optional(),
    }).refine((v) => (v.selected ?? 0) <= v.total, "Selected count exceeds total"),
  },
  ledger: {
    version: 1,
    description: "Two to four paired labels and facts, revealed on cues. Use a split-flap board for schedules or a ruled page for evidence and open questions.",
    tags: ["comparison", "evidence"],
    params: z.object({
      heading: text.max(48), source: text.max(90),
      look: z.enum(["board", "paper"]),
      rows: z.array(z.object({ label: text.max(24), detail: text.max(48), cue: cue.optional() })).min(2).max(4),
    }),
  },
  morph: {
    version: 1,
    description: "A pictogram is drawn, then turns into another as the headline changes: for a belief corrected, or one thing revealed to be another",
    tags: ["diagram", "reveal", "icon"],
    params: z.object({
      kicker: text.max(40).optional(),
      from: z.object({ icon, heading: text.max(36) }),
      /** cue: the sentence where the turn comes. */
      to: z.object({ icon, heading: text.max(36), highlight: text.optional(), cue }),
      caption: text.max(90).optional(),
      /** Rows of small lights switch on inside the second pictogram: a building or machine at work. */
      lights: z.boolean().default(false),
    }),
  },
  flow: {
    version: 1,
    description: "A route through two to six stops, each a pictogram; a glowing dot travels it and each stop lights up as the dot arrives: how something moves through a system",
    tags: ["diagram", "process", "route"],
    params: z.object({
      kicker: text.max(40).optional(),
      heading: text.max(60),
      /** The dot reaches a stop when narration reaches its cue; stops without one are spaced evenly. */
      stops: z.array(z.object({ label: text.max(26), icon, cue: cue.optional() })).min(2).max(6),
      look: z.enum(["night", "paper"]).default("night"),
      source: text.optional(),
    }),
  },
  sketch: {
    version: 1,
    description: "A hand-drawn diagram: two to five parts in a row joined by arrows, with dots flowing along them: how the parts of a system feed each other",
    tags: ["diagram", "explainer", "hand-drawn"],
    params: z.object({
      kicker: text.max(40).optional(),
      heading: text.max(60),
      parts: z.array(z.object({ label: text.max(22), icon, cue: cue.optional() })).min(2).max(5),
      /** from and to count parts from 0. cold and hot colour air, water or heat; ink is anything else. */
      links: z
        .array(
          z.object({
            from: z.number().int().min(0).max(4),
            to: z.number().int().min(0).max(4),
            label: text.max(22).optional(),
            tone: z.enum(["ink", "cold", "hot"]).default("ink"),
            cue: cue.optional(),
          }),
        )
        .min(1)
        .max(6),
    }),
  },
  hall: {
    version: 1,
    description: "A 3D flight over rows of identical units and down between them, one of which can be picked out with a tag: the scale of a server hall, a container port or a solar farm",
    tags: ["3d", "scale", "place"],
    params: z.object({
      kicker: text.max(40).optional(),
      heading: text.max(60),
      units: z.enum(["racks", "containers", "panels"]).default("racks"),
      /** A label on one unit, from the sentence at cue: "Your photos are somewhere here". */
      tag: text.max(36).optional(),
      cue: cue.optional(),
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
      /** The footage is shorter than the scene: its last frame is held as long as it takes, under an animation that fills the gap. */
      fill: z.boolean().default(false),
    }),
  },
} satisfies Record<string, TemplateDefinition>;

export type TemplateId = keyof typeof TEMPLATES;
export type Overlay = z.infer<typeof overlay>;

type VisualOf<Id extends TemplateId> = { template: Id } & z.infer<(typeof TEMPLATES)[Id]["params"]>;
export type Visual = { [Id in TemplateId]: VisualOf<Id> }[TemplateId];

const variants = (Object.keys(TEMPLATES) as TemplateId[]).map((id) =>
  (TEMPLATES[id].params as z.ZodObject).safeExtend({ template: z.literal(id) }),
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

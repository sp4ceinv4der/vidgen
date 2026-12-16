// Recasts the drawn paper figures of a planned stop-motion scene with library cut-outs the owner
// has cast: people and vehicles cut from photographs and footage, which read far better than
// puppets. The plan says who is there and what they do; this says who plays them. A scene is
// recast whole or not at all, so photographs and puppets never share a shot, and walking is played
// only by cut-outs from footage, whose steps are real.
import type { CastMember, Role, View } from "../media/cast.ts";
import type { Script } from "../production/script.ts";

type Visual = Script["scenes"][number]["visual"];
type StopMotion = Extract<Visual, { template: "stopmotion" }>;
type Actor = StopMotion["actors"][number];
type Crowd = NonNullable<StopMotion["crowd"]>;

const VEHICLES: string[] = ["car", "bus", "bicycle", "truck", "plane"];
const HEIGHT: Record<Role, number> = { walker: 560, bystander: 520, cheering: 560, speaker: 560, car: 300, bus: 420, bicycle: 380, truck: 300, plane: 240 };

/** Who may play a drawn figure doing this, best first. */
function wanted(actor: Actor): { roles: Role[]; moving?: boolean; views: View[] } | undefined {
  if (VEHICLES.includes(actor.kind)) return { roles: [actor.kind as Role], views: ["side"] };
  if (actor.kind !== "person") return undefined;
  const action = actor.action ?? "walk";
  // Someone crossing the frame must have been filmed from the side: footage taken from behind or
  // in front, slid sideways, looks like walking backwards.
  const crossing = actor.from !== undefined && actor.to !== undefined && actor.from !== actor.to;
  if (action === "walk" || action === "run") return { roles: ["walker"], moving: true, views: crossing ? ["side"] : ["side", "away", "toward"] };
  if (action === "megaphone") return { roles: ["speaker"], views: ["toward", "side", "away"] };
  if (action === "cheer" || action === "wave") return { roles: ["cheering"], views: ["toward", "side", "away"] };
  if (action === "stand" || action === "point" || action === "shrug") return { roles: ["bystander", "cheering"], views: ["toward", "side", "away"] };
  return undefined;
}

const ACTION: Partial<Record<string, Actor["action"]>> = { walk: "walk", run: "walk", megaphone: "pump", cheer: "pump", wave: "wave", stand: "bob", point: "bob", shrug: "bob" };

/** The candidates in order of preference, starting at a different one for each scene. */
function choose(members: CastMember[], roles: Role[], views: View[], turn: number, moving?: boolean): CastMember[] {
  const fit = members.filter((m) => roles.includes(m.role) && views.includes(m.view) && (!moving || m.motion));
  const rank = (m: CastMember) => roles.indexOf(m.role) * 10 + views.indexOf(m.view);
  const best = Math.min(...fit.map(rank));
  const top = fit.filter((m) => rank(m) === best);
  const rest = fit.filter((m) => rank(m) !== best);
  const start = top.length ? turn % top.length : 0;
  return [...top.slice(start), ...top.slice(0, start), ...rest];
}

function picture(member: CastMember) {
  return { file: member.file, credit: member.credit, cutout: true };
}

function recastActor(actor: Actor, member: CastMember): Actor {
  const people = !VEHICLES.includes(member.role);
  // A plane keeps what it was doing: flying, taxiing or waiting at its stand.
  const action = people ? ACTION[actor.action ?? "walk"] : member.role === "plane" ? actor.action ?? "fly" : "drive";
  const { colour: _, sign: __, ...rest } = actor;
  return {
    ...rest,
    kind: "picture",
    action,
    picture: picture(member),
    ...(member.motion && { motion: { ...member.motion } }),
    // Pictures are taken to face right (the template turns them to where they go or look).
    flip: member.view === "side" && member.faces === "left",
    height: HEIGHT[member.role],
    print: actor.print === "silhouette" ? "silhouette" : people ? "mono" : "colour",
  };
}

function recastCrowd(crowd: Crowd, members: CastMember[], turn: number): Crowd | undefined {
  const walkers = (views: View[]) => choose(members, ["walker"], views, turn, true);
  const standing = (views: View[]) => choose(members, ["bystander", "cheering"], views, turn);
  if (crowd.action === "stand") {
    const pool = standing(["away", "toward", "side"]);
    if (pool.length < 3) return undefined;
    return { ...crowd, pictures: pool.slice(0, 12).map(picture), print: "mono" };
  }
  // Marching across takes people filmed from the side; failing that, a crowd filmed from behind
  // walks away towards the backdrop instead, still on the move.
  const across = walkers(["side"]);
  if (crowd.action === "march" && across.length >= 2) {
    return { ...crowd, pictures: across.slice(0, 12).map((m) => ({ ...picture(m), motion: { ...m.motion! }, faces: m.faces })), print: "mono" };
  }
  const away = walkers(["away"]);
  if (away.length < 2) return undefined;
  // Footage in the front row, where steps show (the template puts every third picture there);
  // still figures seen from behind fill the rows behind. Nobody appears twice: when one kind
  // runs out, the other takes its places.
  const back = standing(["away"]).map(picture);
  const moving = away.map((m) => ({ ...picture(m), motion: { ...m.motion! } }));
  const rows: Crowd["pictures"] = [];
  while (rows.length < 12 && (back.length || moving.length)) {
    const front = rows.length % 3 === 2;
    rows.push((front ? moving.shift() ?? back.shift() : back.shift() ?? moving.shift())!);
  }
  const { from: _, to: __, ...rest } = crowd;
  return { ...rest, action: "away", pictures: rows, print: "mono" };
}

/** One stop-motion scene recast, or undefined when the cast cannot play all of it. */
export function recast(visual: StopMotion, members: CastMember[], turn: number, lenient = false): StopMotion | undefined {
  if (visual.actors.some((a) => a.kind === "picture" || a.kind === "placard") || visual.crowd?.pictures.length) return undefined;
  // Lenient: whoever the cast cannot play leaves the scene, so no drawn figure stands among photographs.
  const missing = () => (lenient ? "skip" : undefined);
  const crowd = visual.crowd && recastCrowd(visual.crowd, members, turn);
  if (visual.crowd && !crowd && !lenient) return undefined;
  const signs = [...(crowd?.signs ?? [])];
  const used = new Set<string>();
  const actors: Actor[] = [];
  for (const actor of visual.actors) {
    // A drawn protester's placard joins the crowd's placards; without a crowd it has no one to hold it.
    if (actor.kind === "person" && actor.action === "sign") {
      if (!crowd || !actor.sign) {
        if (missing()) continue;
        return undefined;
      }
      if (signs.length < 6 && !signs.includes(actor.sign)) signs.push(actor.sign);
      continue;
    }
    const want = wanted(actor);
    if (!want) {
      if (missing()) continue;
      return undefined;
    }
    // A plane on the ground (taxiing or at its stand) is played only by one photographed on the
    // ground; one in the air prefers a picture taken in flight.
    const flying = actor.kind === "plane" && (actor.action ?? "fly") === "fly";
    const pool = choose(members, want.roles, want.views, turn + actors.length, want.moving)
      .filter((m) => m.role !== "plane" || flying || !m.airborne)
      .sort((a, b) => (flying ? Number(!!b.airborne) - Number(!!a.airborne) : 0));
    const member = pool.find((m) => !used.has(m.file));
    if (member) {
      used.add(member.file);
      actors.push(recastActor(actor, member));
      continue;
    }
    // No one left to walk across: someone standing where the walk would have ended plays the part.
    const walker = actor.kind === "person" && (actor.action ?? "walk") !== "sign" && want.roles.includes("walker");
    const stander = walker && choose(members, ["bystander", "cheering"], ["toward", "side", "away"], turn + actors.length).find((m) => !used.has(m.file));
    if (!stander) {
      if (missing()) continue;
      return undefined;
    }
    used.add(stander.file);
    const { from: _, to: __, ...still } = actor;
    actors.push(recastActor({ ...still, action: "stand", at: Math.min(0.92, Math.max(0.08, actor.to ?? 0.5)) }, stander));
  }
  if (!actors.length && !crowd) return undefined;
  const { crowd: _, ...rest } = visual;
  return { ...rest, actors, ...(crowd && { crowd: { ...crowd, signs } }) };
}

export function castScenes<T extends { visual: Visual }>(scenes: T[], members: CastMember[]): T[] {
  if (!members.length) return scenes;
  let turn = 0;
  return scenes.map((scene) => {
    if (scene.visual.template !== "stopmotion") return scene;
    const visual = recast(scene.visual, members, turn) ?? recast(scene.visual, members, turn, true);
    turn++;
    return visual ? { ...scene, visual } : scene;
  });
}

// Shared by the toolkit reel and the isolated 1440p preview. Prefixes point to
// the same licensed photos as stopmotion-apron and stopmotion-sky-photo.
export function aviationScenes(media: (prefix: string) => { file: string; credit: string }) {
  const cut = (prefix: string) => ({ ...media(prefix), cutout: true });
  return [
    {
      name: "terminal-window", label: "stopmotion · tracking through a terminal", seconds: 8,
      visual: () => ({
        template: "stopmotion", windowTrack: "right", picture: media("cdfa332ef7"), tone: "natural", ground: "tarmac",
        clouds: [cut("2f2652ace6"), cut("ec40137136")],
        actors: [
          { kind: "picture", picture: cut("2acd60ebf8"), print: "silhouette", lane: "middle", height: 352,
            action: "fly", from: 0.32, to: 0.67, altitude: 0.19, climb: 0.4, seconds: 7.8, trail: false },
          { kind: "picture", picture: cut("b342372437"), print: "mono", lane: "front", height: 218,
            action: "stand", at: 0.71 },
        ],
      }),
    },
    {
      name: "cutaway", label: "cutaway · network switch", seconds: 7,
      visual: () => ({ template: "cutaway", cover: "Housing", board: "Circuit board", ports: "Network ports", cue: 0 }),
    },
    {
      name: "relay", label: "relay · a gate change", seconds: 9,
      visual: () => ({
        template: "relay", sender: "Gate desk", hub: "Flight information", cue: 0,
        receivers: [
          { device: "display", label: "Departure board" },
          { device: "desk", label: "Check-in desk" },
          { device: "phone", label: "Passenger app" },
        ],
      }),
    },
  ];
}

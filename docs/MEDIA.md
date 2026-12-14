# Media and AI video

## Media in scenes

Pictures and footage enter a documentary only through the media library
(`documentary-data/library/media/`, table `media`). Files are named by content hash.

```sh
npm run cli -- media add ship.mp4 --origin stock --licence cc0 \
  --credit "Name / Site" --source-url https://... --description "A ship in a canal"
npm run cli -- media list
```

`add` prints the reference a script uses:

```json
{ "template": "clip", "source": "media/<hash>.mp4", "start": 0, "focus": { "x": 0.5, "y": 0.5 } }
{ "file": "media/<hash>.jpg", "credit": "replaced from the record" }
```

The second form goes wherever a template takes an image.

- Licences accepted: `public-domain`, `cc0`, `cc-by`, `pexels`, `pixabay`, `nasa`,
  `no-known-restrictions`, `own`. Anything else,
  including non-commercial, no-derivatives and share-alike terms, is refused. Check each site's
  current terms yourself; the application records what you state, it cannot verify it.
- Credits come from the record, not the script.
- Footage and pictures close to 16:9 fill the frame. Others are shown whole, mounted like a
  print, so nothing is cut off. Footage is muted. It may be slowed to 0.8x and its last frame held
  for 2 s; a scene that needs more fails with advice.
- A footage scene is cached, verified and reviewable like any library animation.

### Moving cut-outs

A subject in library footage (a person walking, a car driving, someone shaking a sign) can be cut
out of every frame, for the `stopmotion` collage:

```sh
npm run cli -- media motion media/<hash>.mp4 --start 2 --seconds 6
```

It keeps 12 frames a second, cuts each with the local cut-out model (about ten seconds a frame on
a laptop CPU), holds the subject still in its cell, and keeps the longest stretch with all of the
subject in the picture, ended where it loops best. The sheet goes into the library with its
source's licence and credit, and a description that records its layout. The command prints what
a `stopmotion` actor (or a crowd picture) takes: `picture` and `motion`. Pictures are taken to face
right, so one facing left needs `flip` (judge by eye: a camera tracking the subject can make it
seem to move the other way, and `pace` then means nothing). Footage shot alongside a moving subject, or
against a plain background, cuts best; crowds come apart and are refused. Look at the sheet before
using it: the model takes whatever looks most like the main subject, and when people cross the
edges of the frame that can be a chair in a doorway. Eight seconds of a walker (the default) is
enough to cross the screen once without the steps repeating; shorter loops show.

### Cast

Cut-outs play the people and vehicles of planned cut-out scenes only once you have looked at
them and said what they show:

```sh
npm run cli -- media cast media/<hash>.png --role walker --view side --faces left
npm run cli -- media cast                      # the cast
npm run cli -- media cast media/<hash>.png --remove
```

Roles: `walker` (footage only: a still photograph does not walk), `bystander`, `cheering`,
`speaker`, `car`, `bus`, `bicycle`, `truck` (fuel trucks, tugs and other airport vehicles), `plane`
(airliners side on; a recast plane keeps flying, taxiing or standing as planned). View: `side`, `away` (from behind) or `toward`. `faces` is
the way a side view faces in the picture. When a documentary is produced, each `stopmotion`
scene whose figures the cast can all play is recast with them (`src/planning/cast.ts`); one it
cannot play whole keeps its drawn figures, so the two never share a shot. A marching crowd takes
walkers filmed from the side, or else walks away towards the backdrop with walkers filmed from
behind in the front row.

## Clouds

```sh
npm run cli -- media cloud media/<hash>.jpg    # a library photograph of clouds on a blue sky
```

The cut-out model refuses clouds (they are all soft edge), so `src/media/clouds.ts` lifts them by
colour instead: each pixel is as clear as it is blue against the photograph's own sky, which keeps
the wisps and grey undersides. Up to four whole clouds are kept per photograph, each feathered
apart from its neighbours; one the frame cuts off is left out. Each is registered as a cut-out
with its source's licence and credit. Cut-out scenes take them in `clouds` (see
`docs/DESIGN_SYSTEM.md`).

## Background music

Add a track you have the right to use, then choose it beside "Produce video":

```sh
npm run cli -- media add track.mp3 --origin own --licence own --credit "Your name" --description "Calm piano"
```

`mp3`, `wav` and `m4a` are accepted under the same licences as footage. The track is looped,
faded in and out and kept 18 dB under the narration (`config/production.json`). Its credit goes
into the video's description. A script file can name it as `"music": { "source": "media/<hash>.mp3" }`.

## Finding footage

Scene planning searches Pixabay (free key: Settings, or `npm run cli -- key pixabay`) and, with
no key, Wikimedia Commons, NASA and the Library of Congress. Pexels has paused new keys; one
issued earlier still works.

- Commons results are limited to public domain, CC0 and CC BY, and videos to two minutes.
- NASA results are limited to items not credited to others and not mentioning copyright, and
  videos to two minutes. NASA's rules still apply: no implied endorsement, and take care with its
  logos and identifiable people (https://www.nasa.gov/nasa-brand-center/images-and-media/).
- The Library of Congress gives photographs only, so it is searched for dated scenes and your own
  photograph searches. An item is used only if its record says there are no known restrictions,
  which is not a guarantee: check the source page. Requests are spaced to stay under its limit of
  20 a minute, so these searches are slow.

- The script writer's model compares the candidates. The Claude API is shown a still of each;
  Claude Code sees only their descriptions, so it chooses worse.
- A score of 6 of 10 or more is downloaded into the media library with its licence and credit.
  A dated scene may use a photograph instead.
- Otherwise a generated clip is suggested, up to the clips allowed per documentary. It is not
  sent until you choose the provider and confirm the cost on the Scenes page, and not used until
  you approve the finished clip.
- Any scene can be searched again by hand, given another candidate, a text card or edited
  animation parameters.
- "Replace with AI video" on any scene has the writer's model write a prompt. Nothing is sent
  until you confirm the cost, and the scene keeps its picture until you accept the clip. Accepting
  it retires a generated clip it replaces. Scenes over 17 s are too long for one clip.
- "Use an AI clip you already have" on any scene lists every finished clip from any
  documentary, rejected ones included. Using one sends nothing; one not accepted is accepted then,
  and counts towards the limit of its documentary. A new plan never places a rejected clip itself.
- Footage from earlier plans of a documentary can be found again by a new plan; only what the
  same plan already shows is left out of its searches.

## AI video (xAI Grok)

Model `grok-imagine-video-1.5-lite`; price in `config/pricing.json`.

```sh
npm run cli -- key xai                 # typed hidden; or set XAI_API_KEY
npm run cli -- project list            # a produced script already has a project
npm run cli -- generate <projectId> "prompt" --provider xai --duration 5   # estimate only
npm run cli -- work --until-idle       # sends it: this costs money
npm run cli -- clips list <projectId>  # file path, cost, status
npm run cli -- clips approve <id>      # prints the media reference
npm run cli -- clips reject <id> --note "why"
```

`work` also runs any other queued jobs, including paid script writing.

- Used only when named with `--provider xai`; never chosen automatically.
- Defaults: 720p, 16:9, no sound. `--image <file>` makes it image-to-video; the picture is
  cropped to the aspect ratio first.
- Limits per documentary: $5 and 6 approved clips (`budget --video-per-project`,
  `--max-ai-clips`), inside the monthly limit.
- A clip can be used only once approved. Nothing is drawn over it; the video's description says
  that some scenes are AI-generated. When uploading to YouTube, also mark realistic generated
  scenes as altered or synthetic content.
- xAI documents no idempotency key. If a submission's outcome is unknown, the generation
  becomes `needs_review`, keeps its money held and is not resent: check the xAI console.
- After 30 minutes without a result the job stops; `jobs retry <jobId>` asks again.

## Generated thumbnail backgrounds (xAI Grok Imagine)

Model `grok-imagine-image-2.0`, 16:9, 1k; price in `config/pricing.json` (taken from the model's
documentation page, not the pricing page: recheck it).

```sh
npm run cli -- thumbnail-art generate <projectId> "a canal lock at dawn" --count 3            # cost only
npm run cli -- thumbnail-art generate <projectId> "a canal lock at dawn" --count 3 --confirm  # pays
npm run cli -- thumbnail-art list <projectId>
npm run cli -- thumbnail-art approve <projectId> <name> --subject "A canal lock"
npm run cli -- thumbnail-art reject <projectId> <name>
```

- Paid and named explicitly; the cost is reserved first, only returned pictures are charged, and an
  uncertain outcome becomes `needs_review` and is not resent.
- A picture enters the media library (origin `generated`, licence `ai-generated`) only when
  approved, and is then offered as thumbnail material. No label is drawn on the thumbnail; the
  publishing kit's description adds a disclosure line when a saved thumbnail uses one.
- The same steps are on the documentary's "3. Thumbnails and titles" tab, beside Claude-written title and thumbnail combinations. Not done: no real call to xAI yet (tests use a stand-in).

## Not done

- No call to the real xAI service has been made yet; tests use a stand-in.
- No real Pexels, Pixabay or Library of Congress search has been made; NASA was tried once. Tests
  use stand-in answers. The Library's reader follows its documentation, not a live reply.
- No benchmark. Footage always starts at its first second and is cropped about its centre.

## Company logos in animations

"Company logo" in a scene's animation menu shows the company the narration names on a card with a
hand-drawn frame. The frame takes the logo's own main colour, and is orange when the logo is
black, white or grey. The logo is searched on Wikimedia Commons ("<company> logo"; only public
domain, CC0 and CC BY files, taken from the file name that says it is that company's logo) and
enters the media library with its licence and credit, which go into the video's description. Many
current logos are not free; none is found then, and you can add your own file with
`media add --origin own --licence own`. A logo is a trademark: it is shown to name the company the
narration is about, and implies no endorsement.

## People and companies in planned scenes

The scene planner may choose `portrait` (a real person, with an emotion drawn on the photograph) or
`brand` (a company's logo, framed in the logo's colour) and names the person or company. The picture
is then looked up in Wikimedia Commons (`src/media/people.ts`, `src/media/logos.ts`): only a file
named for the subject and under a known licence is used, and it enters the library like any other
picture. If none is found the scene is a text card with a note, never a different face.

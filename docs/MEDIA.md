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

- Licences accepted: `public-domain`, `cc0`, `cc-by`, `pexels`, `pixabay`, `own`. Anything else,
  including non-commercial, no-derivatives and share-alike terms, is refused. Check each site's
  current terms yourself; the application records what you state, it cannot verify it.
- Credits come from the record, not the script.
- Footage is cropped to the frame and muted. It may be slowed to 0.8x and its last frame held
  for 2 s; a scene that needs more fails with advice.
- A footage scene is cached, verified and reviewable like any library animation.

## Background music

Add a track you have the right to use, then choose it beside "Produce video":

```sh
npm run cli -- media add track.mp3 --origin own --licence own --credit "Your name" --description "Calm piano"
```

`mp3`, `wav` and `m4a` are accepted under the same licences as footage. The track is looped,
faded in and out and kept 18 dB under the narration (`config/production.json`). Its credit goes
into the video's description. A script file can name it as `"music": { "source": "media/<hash>.mp3" }`.

## Finding footage

Scene planning searches Pexels, Pixabay (free keys: Settings, or `npm run cli -- key pexels`)
and Wikimedia Commons (no key). Commons results are limited to public domain, CC0 and CC BY, and
videos to two minutes.

- The script writer's model compares the candidates. The Claude API is shown a still of each;
  Claude Code sees only their descriptions, so it chooses worse.
- A score of 6 of 10 or more is downloaded into the media library with its licence and credit.
  A dated scene may use a photograph instead.
- Otherwise a generated clip is suggested, up to the clips allowed per documentary. It is not
  sent until you choose the provider and confirm the cost on the Scenes page, and not used until
  you approve the finished clip.
- Any scene can be searched again by hand, given another candidate, a text card or edited
  animation parameters.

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
- A clip can be used only once approved, and is always labelled
  "Illustrative reconstruction (AI-generated)".
- xAI documents no idempotency key. If a submission's outcome is unknown, the generation
  becomes `needs_review`, keeps its money held and is not resent: check the xAI console.
- After 30 minutes without a result the job stops; `jobs retry <jobId>` asks again.

## Not done

- No call to the real xAI service has been made yet; tests use a stand-in.
- No real Pexels or Pixabay call has been made yet; tests use stand-in answers.
- No benchmark. Footage always starts at its first second and is cropped about its centre.

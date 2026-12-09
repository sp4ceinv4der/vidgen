# Rendering and composition

How a script becomes a video, built so that a 25-minute production can be interrupted,
resumed and edited without repeating finished work.

## Stages

| Stage | Job | Output | Runs |
| --- | --- | --- | --- |
| Narration | `narration.generate`, per scene | `projects/<id>/audio/<scene>-<key>.wav` | one at a time |
| Animation | `scene.render`, per distinct scene | `library/animations/<hash>.mp4` | in parallel |
| Chunk | `video.segment`, per scene | `projects/<id>/renders/segments/<key>.mp4` | in parallel |
| Final video | `video.compose`, one | `projects/<id>/renders/<slug>-<key>.mp4` + `.srt` | one at a time |

`production.run` is the orchestrator. When no step of its project is queued or running, it
works out what is missing and queues that. It keeps no state of its own.

After the final video, its sound level is measured and a quality report is saved in the render
report. A `.txt` description is written beside the video. Neither changes the video.

## Chunks

There is one chunk per scene. With `T` transition frames (0.6 s), scene `i`'s chunk is:

```
[ transition: last T frames of clip i-1  x  first T frames of clip i ][ clip i, up to its last T frames ]
```

The first chunk has no transition and fades in; the last runs to the end of its clip and fades
out. A chunk is `clip frames - T` long (the last: `clip frames`), so all chunks add up to
exactly the timeline length. Each transition lies inside one chunk and each is built by one
FFmpeg run with at most two inputs, so memory and command length do not depend on the length
of the video.

**Joining.** Chunks are listed in a file for FFmpeg's concat demuxer and their video is copied,
not re-encoded. All are encoded with the same settings and start on a keyframe. Two details keep
timing exact: the list states each chunk's duration (an MP4 header rounds it to milliseconds),
and timestamps are snapped to the frame grid while copying.

**Audio is never cut.** The narration track is assembled sample by sample on disk from the
scene recordings, then loudness-normalised and encoded once during the join. There are no audio
boundaries between chunks.

## Reuse and recovery

Every file is named by, or recorded with, a hash of what produced it, and is written under a
temporary `.part` name before being renamed into place.

- A chunk's key covers both clips (their names are content hashes), their lengths, the
  transition and the output size. Editing one scene re-encodes that chunk and the next one.
- A finished file whose size no longer matches its record is produced again. Animation files
  are also checked by SHA-256.
- Each handler first looks for its output, so a job repeated after a crash does nothing.
- If a process dies, its jobs return to the queue when their 60-second lock expires. Run the
  same `produce` command again.
- A failed step does not stop the others. `status` lists it; running `produce` again retries it
  (or `jobs retry <jobId>` followed by `work`).
- `.part` files older than an hour are removed when a production starts.
- After a successful video, chunks it does not use are deleted. Its own chunks are kept, so a
  later edit stays cheap. Earlier final videos are never deleted.

```sh
npm run cli -- status content/suez-canal.json
```

## Parallelism and safeguards

`produce --concurrency <n>` (or `DOCUMENTARY_CONCURRENCY`) sets how many animations or chunks
run at once. The default is a quarter of the logical cores, at most one per 5 GB of memory, and
at most 4. Narration, the orchestrator and the final join have their own worker.

| Safeguard | Behaviour |
| --- | --- |
| Disk space | Before each stage and step, the estimated need plus `DOCUMENTARY_MIN_FREE_GB` (default 2) must be free, or the production stops with a message |
| Memory | Extra parallel workers wait while less than `DOCUMENTARY_MIN_FREE_MEMORY_GB` (default 1) is free; one always continues. Not applied on macOS |
| Time limits | Animation render: 10 min + 3 s per frame at 1080p; larger pictures get 3 times their pixel ratio (1440p: about 16 s a frame). FFmpeg: scaled to the length it handles. A stuck process is killed and the job retried |
| Cancellation | `jobs cancel <jobId>` of the production cancels its steps and kills their FFmpeg processes |
| Reporting | FFmpeg failures report the exit reason and the end of its error output; `produce` prints memory and disk figures |

## Not done on purpose

- Browsers are not shared between scenes. Starting one takes about 0.75 s against 10 to 80 s of
  rendering, and changing the renderer's source would invalidate every cached animation.
- No hardware video encoder: output must not differ between machines.

## Testing

- `npm test` includes `tests/chunking.test.ts`: chunked output is compared frame by frame with
  a single-pass render, a 90-scene video is checked for timestamp continuity and narration
  position, and crash recovery, retries and safeguards are exercised.
- `npm run stress` produces a synthetic 25-minute video with the real voice, browser and
  FFmpeg, kills it twice, resumes it and verifies the result. It takes about 40 minutes and 1 GB on a
  12-core Windows machine.
  `npm run stress -- --scenes 12 --width 640 --height 360 --fps 15` is a few-minute version.

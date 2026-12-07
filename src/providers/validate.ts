import type { ModelCapabilities, VideoRequest } from "./types.ts";

/** Returns the reasons a model cannot serve the request; empty means compatible. */
export function incompatibilities(model: ModelCapabilities, request: VideoRequest): string[] {
  const problems: string[] = [];
  if (!model.resolutions.includes(request.resolution)) problems.push(`resolution ${request.resolution} unsupported`);
  if (!model.aspectRatios.includes(request.aspectRatio)) problems.push(`aspect ratio ${request.aspectRatio} unsupported`);
  if (request.durationSeconds > model.maxDurationSeconds) {
    problems.push(`duration exceeds ${model.maxDurationSeconds}s maximum`);
  }
  if (model.wholeSeconds && !Number.isInteger(request.durationSeconds)) problems.push("duration must be whole seconds");
  if (request.sourceImage) {
    if (!model.imageToVideo) problems.push("image-to-video unsupported");
  } else if (!model.textToVideo) {
    problems.push("text-to-video unsupported");
  }
  if ((request.referenceImages?.length ?? 0) > model.maxReferenceImages) {
    problems.push(`at most ${model.maxReferenceImages} reference images supported`);
  }
  if (request.audio && !model.audio) problems.push("audio generation unsupported");
  if (request.seed !== undefined && !model.seed) problems.push("seed unsupported");
  return problems;
}

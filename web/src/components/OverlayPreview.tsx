import { useEffect, useRef, useState } from "react";

/**
 * Footage with its animation drawn over it. The animation page runs in a frame on top and is told
 * the video's time, so it plays, pauses and seeks with the video. Sentence timing is approximate;
 * the produced video uses the measured narration.
 */
export function OverlayPreview({ video, preview }: { video: string; preview: string }) {
  const box = useRef<HTMLDivElement>(null);
  const player = useRef<HTMLVideoElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [scale, setScale] = useState(0.3);

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const fit = () => setScale(element.clientWidth / 1920);
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let id = 0;
    const tell = () => {
      frame.current?.contentWindow?.postMessage({ t: player.current?.currentTime ?? 0 }, "*");
      id = requestAnimationFrame(tell);
    };
    id = requestAnimationFrame(tell);
    return () => cancelAnimationFrame(id);
  }, [preview]);

  return (
    <div ref={box} style={{ position: "relative", width: "100%", aspectRatio: "16 / 9", overflow: "hidden", borderRadius: 4 }}>
      <video ref={player} src={video} controls muted loop preload="metadata" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", maxHeight: "none", objectFit: "cover" }} />
      <iframe
        ref={frame}
        key={preview}
        src={preview}
        title="animation"
        style={{ position: "absolute", left: 0, top: 0, width: 1920, height: 1080, border: 0, background: "transparent", pointerEvents: "none", transformOrigin: "0 0", transform: `scale(${scale})` }}
      />
    </div>
  );
}

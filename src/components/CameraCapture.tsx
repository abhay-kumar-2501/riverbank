"use client";

import { useEffect, useRef, useState } from "react";
import type { Card } from "@/lib/poker/cards";
import { DETECTOR_READY, detectCards } from "@/lib/vision/detect";

/** Rear-camera viewfinder. Tap capture to freeze a frame and run the detector on it. */
export function CameraCapture({ onDetected }: { onDetected: (cards: Card[]) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<"starting" | "live" | "frozen" | "error">("starting");
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let cancelled = false;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error("Camera needs HTTPS or localhost");
        }
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 960 } },
          audio: false,
        });
        if (cancelled) return stream.getTracks().forEach((t) => t.stop());
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setStatus("live");
      } catch (e) {
        setStatus("error");
        setMessage((e as Error).message || "Camera unavailable");
      }
    })();
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const capture = async () => {
    const v = videoRef.current;
    const c = canvasRef.current;
    if (!v || !c) return;
    if (status === "frozen") {
      setStatus("live");
      setMessage(null);
      await v.play();
      return;
    }
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext("2d")?.drawImage(v, 0, 0);
    v.pause();
    setStatus("frozen");
    setMessage("Reading cards…");
    let cards: Card[];
    try {
      cards = await detectCards(c);
    } catch (e) {
      setMessage(`${(e as Error).message}. Pick the cards below.`);
      return;
    }
    if (cards.length) {
      onDetected(cards);
      setMessage(`Detected ${cards.join(" ")}. Check below.`);
    } else {
      setMessage(
        DETECTOR_READY ? "No cards found. Try again closer." : "Auto-detect not wired yet. Pick the cards below.",
      );
    }
  };

  return (
    <div className="mb-3">
      <div className="relative aspect-[4/3] max-h-[34dvh] w-full overflow-hidden rounded-[10px] border border-rule bg-black">
        <video ref={videoRef} playsInline muted className="h-full w-full object-cover" />
        <canvas ref={canvasRef} className="hidden" />
        {/* Framing guide */}
        <div className="pointer-events-none absolute inset-[14%_10%] rounded-[8px] border border-white/25" />
        {status !== "live" && status !== "frozen" && (
          <div className="absolute inset-0 flex items-center justify-center px-6 text-center text-[12px] text-text-2">
            {status === "starting" ? "Starting camera…" : message}
          </div>
        )}
        <button
          onClick={capture}
          disabled={status === "starting" || status === "error"}
          className="press absolute bottom-3 left-1/2 flex h-12 w-12 -translate-x-1/2 items-center justify-center rounded-full border-2 border-white/80 bg-white/10"
          aria-label={status === "frozen" ? "Retake" : "Capture"}
        >
          <span className={`block rounded-full bg-white ${status === "frozen" ? "h-3 w-3" : "h-9 w-9"}`} />
        </button>
      </div>
      {message && status !== "error" && <p className="mt-1.5 text-[11px] text-text-3">{message}</p>}
    </div>
  );
}

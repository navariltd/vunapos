import { useEffect, useRef, useState } from "react";
import { Camera } from "lucide-react";
import { Button } from "../../../components/ui/Button";
import { Sheet } from "../../../components/ui/Sheet";

/** Live capture only: selecting a device file remains a separate action. */
export function CheckoutPhotoCapture({ disabled, onClose, onCapture }: {
  disabled?: boolean;
  onClose: () => void;
  onCapture: (file: File) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const disposed = useRef(false);
  const capturePending = useRef(false);
  const [ready, setReady] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [error, setError] = useState("");

  function stopCamera() {
    stream.current?.getTracks().forEach(track => track.stop());
    stream.current = null;
    if (video.current) video.current.srcObject = null;
  }

  useEffect(() => {
    disposed.current = false;
    let active = true;
    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        if (active) setError("Camera access is unavailable. Open the POS over HTTPS or localhost in a supported browser, or use Choose file.");
        return;
      }
      try {
        const media = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } }, audio: false,
        });
        if (!active || disposed.current || !video.current) {
          media.getTracks().forEach(track => track.stop());
          return;
        }
        stream.current = media;
        video.current.srcObject = media;
        await video.current.play();
        if (active && video.current?.videoWidth && video.current.videoHeight) setReady(true);
      } catch (cause) {
        if (!active) return;
        stopCamera();
        const name = cause && typeof cause === "object" && "name" in cause ? cause.name : "";
        setError(name === "NotAllowedError" || name === "SecurityError"
          ? "Camera permission was denied. Allow camera access in your browser settings, or use Choose file."
          : name === "NotFoundError"
            ? "No camera was found. Connect a camera, or use Choose file."
            : "The camera could not be opened. It may be in use by another app. Close it there and try again, or use Choose file.");
      }
    }
    void start();
    return () => { active = false; disposed.current = true; stopCamera(); };
  }, []);

  function cancel() {
    disposed.current = true;
    stopCamera();
    onClose();
  }

  async function capture() {
    const frame = video.current;
    if (disabled || !ready || !frame?.videoWidth || !frame.videoHeight || capturePending.current) return;
    capturePending.current = true;
    setCapturing(true);
    setError("");
    try {
      const canvas = document.createElement("canvas");
      const scale = Math.min(1, 2048 / Math.max(frame.videoWidth, frame.videoHeight));
      canvas.width = Math.max(1, Math.round(frame.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(frame.videoHeight * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Capture unavailable");
      context.drawImage(frame, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(result => result ? resolve(result) : reject(new Error("Capture failed")), "image/jpeg", 0.9);
      });
      if (disposed.current) return;
      stopCamera();
      onCapture(new File([blob], `Attachment-${Date.now()}.jpg`, { type: "image/jpeg" }));
    } catch {
      if (!disposed.current) setError("Could not take the photo. Please retry, or cancel and use Choose file.");
    } finally {
      capturePending.current = false;
      if (!disposed.current) setCapturing(false);
    }
  }

  return <div onKeyDown={event => { event.stopPropagation(); if (event.key === "Escape") { event.preventDefault(); cancel(); } }}>
    <Sheet isOpen title="Take photo" onClose={cancel} footer={
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" autoFocus onClick={cancel}>Cancel</Button>
        <Button disabled={disabled || !ready || capturing} onClick={() => void capture()}>
          <Camera size={16} className="mr-2"/>{capturing ? "Taking photo…" : "Take photo"}
        </Button>
      </div>
    }>
      <video ref={video} autoPlay muted playsInline aria-label="Camera preview"
        className="max-h-[50dvh] w-full rounded-md bg-surface-container object-contain"
        onCanPlay={() => { if (video.current?.videoWidth && video.current.videoHeight) setReady(true); }}/>
      {!ready && !error && <p role="status" className="mt-2 text-sm text-on-surface-variant">Opening camera…</p>}
      {error && <p role="alert" className="mt-2 text-sm text-error">{error}</p>}
    </Sheet>
  </div>;
}

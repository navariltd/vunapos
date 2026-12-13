import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

// Keep the full code in the DOM; only its visual footprint is bounded.
export function StockItemCode({ code }: { code: string }) {
  const ref = useRef<HTMLButtonElement>(null);
  const id = useId();
  const [clipped, setClipped] = useState(false);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    const measure = () => setClipped(el.scrollWidth > el.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [code]);
  const close = () => setAnchor(null);
  useEffect(() => {
    if (!anchor) return;
    const outside = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) close();
    };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [anchor]);
  const show = () => { if (clipped) setAnchor(ref.current!.getBoundingClientRect()); };
  return <>
    <button ref={ref} type="button" disabled={!clipped} aria-describedby={anchor && clipped ? id : undefined}
      className="min-w-0 max-w-[clamp(10ch,12vw,20ch)] truncate rounded text-left enabled:cursor-help focus-visible:outline-2"
      onPointerEnter={show} onPointerLeave={e=>{if(e.pointerType==="mouse" && document.activeElement!==ref.current) close();}}
      onFocus={show} onBlur={close} onClick={show}>{code}</button>
    {anchor && clipped && createPortal(<span id={id} role="tooltip"
      className="pointer-events-none fixed z-[100] w-max max-w-[min(20rem,calc(100vw-1rem))] whitespace-normal rounded-md border border-outline-variant bg-surface-container-high px-2 py-1 text-xs text-on-surface shadow-lg [overflow-wrap:anywhere]"
      style={{left:Math.max(8,Math.min(anchor.left,window.innerWidth-328)),
        ...(anchor.bottom < window.innerHeight/2 ? {top:anchor.bottom+4} : {bottom:window.innerHeight-anchor.top+4})}}>
      {code}
    </span>, document.body)}
  </>;
}

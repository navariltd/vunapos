import { useLayoutEffect, useRef } from "react";

/** Keep a focused overlay inside the visual viewport when the phone keyboard opens. */
export function useOverlayViewport(open: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const viewport = window.visualViewport;
    const update = () => {
      const node = ref.current;
      if (!node) return;
      node.style.setProperty("--overlay-height", `${viewport?.height ?? window.innerHeight}px`);
      node.style.setProperty("--overlay-top", `${viewport?.offsetTop ?? 0}px`);
      const active = document.activeElement;
      if (active instanceof HTMLElement && node.contains(active)) active.scrollIntoView?.({ block: "nearest" });
    };
    update();
    window.addEventListener("resize", update);
    viewport?.addEventListener("resize", update);
    viewport?.addEventListener("scroll", update);
    return () => {
      window.removeEventListener("resize", update);
      viewport?.removeEventListener("resize", update);
      viewport?.removeEventListener("scroll", update);
    };
  }, [open]);
  return ref;
}

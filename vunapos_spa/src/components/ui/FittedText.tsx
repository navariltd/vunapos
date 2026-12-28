import { useEffect, useRef } from "react";

/** Preserve the complete value on one line, like Android's adjustsFontSizeToFit. */
export function FittedText({ text, className = "" }: { text: string; className?: string }) {
  const container = useRef<HTMLSpanElement>(null);
  const content = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const outer = container.current;
    const inner = content.current;
    if (!outer || !inner) return;
    let active = true;
    const fit = () => {
      if (!active || !outer.clientWidth) return;
      inner.style.fontSize = "";
      const size = parseFloat(getComputedStyle(inner).fontSize);
      const width = inner.getBoundingClientRect().width;
      if (width > outer.clientWidth) inner.style.fontSize = `${size * Math.max(1, outer.clientWidth - 2) / width}px`;
    };
    fit();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(fit);
    observer?.observe(outer);
    void document.fonts?.ready.then(fit);
    return () => { active = false; observer?.disconnect(); };
  }, [text]);
  return <span ref={container} className={`block min-w-0 ${className}`} title={text}>
    <span ref={content} className="inline-block whitespace-nowrap">{text}</span>
  </span>;
}

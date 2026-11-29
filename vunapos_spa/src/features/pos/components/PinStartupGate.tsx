import { useState, type ReactNode } from "react";

// Defer the selling screen's effects until the first PIN verification. Later
// locks keep it mounted so carts, checkout recovery and local state survive.
export function PinStartupGate({
  locked,
  children,
  fallback = null,
}: {
  locked: boolean;
  children: ReactNode;
  fallback?: ReactNode;
}) {
  const [started, setStarted] = useState(!locked);
  if (!locked && !started) setStarted(true);
  return locked && !started ? fallback : children;
}

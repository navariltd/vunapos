import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
let pending = 0;
export const getPendingCheckoutUploads = () => pending;
export function trackCheckoutUpload() {
  pending += 1;
  listeners.forEach(listener => listener());
  let finished = false;
  return () => {
    if (finished) return;
    finished = true;
    pending -= 1;
    listeners.forEach(listener => listener());
  };
}
export function useCheckoutUploads() {
  return useSyncExternalStore(listener => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, getPendingCheckoutUploads, () => 0);
}

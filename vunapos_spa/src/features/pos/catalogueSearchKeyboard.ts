/** Capture before an add; invoke only when that add has actually succeeded. */
export function dismissCatalogueSearchAfterAdd() {
  const input = document.activeElement;
  const touch = window.matchMedia?.("(pointer: coarse)")?.matches;
  const search = touch && input instanceof HTMLInputElement && input.id === "item-search" ? input : null;
  return () => {
    // An async add must not interrupt a dialog, another field, or a new screen.
    if (search?.isConnected && document.activeElement === search) search.blur();
  };
}

import { beforeEach, describe, expect, it, vi } from "vitest";
import { addMenuItem, newOrderDraft, setUnsentQty, splitUnsentLine } from "../orderDraft";
import { useOrderDraftStore } from "../stores/orderDraftStore";

const store = () => useOrderDraftStore.getState();
beforeEach(() => {
  const saved = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => saved.get(key) || null,
    setItem: (key: string, value: string) => saved.set(key, value),
  });
  useOrderDraftStore.setState({
    scope: null,
    draft: null,
    pendingPlacement: null,
    removalGuard: null,
    storageReadFailed: false,
    storageError: null,
  });
  store().activateScope("waiter", "Till");
  store().setDraft(
    addMenuItem(
      newOrderDraft({
        pos_profile: "Till",
        service_type: "Takeaway",
        idempotency_key: "round",
      }),
      { item_code: "Tea", item_name: "Tea" },
      () => "line-1"
    )
  );
});

describe("restaurant draft removal approval", () => {
  it.each(["remove", "clear", "replace", "discard"])(
    "blocks %s until approved",
    (action) => {
      let apply!: () => void;
      const approve = vi.fn((next: () => void) => {
        apply = next;
      });
      store().setRemovalGuard(approve);
      const previous = store().draft;
      if (action === "discard") store().setDraft(null);
      else if (action === "replace")
        store().setDraft(
          newOrderDraft({
            pos_profile: "Till",
            service_type: "Takeaway",
            idempotency_key: "new",
          })
        );
      else store().updateDraft((draft) => ({ ...draft, unsent: [] }));
      expect(approve).toHaveBeenCalledOnce();
      expect(store().draft).toBe(previous);
      apply();
      expect(store().draft?.unsent.length || 0).toBe(0);
    }
  );
  it("does not mutate the cart when approval is cancelled", () => {
    const previous = store().draft;
    store().setRemovalGuard(vi.fn());
    store().setDraft(null);
    expect(store().draft).toBe(previous);
  });
  it("refuses stale approval instead of discarding newer edits", () => {
    let apply!: () => void;
    store().setRemovalGuard((next) => {
      apply = next;
    });
    store().setDraft(null);
    store().updateDraft((draft) => ({
      ...draft,
      header: { ...draft.header, order_note: "Keep this note" },
    }));
    expect(() => apply()).toThrow("cart changed");
    expect(store().draft?.header.order_note).toBe("Keep this note");
    expect(store().draft?.unsent).toHaveLength(1);
  });
  it("does not request removal approval for additions or a successful placement", () => {
    const approve = vi.fn();
    store().setRemovalGuard(approve);
    store().updateDraft((draft) =>
      addMenuItem(
        draft,
        { item_code: "Coffee", item_name: "Coffee" },
        () => "line-2"
      )
    );
    expect(approve).not.toHaveBeenCalled();
    store().finishPlacement(null);
    expect(approve).not.toHaveBeenCalled();
  });
});


it("persists split IDs without requesting removal approval and restores them on reload", () => {
  store().updateDraft((draft) => setUnsentQty(draft, "line-1", 2));
  const approve = vi.fn();
  store().setRemovalGuard(approve);
  store().updateDraft((draft) => splitUnsentLine(draft, "line-1", "split-1"));
  const accepted = store().draft;
  expect(approve).not.toHaveBeenCalled();
  useOrderDraftStore.setState({ scope: null, draft: null });
  store().activateScope("waiter", "Till");
  expect(store().draft).toEqual(accepted);
  store().updateDraft((draft) => ({ ...draft, unsent: draft.unsent.slice(0, 1) }));
  expect(approve).toHaveBeenCalledOnce();
  expect(store().draft?.unsent).toHaveLength(2);
});

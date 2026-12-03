import { describe, expect, it } from "vitest";
import { addMenuItem, newOrderDraft, setUnsentQty, splitUnsentLine, type OrderDraft } from "../orderDraft";
import { ValidatedDraftQueue } from "../validatedDraftQueue";

function harness() {
  let current: { qty: number } | null = { qty: 0 };
  const queue = new ValidatedDraftQueue<{ qty: number }>();
  const pending: number[] = [];
  return {
    read: () => current,
    clear: () => {
      current = null;
    },
    queue,
    pending,
    enqueue: (
      edit: (value: { qty: number }) => { qty: number },
      validate: (next: { qty: number }) => Promise<unknown>
    ) =>
      queue.enqueue({
        read: () => current,
        commit: (next) => {
          current = next;
        },
        edit,
        validate,
        blocked: () => false,
        changed: (count) => pending.push(count),
      }),
  };
}

describe("ingredient-checked cart edits", () => {
  it("checks rapid additions against the accepted previous addition", async () => {
    const cart = harness();
    const checked: number[] = [];
    const validate = async (next: { qty: number }) => {
      checked.push(next.qty);
    };
    await Promise.all([
      cart.enqueue((old) => ({ qty: old.qty + 1 }), validate),
      cart.enqueue((old) => ({ qty: old.qty + 1 }), validate),
    ]);
    expect(checked).toEqual([1, 2]);
    expect(cart.read()?.qty).toBe(2);
    expect(cart.queue.pending).toBe(0);
  });

  it("rejects shortages without changing quantity and permits a corrected retry", async () => {
    const cart = harness();
    const failed = cart.enqueue(
      () => ({ qty: 100 }),
      async () => {
        throw new Error("Not enough milk");
      }
    );
    const retry = cart.enqueue(
      (old) => ({ qty: old.qty + 1 }),
      async () => undefined
    );
    await expect(failed).rejects.toThrow("Not enough milk");
    await retry;
    expect(cart.read()?.qty).toBe(1);
    expect(cart.pending.at(-1)).toBe(0);
  });

  it("does not resurrect a cart cleared while a check was running", async () => {
    const cart = harness();
    let release = () => {};
    const checked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const task = cart.enqueue(
      () => ({ qty: 1 }),
      () => checked
    );
    await Promise.resolve();
    await Promise.resolve();
    cart.clear();
    release();
    await task;
    expect(cart.read()).toBeNull();
  });
});


it.each(["failure", "clear", "context"])("does not commit a split after %s and keeps the queue usable", async (reason) => {
  const original = setUnsentQty(addMenuItem(newOrderDraft({ pos_profile: "Till", service_type: "Takeaway", idempotency_key: "round" }), { item_code: "Tea", item_name: "Tea" }, () => "tea"), "tea", 2);
  let current: OrderDraft | null = original;
  const queue = new ValidatedDraftQueue<OrderDraft>();
  let release!: () => void;
  let reject!: (error: Error) => void;
  const validation = new Promise<void>((resolve, fail) => { release = resolve; reject = fail; });
  const enqueue = (validate: () => Promise<void>) => queue.enqueue({ read: () => current, commit: (next) => { current = next; }, edit: (draft) => splitUnsentLine(draft, "tea", "split"), validate, blocked: () => false, changed: () => {} });
  const pending = enqueue(() => validation);
  const outcome = pending.catch(() => undefined);
  await Promise.resolve();
  await Promise.resolve();
  if (reason === "failure") reject(new Error("No stock"));
  else {
    current = reason === "clear" ? null : { ...original, idempotency_key: "new-context" };
    release();
  }
  const accepted = current;
  await outcome;
  expect(current).toBe(accepted);
  expect(queue.pending).toBe(0);
  current = original;
  await enqueue(async () => {});
  expect(current.unsent.map((row) => row.qty)).toEqual([1, 1]);
});

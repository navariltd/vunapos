import { describe, expect, it } from "vitest";
import { pendingBillMessage } from "../billQueue";

describe("pending restaurant bills", () => {
  const draft = { name: "SINV-1", docstatus: 0 } as const;
  it("distinguishes queue processing from workflow approval", () => {
    expect(pendingBillMessage(draft)).toContain("workflow approval");
    for (const status of ["Queued", "Processing"] as const) {
      const message = pendingBillMessage({ ...draft, queue_status: status });
      expect(message).toContain("Checkout Queue");
      expect(message).not.toContain("workflow");
    }
  });
  it("distinguishes a retryable failure from review and cancellation", () => {
    expect(pendingBillMessage({ ...draft, queue_status: "Failed" })).toContain("retry");
    expect(pendingBillMessage({ ...draft, queue_status: "Requires Review" })).toContain("operator review");
    expect(pendingBillMessage({ ...draft, docstatus: 2 })).toContain("cancelled");
  });
});

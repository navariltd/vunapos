import { expect, it } from "vitest";
import { requiresWorkflowConfirmation } from "../workflowConfirmation";

it("executes ordinary transitions immediately, retaining destructive confirmation",()=>{
  expect(requiresWorkflowConfirmation({action:"Send for approval",next_state:"Pending"})).toBe(false);
  expect(requiresWorkflowConfirmation({action:"Approve",next_docstatus:1})).toBe(false);
  expect(requiresWorkflowConfirmation({action:"Custom action",next_docstatus:2})).toBe(true);
  expect(requiresWorkflowConfirmation({action:"Cancel"})).toBe(true);
  expect(requiresWorkflowConfirmation({action:"Review",next_state:"Rejected"})).toBe(true);
});

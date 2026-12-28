export function requiresWorkflowConfirmation(action: {action: string; next_state?: string; next_docstatus?: number | null}) {
  return action.next_docstatus === 2 || /\b(cancel(?:led|ed)?|delete|void|reject(?:ed)?)\b/i.test(`${action.action} ${action.next_state || ""}`);
}

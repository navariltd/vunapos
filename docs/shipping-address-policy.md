# POS shipping addresses

POS Profile → **Show Shipping Address** controls the dedicated address selector
in the selling cart and checkout. It defaults to enabled to preserve existing
address selection.

- Depot profiles can disable it. The backend uses the customer's primary address
  when no address was supplied or already stored on the draft.
- Field-sales profiles can enable it. The primary address is preselected and the
  cashier can select another permitted customer-linked address.
- Existing draft addresses and explicit selections take precedence over defaults.
- A missing primary address does not cause an arbitrary first address to be selected.
- Document and configured POS checkout requirements remain enforced independently
  of selector visibility. Missing required addresses produce an actionable message.
- Address permissions and customer ownership checks remain enforced.

Web/PWA, VunaPOS Android and VMS Sales consume the same POS Profile policy.
Appearance and branding are unchanged.

## Deployment

Run the normal site migration to install the POS Profile custom field, rebuild
the web assets and rebuild the APKs. Refresh profile configuration in clients.
Disable **Show Shipping Address** only on the intended depot profiles; deployment
does not change existing profile choices to hidden.

Device visual acceptance and live operational transactions are separate from
the automated checks. No customer payment is required to check selector visibility.

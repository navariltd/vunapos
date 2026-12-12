import { useFrappeEventListener } from "frappe-react-sdk";
import { wakeReceiptCheck } from "../../../services/receiptWake";

export const CHECKOUT_QUEUE_EVENT = "vunapos_checkout_queue_changed";

export type CheckoutQueueChangeEvent = {
	invoice_doctype: string;
	invoice_name: string;
	pos_profile?: string;
	opening_entry?: string;
	status: "Queued" | "Processing" | "Submitted" | "Failed" | "Requires Review" | "Cancelled";
	attempts: number;
	error?: string;
	item_codes?: string[];
};

export function useCheckoutQueueRealtime(
	onChange: (event: CheckoutQueueChangeEvent) => void,
) {
	useFrappeEventListener<CheckoutQueueChangeEvent>(CHECKOUT_QUEUE_EVENT, event => {
		if (event.pos_profile && ["Submitted", "Failed", "Cancelled", "Requires Review"].includes(event.status)) {
			wakeReceiptCheck(event.pos_profile, event.invoice_doctype, event.invoice_name);
		}
		onChange(event);
	});
}

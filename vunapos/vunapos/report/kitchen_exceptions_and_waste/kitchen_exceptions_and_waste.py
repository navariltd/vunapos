from collections import Counter

from frappe import _

from vunapos.services import kitchen_report_service
from vunapos.vunapos.report.reporting_utils import bar_chart, card, column, currency_column


def execute(filters=None):
	result = kitchen_report_service.get_kitchen_exceptions_report(filters or {})
	summary, currency = result["summary"], result["meta"]["currency"]
	rows = []
	for source in result["rows"]:
		kind = source["kind"]
		exception_type = kitchen_report_service.exception_type(kind)
		rows.append(
			{
				**source,
				"exception_type": exception_type,
				"currency": currency,
				"reason": source.get("reason") or source.get("remake_reason") or source.get("error_message"),
				"waste_amount": source.get("waste_amount"),
			}
		)
	columns = [
		column(*args)
		for args in [
			("exception_type", "Exception Type", "Data"),
			("occurred_at", "Occurred At", "Datetime"),
			("kitchen_station", "Kitchen Station", "Link", "Kitchen Station"),
			("kitchen_ticket", "Kitchen Ticket", "Link", "Kitchen Order Ticket"),
			("actor", "Actor", "Link", "User"),
			("approved_by", "Approved By", "Link", "User"),
			("outcome", "Outcome", "Data"),
			("error_code", "Error Code", "Data"),
			("reason", "Reason", "Data"),
			("journal_entry", "Journal Entry", "Link", "Journal Entry"),
			("waste_amount", "Waste Amount", "Currency", "currency"),
		]
	] + [currency_column()]
	cards = [
		card(summary, "remake_count", "Remakes", indicator="Orange"),
		card(summary, "cancelled_count", "Cancellations", indicator="Orange"),
		card(summary, "prod_error_count", "Production Errors", indicator="Red"),
		card(
			summary,
			"waste_cost_amount",
			"Total Waste Cost",
			"Currency",
			"Gray"
			if summary.get("waste_cost_amount") is None
			else "Red"
			if summary["waste_cost_amount"] > 0
			else "Green",
			currency,
		),
	]
	counts = Counter(row["exception_type"] for row in rows)
	chart = bar_chart(list(counts), [{"name": _("Exception Records"), "values": list(counts.values())}])
	message = _(
		"Waste cost is a deduplicated journal total. Per-event amounts are unavailable; open the Journal Entry for details. Exception records may include both ticket and action records for one cancellation."
	)
	return columns, rows, message, chart, cards

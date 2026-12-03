from frappe import _

from vunapos.services import shift_summary_service
from vunapos.vunapos.report.reporting_utils import bar_chart, card, column, currency_column


def execute(filters=None):
	result = shift_summary_service.get_shift_summary_report(filters or {})
	summary, currency = result["summary"], result["meta"]["currency"]
	modes = sorted(
		{payment["mode_of_payment"] for row in result["rows"] for payment in row["payment_reconciliation"]}
	)
	columns = [
		column(*args)
		for args in [
			("user", "User", "Link", "User"),
			("display_name", "Employee", "Data"),
			("role", "Role", "Data"),
			("sales_person", "Sales Person", "Link", "Sales Person"),
			("pos_opening_entry", "POS Opening Entry", "Link", "POS Opening Entry"),
			("shift_ref", "POS Closing Entry", "Link", "POS Closing Entry"),
			("shift_start", "Shift Start", "Datetime"),
			("shift_end", "Shift End", "Datetime"),
			("sessions_handled", "Sessions", "Int"),
			("guest_covers", "Covers", "Int"),
			("net_sales", "Net Sales", "Currency", "currency"),
			("avg_spend_per_cover", "Avg Spend / Cover", "Currency", "currency"),
			("walkouts_count", "Walkouts", "Int"),
			("cancellations_count", "Cancellations", "Int"),
		]
	]
	for index, mode in enumerate(modes):
		for key, label in (("counted", "Counted"), ("diff", "Variance")):
			columns.append(column(f"payment_{index}_{key}", f"{mode} — {_(label)}", "Currency", "currency"))
	columns += [
		column("total_variance", "Total Variance", "Currency", "currency"),
		column("tickets_processed", "Tickets Processed", "Int"),
		column("avg_cook_mins", "Avg Cook (mins)"),
		column("remakes", "Remakes", "Int"),
		column("errors", "Errors", "Int"),
		currency_column(),
	]
	rows = []
	for source in result["rows"]:
		row = {**source, **source["kitchen_metrics"], "currency": currency}
		payments = {payment["mode_of_payment"]: payment for payment in source["payment_reconciliation"]}
		for index, mode in enumerate(modes):
			for key in ("counted", "diff"):
				row[f"payment_{index}_{key}"] = payments.get(mode, {}).get(key)
		row["has_discrepancy"] = any(payment["diff"] != 0 for payment in source["payment_reconciliation"])
		row["total_variance"] = (
			sum(payment["diff"] for payment in source["payment_reconciliation"]) if payments else None
		)
		rows.append(row)
	cards = [
		card(summary, "employee_count", "Employees"),
		card(summary, "total_sessions", "Unique Sessions"),
		card(summary, "total_covers", "Total Covers"),
		card(summary, "total_net_sales", "Total Net Sales", "Currency", currency=currency),
		card(summary, "total_walkouts", "Walkouts", indicator="Orange"),
		card(
			summary,
			"total_variance",
			"Total Variance",
			"Currency",
			"Gray"
			if summary.get("total_variance") is None
			else "Red"
			if summary.get("total_shortages")
			or summary.get("total_overages")
			or summary.get("total_variance")
			else "Orange"
			if summary.get("unreconciled_shifts")
			else "Green",
			currency,
		),
	]
	cards.extend(
		[
			card(summary, "total_shortages", "Shortages", "Currency", "Red", currency),
			card(summary, "total_overages", "Overages", "Currency", "Orange", currency),
			card(summary, "reconciled_shifts", "Reconciled Shifts"),
			card(summary, "unreconciled_shifts", "Unreconciled Shifts", indicator="Orange"),
		]
	)
	chef = result.get("filters", filters or {}).get("employee_role") == "Chef"
	metric, label = ("tickets_processed", "Tickets Processed") if chef else ("net_sales", "Net Sales")
	chart = bar_chart(
		[
			f"{row['display_name']} / {row['role']} / {row.get('pos_opening_entry') or row['shift_start']}"
			for row in rows
		],
		[{"name": _(label), "values": [row[metric] for row in rows]}],
	)
	message = _(
		"Role rows can share sales and sessions; KPI totals are deduplicated. Reconciliation covers complete closed shifts. Blank variance means no reconciliation. Shortages and overages are shown separately; net zero may contain discrepancies. Roles describe observed transactions; idle shifts are Unattributed. Missing finance is N/A. Waiter visits belong to the shift when opened; cashier visits follow invoice opening links. Explicit open shifts run through generation time."
	)
	return columns, rows, message, chart, cards

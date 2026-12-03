from frappe import _

from vunapos.services import kitchen_report_service
from vunapos.vunapos.report.reporting_utils import bar_chart, card, column, currency_column, sla_indicator


def execute(filters=None):
	result = kitchen_report_service.get_order_kitchen_report(filters or {})
	summary, currency = result["summary"], result["meta"]["currency"]
	rows = [
		{**row, "currency": currency, "sla_indicator": sla_indicator(row.get("sla_hit_pct")).lower()}
		for row in result["rows"]
	]
	columns = [
		column(*args)
		for args in [
			("kitchen_station", "Kitchen Station", "Link", "Kitchen Station"),
			("station_label", "Station", "Data"),
			("service_type", "Service Type", "Link", "Restaurant Service Type"),
			("tickets", "Tickets", "Int"),
			("items_qty", "Items Qty"),
			("avg_accept_mins", "Avg Accept (mins)"),
			("avg_queue_mins", "Avg Queue (mins)"),
			("avg_cook_mins", "Avg Cook (mins)"),
			("avg_serve_mins", "Avg Serve (mins)"),
			("p90_prep_mins", "P90 Prep (mins)"),
			("sla_hit_pct", "SLA Compliance", "Percent"),
			("remakes", "Remakes", "Int"),
			("errors", "Errors", "Int"),
			("visits", "Visits", "Int"),
			("guest_count", "Guests", "Int"),
			("avg_visit_mins", "Avg Visit (mins)"),
		]
	] + [currency_column()]
	cards = [
		card(summary, "total_tickets", "Total Tickets"),
		card(summary, "median_prep_mins", "Median Prep (mins)", "Float"),
		card(summary, "p90_prep_mins", "P90 Prep (mins)", "Float"),
		card(
			summary,
			"sla_compliance_pct",
			"SLA Compliance %",
			"Percent",
			sla_indicator(summary.get("sla_compliance_pct")),
		),
		card(summary, "remake_count", "Remakes", indicator="Orange"),
		card(summary, "prod_error_count", "Production Errors", indicator="Red"),
		card(summary, "billed_at_checkout_count", "Billed at Checkout"),
		card(summary, "waste_cost_amount", "Waste Cost", "Currency", currency=currency),
	]
	chart = bar_chart(
		[
			f"{row.get('station_label') or row['kitchen_station']} / {row.get('service_type') or ''}"
			for row in rows
		],
		[
			{"name": _(label), "values": [row.get(key) for row in rows]}
			for key, label in (
				("avg_accept_mins", "Accept (mins)"),
				("avg_queue_mins", "Queue (mins)"),
				("avg_cook_mins", "Cook (mins)"),
				("avg_serve_mins", "Serve (mins)"),
			)
		],
		stacked=False,
	)
	return (
		columns,
		rows,
		_(
			"Tickets sent in the window; outcomes before the exclusive cutoff. Visits are ticket-associated, including overnight visits; only visits closed before cutoff contribute duration. Stage averages use independently observed samples and are not additive. SLA denominator: tickets with observed preparation duration."
		),
		chart,
		cards,
	)

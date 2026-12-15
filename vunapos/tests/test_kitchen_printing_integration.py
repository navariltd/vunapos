import json
from pathlib import Path
from uuid import uuid4

import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils import add_to_date, now_datetime

from vunapos.api import restaurant
from vunapos.services import kitchen_printing as printing
from vunapos.services.kitchen_notes import update_preparation_notes
from vunapos.services.print_service import render_kitchen_ticket
from vunapos.tests import test_kitchen_service as fixtures


class TestKitchenPrintingIntegration(IntegrationTestCase):
	def setUp(self):
		fixtures.TestKitchenService.setUp(self)
		# Exercise this checkout's bundled format inside the test transaction.
		path = (
			Path(__file__).parents[1] / "vunapos/print_format/kitchen_order_ticket/kitchen_order_ticket.json"
		)
		format_doc = json.loads(path.read_text())
		frappe.db.set_value(
			"Print Format", "Kitchen Order Ticket", {key: format_doc[key] for key in ("html", "css")}
		)

	tearDown = fixtures.TestKitchenService.tearDown
	_item = fixtures.TestKitchenService._item
	_raw_item = fixtures.TestKitchenService._raw_item
	_station = fixtures.TestKitchenService._station
	_send = fixtures.TestKitchenService._send
	_tickets = fixtures.TestKitchenService._tickets

	def _place(self, items=None):
		frappe.db.set_value(
			"Kitchen Station", self.station, {"output_mode": "Both", "printer_name": "Test Kitchen Printer"}
		)
		key = str(uuid4())
		placed = self._send(key=key, items=items)
		self.assertTrue(placed["ok"], placed)
		ticket = self._tickets(placed["data"]["name"])[0]
		return placed["data"]["name"], ticket, key

	def test_print_delivery_and_placement_retries_do_not_repeat_production(self):
		order, ticket, key = self._place()
		retry = self._send(key=key)
		self.assertTrue(retry["ok"], retry)
		self.assertEqual(retry["data"]["name"], order)
		self.assertEqual(frappe.db.count("Kitchen Print Job", {"kitchen_ticket": ticket}), 1)
		work_order = frappe.db.get_value("Kitchen Order Ticket Item", {"parent": ticket}, "work_order")
		before = frappe.db.count("Stock Entry", {"work_order": work_order})
		job = printing.claim(self.station)
		self.assertIsNotNone(job)
		self.assertIsNone(printing.claim(self.station))
		payload = printing.dispatch(job["name"], job["token"])
		self.assertIn("NEW ORDER", payload["html"])
		self.assertNotIn("MANUAL COPY", payload["html"])
		self.assertIn("MANUAL COPY — NOT A NEW ORDER", render_kitchen_ticket(ticket)["html"])
		printing.acknowledge(job["name"], job["token"], submitted=True)
		printing.acknowledge(job["name"], job["token"], submitted=False)
		self.assertEqual(frappe.db.get_value("Kitchen Print Job", job["name"], "status"), "Submitted")
		self.assertEqual(frappe.db.count("Stock Entry", {"work_order": work_order}), before)
		self.assertEqual(frappe.db.get_value("Work Order", work_order, "produced_qty"), 0)

	def test_station_print_format_and_doctype_default_render_real_tickets(self):
		from vunapos.services.print_service import render_kitchen_ticket

		_, ticket, _ = self._place()
		default = render_kitchen_ticket(ticket)
		self.assertEqual(default["print_format"], "Kitchen Order Ticket")
		custom = frappe.copy_doc(frappe.get_doc("Print Format", "Kitchen Order Ticket"))
		custom.name = f"_Test Kitchen Format {uuid4().hex[:8]}"
		custom.standard = "No"
		custom.html = "<div>Station format: {{ doc.name }}</div>"
		custom.insert()
		station = frappe.get_doc("Kitchen Station", self.station)
		station.print_format = custom.name
		station.save()
		printed = render_kitchen_ticket(ticket)
		self.assertEqual(printed["print_format"], custom.name)
		self.assertIn(f"Station format: {ticket}", printed["html"])
		custom.disabled = 1
		custom.save()
		with self.assertRaises(frappe.ValidationError):
			render_kitchen_ticket(ticket)
		with self.assertRaises(frappe.ValidationError):
			station.save()

	def test_expired_undispatched_claim_recovers_but_sending_requires_review(self):
		self._place()
		first = printing.claim(self.station)
		frappe.db.set_value(
			"Kitchen Print Job", first["name"], "lease_until", add_to_date(now_datetime(), seconds=-1)
		)
		second = printing.claim(self.station)
		self.assertEqual(second["name"], first["name"])
		self.assertNotEqual(second["token"], first["token"])
		with self.assertRaises(frappe.PermissionError):
			printing.dispatch(first["name"], first["token"])
		printing.dispatch(second["name"], second["token"])
		frappe.db.set_value(
			"Kitchen Print Job", second["name"], "lease_until", add_to_date(now_datetime(), seconds=-1)
		)
		self.assertIsNone(printing.claim(self.station))
		self.assertEqual(frappe.db.get_value("Kitchen Print Job", second["name"], "status"), "Uncertain")
		printing.confirm_delivery(second["name"], "Verified existing paper copy")
		self.assertEqual(frappe.db.get_value("Kitchen Print Job", second["name"], "status"), "Submitted")

	def test_notes_and_partial_cancellation_preserve_timing_and_queue_each_delta_once(self):
		order, ticket, _key = self._place()
		before_note = (
			frappe.db.get_value("Kitchen Order Ticket Item", {"parent": ticket, "line_id": "main"}, "note")
			or ""
		)
		request_key = str(uuid4())
		self.assertTrue(
			update_preparation_notes(ticket, "main", "No salt", before_note, request_key)["queued"]
		)
		update_preparation_notes(ticket, "main", "No salt", before_note, request_key)
		note_event = frappe.db.get_value(
			"Kitchen Ticket Action", {"kitchen_ticket": ticket, "action": "Update preparation notes"}, "name"
		)
		html = render_kitchen_ticket(ticket, action=note_event)["html"]
		self.assertIn("MODIFIED INSTRUCTIONS", html)
		self.assertIn("NOW · Complete instructions", html)
		self.assertIn("No salt", html)
		self.assertIn(before_note or "No previous note", html)
		quote = restaurant.preview_item_cancellation(order)
		self.assertTrue(quote["ok"], quote)
		key = str(uuid4())
		for _attempt in range(2):
			result = restaurant.cancel_order_items(
				order, {"main": 1}, key, quote["data"]["fingerprint"], "Guest changed order"
			)
			self.assertTrue(result["ok"], result)
		jobs = frappe.get_all("Kitchen Print Job", filters={"kitchen_ticket": ticket}, fields=["ticket_kind"])
		self.assertCountEqual(
			[row.ticket_kind for row in jobs], ["NEW ORDER", "MODIFIED INSTRUCTIONS", "CANCELLATION"]
		)
		detail = restaurant.get_kitchen_ticket(ticket)
		self.assertTrue(detail["ok"], detail)
		self.assertEqual(detail["data"]["items"][0]["note"], "No salt")
		self.assertEqual(detail["data"]["items"][0]["cancelled_qty"], 1)
		self.assertEqual(detail["data"]["timing"]["current"]["stage"], "acceptance")

	def test_two_saved_cancellations_reprint_without_new_business_events(self):
		order, ticket, _ = self._place(
			items=[{"item_code": self.item, "qty": 3, "line_id": "main", "note": "No onions"}]
		)
		for _attempt in range(2):
			quote = restaurant.preview_item_cancellation(order)
			self.assertTrue(quote["ok"], quote)
			result = restaurant.cancel_order_items(
				order, {"main": 1}, str(uuid4()), quote["data"]["fingerprint"], "Guest changed order"
			)
			self.assertTrue(result["ok"], result)
		events = frappe.get_all(
			"Kitchen Ticket Action",
			filters={"kitchen_ticket": ticket, "action": "Cancel Items"},
			pluck="name",
		)
		self.assertEqual(len(events), 2)
		doc = frappe.get_doc("Kitchen Order Ticket", ticket)
		original = doc.as_dict()
		before = {
			doctype: frappe.db.count(doctype)
			for doctype in ("Kitchen Ticket Action", "Kitchen Print Job", "Stock Entry", "Work Order")
		}
		for event in (*events, events[0]):
			html = render_kitchen_ticket(ticket, action=event)["html"]
			self.assertIn("CANCEL ITEMS", html)
			self.assertIn("1 \u00d7", html)
			self.assertNotIn("3 \u00d7", html)
			self.assertIn("No onions", html)
			self.assertIn("Original instructions", html)
			self.assertIn(event, html)
			self.assertIn("MANUAL COPY — NOT AN ADDITIONAL CANCELLATION", html)
		self.assertEqual(frappe.get_doc("Kitchen Order Ticket", ticket).as_dict(), original)
		for doctype, count in before.items():
			self.assertEqual(frappe.db.count(doctype), count)
		detail = restaurant.get_kitchen_ticket(ticket)
		self.assertEqual(detail["data"]["items"][0]["cancelled_qty"], 2)
		self.assertEqual(detail["data"]["items"][0]["qty"], 3)
		cancelled = restaurant.cancel_kitchen_order(
			ticket, str(uuid4()), detail["data"]["status"], "Entire order cancelled"
		)
		self.assertTrue(cancelled["ok"], cancelled)
		whole_event = frappe.db.get_value(
			"Kitchen Ticket Action", {"kitchen_ticket": ticket, "action": "Cancel Order"}, "name"
		)
		html = render_kitchen_ticket(ticket, action=whole_event)["html"]
		self.assertIn("ORDER CANCELLED", html)
		self.assertIn("Original ticket contents", html)
		self.assertIn("3 \u00d7", html)
		self.assertIn("No onions", html)
		self.assertNotIn("1 \u00d7", html)

	def test_manual_add_on_round_keeps_saved_kind_and_kds_only_fallback(self):
		_, first, _ = self._place()
		order, second, _ = self._place()
		self.assertIn("NEW ORDER", render_kitchen_ticket(first)["html"])
		html = render_kitchen_ticket(second)["html"]
		self.assertIn("ADD-ON ROUND", html)
		self.assertIn(second, html)
		self.assertIn(order, html)
		frappe.db.set_value("Kitchen Station", self.station, "output_mode", "KDS")
		placed = self._send()
		self.assertTrue(placed["ok"], placed)
		third = self._tickets(placed["data"]["name"])[0]
		self.assertFalse(frappe.db.exists("Kitchen Print Job", {"kitchen_ticket": third}))
		self.assertIn("ADD-ON ROUND", render_kitchen_ticket(third)["html"])
		self.assertFalse(frappe.db.exists("Kitchen Print Job", {"kitchen_ticket": third}))

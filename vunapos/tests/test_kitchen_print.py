import json
from pathlib import Path
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch

import frappe
from jinja2 import Environment

from vunapos.services.print_service import render_kitchen_ticket


class TestKitchenPrint(TestCase):
	def setUp(self):
		self.ticket = Mock(name="ticket")
		self.ticket.name = "KOT-1"
		self.ticket.restaurant = "Restaurant A"
		self.ticket.branch = "Branch A"
		self.ticket.kitchen_station = "Station A"
		self.ticket.docstatus = 1
		self.ticket.company = "Company A"
		self.ticket.get.return_value = None
		self.station = Mock()
		self.station.get.return_value = None
		self.station.company = self.ticket.company
		self.station.restaurant = self.ticket.restaurant
		self.station.branch = self.ticket.branch
		patch("frappe.get_cached_value", return_value=self.ticket.company).start()
		self.format = SimpleNamespace(
			name="Kitchen Order Ticket", doc_type="Kitchen Order Ticket", disabled=0, raw_printing=0
		)
		self.docs = patch("frappe.get_doc", side_effect=[self.ticket, self.station, self.format]).start()
		self.access = patch("vunapos.services.restaurant_service.require_restaurant_access").start()
		self.render = patch("frappe.get_print", return_value="<p>Ticket</p>").start()
		self.throw = patch("frappe.throw", side_effect=frappe.ValidationError).start()
		self.translate = patch("vunapos.services.print_service._", side_effect=lambda value: value).start()
		patch(
			"frappe.get_meta", return_value=SimpleNamespace(default_print_format="Kitchen Order Ticket")
		).start()
		self.kind = patch(
			"vunapos.services.print_service._kitchen_ticket_kind", return_value="NEW ORDER"
		).start()
		self.addCleanup(patch.stopall)

	def test_renders_saved_ticket_without_mutating_or_submitting_it(self):
		result = render_kitchen_ticket("KOT-1")
		self.assertEqual(result["ticket"], "KOT-1")
		self.access.assert_called_once_with("Restaurant A", branch="Branch A")
		self.assertEqual([c.args[0] for c in self.ticket.check_permission.call_args_list], ["read", "print"])
		self.station.check_permission.assert_called_once_with("read")
		self.render.assert_called_once_with(
			"Kitchen Order Ticket",
			"KOT-1",
			print_format="Kitchen Order Ticket",
			doc=self.ticket,
			no_letterhead=1,
		)
		self.ticket.save.assert_not_called()
		self.ticket.submit.assert_not_called()
		self.ticket.db_set.assert_not_called()

	def test_denied_restaurant_never_renders(self):
		self.access.side_effect = frappe.PermissionError
		with self.assertRaises(frappe.PermissionError):
			render_kitchen_ticket("KOT-1")
		self.render.assert_not_called()

	def test_station_format_overrides_doctype_default(self):
		self.station.get.return_value = "Compact Kitchen Ticket"
		self.format.name = "Compact Kitchen Ticket"
		result = render_kitchen_ticket("KOT-1")
		self.assertEqual(result["print_format"], "Compact Kitchen Ticket")
		self.assertEqual(self.render.call_args.kwargs["print_format"], "Compact Kitchen Ticket")

	def test_respects_changed_doctype_default(self):
		with patch("frappe.get_meta", return_value=SimpleNamespace(default_print_format="Branch Default")):
			self.format.name = "Branch Default"
			self.assertEqual(render_kitchen_ticket("KOT-1")["print_format"], "Branch Default")

	def test_standard_fallback_when_doctype_has_no_default(self):
		with patch("frappe.get_meta", return_value=SimpleNamespace(default_print_format=None)):
			self.assertEqual(render_kitchen_ticket("KOT-1")["print_format"], "Standard")

	def test_denied_station_never_renders(self):
		self.station.check_permission.side_effect = frappe.PermissionError
		with self.assertRaises(frappe.PermissionError):
			render_kitchen_ticket("KOT-1")
		self.render.assert_not_called()

	def test_denied_ticket_read_never_renders(self):
		self.ticket.check_permission.side_effect = frappe.PermissionError
		with self.assertRaises(frappe.PermissionError):
			render_kitchen_ticket("KOT-1")
		self.render.assert_not_called()

	def test_read_does_not_grant_print(self):
		self.ticket.check_permission.side_effect = [None, frappe.PermissionError]
		with self.assertRaises(frappe.PermissionError):
			render_kitchen_ticket("KOT-1")
		self.render.assert_not_called()

	def test_draft_ticket_never_renders(self):
		self.ticket.docstatus = 0
		with self.assertRaises(frappe.ValidationError):
			render_kitchen_ticket("KOT-1")
		self.render.assert_not_called()

	def test_disabled_or_wrong_format_never_falls_back(self):
		for field, value in (("disabled", 1), ("raw_printing", 1), ("doc_type", "Sales Invoice")):
			with self.subTest(field=field):
				self.docs.side_effect = [self.ticket, self.station, self.format]
				old = getattr(self.format, field)
				setattr(self.format, field, value)
				with self.assertRaises(frappe.ValidationError):
					render_kitchen_ticket("KOT-1")
				setattr(self.format, field, old)
		self.render.assert_not_called()

	def cancellation_event(self, **changes):
		event = Mock()
		for key, value in dict(
			name="KACT-1",
			kitchen_ticket="KOT-1",
			kitchen_station=self.ticket.kitchen_station,
			restaurant=self.ticket.restaurant,
			branch=self.ticket.branch,
			company=self.ticket.company,
			outcome="Succeeded",
			action="Cancel Items",
			item_quantities='{"deltas":{"dish":1}}',
			occurred_at="2026-11-20 12:00",
			actor="Waiter",
			reason="Guest changed order",
		).items():
			setattr(event, key, changes.get(key, value))
		self.ticket.items = [
			SimpleNamespace(
				line_id="dish",
				parent_line_id=None,
				qty=3,
				item_name="Tea",
				uom="Nos",
				note="No sugar",
				modifiers='[{"label":"Strong"}]',
			)
		]
		self.docs.side_effect = [self.ticket, self.station, event, self.format]
		return event

	def test_cancellation_uses_saved_delta_without_mutating_original_quantity(self):
		event = self.cancellation_event()
		render_kitchen_ticket("KOT-1", action="KACT-1")
		event.check_permission.assert_called_once_with("read")
		self.assertEqual(self.ticket.print_action.lines[0].qty, 1)
		self.assertEqual(self.ticket.items[0].qty, 3)
		self.ticket.save.assert_not_called()
		event.save.assert_not_called()

	def test_cancellation_rejects_unrelated_failed_and_non_cancellation_events(self):
		for changes in (
			{"kitchen_ticket": "KOT-2"},
			{"branch": "Other"},
			{"outcome": "Failed"},
			{"action": "Ready"},
		):
			self.cancellation_event(**changes)
			with self.assertRaises(frappe.ValidationError):
				render_kitchen_ticket("KOT-1", action="KACT-1")
		self.render.assert_not_called()

	def test_cancellation_requires_event_read_permission(self):
		event = self.cancellation_event()
		event.check_permission.side_effect = frappe.PermissionError
		with self.assertRaises(frappe.PermissionError):
			render_kitchen_ticket("KOT-1", action="KACT-1")
		self.render.assert_not_called()

	def test_cancellation_rejects_missing_unknown_and_invalid_deltas(self):
		for deltas in ({}, {"other": 1}, {"dish": -1}, {"dish": 4}, {"dish": "nan"}):
			self.cancellation_event(item_quantities=json.dumps({"deltas": deltas}))
			with self.assertRaises(frappe.ValidationError):
				render_kitchen_ticket("KOT-1", action="KACT-1")
		self.render.assert_not_called()

	def test_whole_order_cancellation_does_not_invent_item_deltas(self):
		self.cancellation_event(action="Cancel Order", item_quantities=None)
		render_kitchen_ticket("KOT-1", action="KACT-1")
		self.assertEqual(self.ticket.print_action.lines, [])

	def test_company_and_station_context_must_match_ticket(self):
		for target, field, value in (
			(self.ticket, "company", "Other Company"),
			(self.station, "company", "Other Company"),
			(self.station, "restaurant", "Other Restaurant"),
			(self.station, "branch", "Other Branch"),
		):
			with self.subTest(field=field, target=target):
				old = getattr(target, field)
				setattr(target, field, value)
				self.docs.side_effect = [self.ticket, self.station]
				with self.assertRaises(frappe.ValidationError):
					render_kitchen_ticket("KOT-1")
				setattr(target, field, old)
		self.render.assert_not_called()

	def test_action_context_includes_company_restaurant_and_station(self):
		for field in ("company", "restaurant", "kitchen_station"):
			self.cancellation_event(**{field: "Other"})
			with self.assertRaises(frappe.ValidationError):
				render_kitchen_ticket("KOT-1", action="KACT-1")
		self.render.assert_not_called()

	def test_saved_delta_lines_keep_original_customizations_and_parent_identity(self):
		for action in ("Cancel Items", "Stop Preparation"):
			self.cancellation_event(action=action)
			self.ticket.items[0].parent_line_id = "parent"
			render_kitchen_ticket("KOT-1", action="KACT-1")
			line = self.ticket.print_action.lines[0]
			self.assertEqual((line.line_id, line.parent_line_id, line.qty), ("dish", "parent", 1))
			self.assertEqual((line.note, line.modifiers), ("No sugar", '[{"label":"Strong"}]'))
			self.assertEqual(self.ticket.items[0].qty, 3)

	def test_repeated_cancellations_and_reprint_preserve_each_saved_delta(self):
		for event_name in ("KACT-1", "KACT-2", "KACT-1"):
			event = self.cancellation_event(name=event_name)
			render_kitchen_ticket("KOT-1", action=event_name)
			self.assertEqual(self.ticket.print_action.name, event_name)
			self.assertEqual(self.ticket.print_action.lines[0].qty, 1)
			self.assertEqual(self.ticket.items[0].qty, 3)
			event.save.assert_not_called()
		self.ticket.save.assert_not_called()
		self.ticket.submit.assert_not_called()

	def test_bad_payload_shapes_and_invalid_quantities_never_render(self):
		for payload in (
			"[]",
			"null",
			"3",
			'"text"',
			"{bad",
			'{"deltas":[]}',
			'{"deltas":{"dish":true}}',
			'{"deltas":{"dish":0}}',
			'{"deltas":{"dish":"inf"}}',
			'{"deltas":{"dish":null}}',
		):
			with self.subTest(payload=payload):
				self.cancellation_event(item_quantities=payload)
				with self.assertRaises(frappe.ValidationError):
					render_kitchen_ticket("KOT-1", action="KACT-1")
		self.render.assert_not_called()

	def test_correction_uses_saved_before_and_after_with_unchanged_modifiers(self):
		for before, after in (("No sugar", "Extra sugar"), ("No sugar", ""), ("", "No sugar")):
			self.cancellation_event(
				action="Update preparation notes",
				item_quantities=json.dumps(dict(line_id="dish", before=before, after=after)),
			)
			render_kitchen_ticket("KOT-1", action="KACT-1")
			line = self.ticket.print_action.lines[0]
			self.assertEqual((line.before, line.after), (before, after))
			self.assertEqual(line.modifiers, '[{"label":"Strong"}]')
			self.assertEqual(self.ticket.items[0].note, "No sugar")

	def test_correction_rejects_invalid_or_missing_saved_values(self):
		for changes in (
			{"line_id": []},
			{"line_id": "unknown"},
			{"before": None},
			{"after": 1},
			{"before": ["No sugar"]},
		):
			payload = dict(line_id="dish", before="No sugar", after="Extra sugar") | changes
			self.cancellation_event(action="Update preparation notes", item_quantities=json.dumps(payload))
			with self.assertRaises(frappe.ValidationError):
				render_kitchen_ticket("KOT-1", action="KACT-1")
		self.cancellation_event(
			action="Update preparation notes", item_quantities='{"line_id":"dish","after":"No sugar"}'
		)
		with self.assertRaises(frappe.ValidationError):
			render_kitchen_ticket("KOT-1", action="KACT-1")
		self.render.assert_not_called()

	def test_cancel_remake_requires_cancelled_replacement_event(self):
		for replacement, status in ((None, "Cancelled"), ("KOT-0", "Sent"), ("KOT-0", "Cancelled")):
			event = self.cancellation_event(action="Cancel Remake", item_quantities='{"deltas":{}}')
			event.to_status = status
			self.ticket.get.return_value = replacement
			if replacement and status == "Cancelled":
				render_kitchen_ticket("KOT-1", action="KACT-1")
				self.assertEqual(self.ticket.print_action.lines, [])
			else:
				with self.assertRaises(frappe.ValidationError):
					render_kitchen_ticket("KOT-1", action="KACT-1")

	def test_delivery_identity_and_kind_are_preserved_without_lookup(self):
		delivery = dict(name="JOB-1", attempt=2, kind="ADD-ON ROUND")
		render_kitchen_ticket("KOT-1", delivery=delivery)
		self.assertEqual(self.ticket.print_delivery, delivery)
		self.assertEqual(self.ticket.print_kind, "ADD-ON ROUND")
		self.kind.assert_not_called()


class TestKitchenPrintTemplate(TestCase):
	def test_delivery_hides_internal_job_id_but_preserves_retry_warning(self):
		path = (
			Path(__file__).parents[1] / "vunapos/print_format/kitchen_order_ticket/kitchen_order_ticket.json"
		)
		template = Environment(autoescape=False).from_string(json.loads(path.read_text())["html"])
		doc = SimpleNamespace(
			station_label="Kitchen",
			service_type="Takeaway",
			table_labels="",
			name="KOT-1",
			sales_order="SO-1",
			print_action=SimpleNamespace(
				action="Cancel Order",
				occurred_at="2026-11-27 08:00",
				actor="Waiter",
				reason="Cancelled",
				lines=[],
			),
			items=[],
		)
		for attempt in (1, 2):
			doc.print_delivery = SimpleNamespace(name="internal-random-hash", attempt=attempt)
			html = template.render(
				doc=doc,
				_=lambda value: value,
				frappe=SimpleNamespace(utils=SimpleNamespace(get_system_timezone=lambda: "Africa/Nairobi")),
			)
			self.assertNotIn("internal-random-hash", html)
			self.assertIn("KOT-1", html)
			self.assertEqual("RETRY — CHECK FOR AN EARLIER COPY" in html, attempt > 1)

	def test_escapes_notes_and_marks_cancelled_replacement_as_manual_copy(self):
		path = (
			Path(__file__).parents[1] / "vunapos/print_format/kitchen_order_ticket/kitchen_order_ticket.json"
		)
		format_doc = json.loads(path.read_text())
		row = SimpleNamespace(
			line_id="dish",
			parent_line_id=None,
			qty=2,
			uom="Box",
			item_name="Tea <special>",
			note='<img src=x onerror="alert(1)">',
			modifiers='[{"label":"<script>bad()</script>"}]',
		)
		addon = SimpleNamespace(
			line_id="extra",
			parent_line_id="dish",
			qty=1,
			uom="Cup",
			item_name="Milk",
			note="",
			modifiers="[]",
		)
		doc = SimpleNamespace(
			station_label="Grill",
			name="KOT-1",
			status="Cancelled",
			remake_of="KOT-0",
			remake_reason="Wrong dish",
			restaurant="Restaurant A",
			branch="Branch A",
			sales_order="SO-1",
			service_type="Dine In",
			table_labels="4",
			sent_at="2026-11-19 12:00",
			waiter="Waiter",
			sent_by="Waiter",
			order_note="No onions",
			items=[row, addon],
		)
		html = (
			Environment(autoescape=False)
			.from_string(format_doc["html"])
			.render(
				doc=doc,
				_=lambda value: value,
				frappe=SimpleNamespace(
					utils=SimpleNamespace(parse_json=json.loads, get_system_timezone=lambda: "Asia/Kolkata")
				),
			)
		)
		for text in (
			"MANUAL COPY",
			"CANCELLED — DO NOT PREPARE",
			"REPLACEMENT",
			"Original instructions",
			"2 \u00d7 Tea &lt;special&gt; (Box)",
			"Add-on",
			"For: Tea &lt;special&gt;",
			"No onions",
		):
			self.assertIn(text, html)
		self.assertNotIn("<img", html)
		self.assertNotIn("<script", html)
		self.assertIn("&lt;script&gt;", html)
		self.assertNotIn("Grand total", html)

	def test_cancellation_prints_only_event_lines_and_escapes_reason(self):
		path = (
			Path(__file__).parents[1] / "vunapos/print_format/kitchen_order_ticket/kitchen_order_ticket.json"
		)
		doc = SimpleNamespace(
			station_label="Kitchen",
			service_type="Takeaway",
			table_labels="",
			name="KOT-1",
			sales_order="SO-1",
			items=[SimpleNamespace(item_name="DO NOT PRINT ORIGINAL")],
			print_action=SimpleNamespace(
				name="KACT-1",
				action="Cancel Items",
				occurred_at="2026-11-20 12:00",
				actor="Waiter",
				reason="<script>unsafe</script>",
				lines=[SimpleNamespace(qty=1, uom="Nos", item_name="Tea")],
			),
		)
		html = (
			Environment(autoescape=False)
			.from_string(json.loads(path.read_text())["html"])
			.render(
				doc=doc,
				_=lambda x: x,
				frappe=SimpleNamespace(
					utils=SimpleNamespace(parse_json=json.loads, get_system_timezone=lambda: "Asia/Kolkata")
				),
			)
		)
		self.assertIn("1 \u00d7 Tea", html)
		self.assertIn("KACT-1", html)
		self.assertNotIn("DO NOT PRINT ORIGINAL", html)
		self.assertNotIn("<script>", html)
		self.assertIn("&lt;script&gt;", html)


class TestKitchenRoundHeading(TestCase):
	def test_saved_print_kind_is_authoritative(self):
		from vunapos.services.print_service import _kitchen_ticket_kind

		for kind in ("NEW ORDER", "ADD-ON ROUND"):
			with patch("frappe.db", new=Mock()) as db, patch("frappe.qb", new=Mock()) as qb:
				db.get_value.return_value = kind
				self.assertEqual(_kitchen_ticket_kind(SimpleNamespace(name="KOT-1")), kind)
				qb.get_query.assert_not_called()

	def test_kds_only_ticket_uses_existing_earlier_round_rule(self):
		from vunapos.services.print_service import _kitchen_ticket_kind

		doc = SimpleNamespace(
			name="KOT-1", restaurant_session="VISIT-1", sales_order="SO-2", creation="2026-12-02 12:00"
		)
		for earlier, kind in (([], "NEW ORDER"), ([{"name": "KOT-0"}], "ADD-ON ROUND")):
			with patch("frappe.db", new=Mock()) as db, patch("frappe.qb", new=Mock()) as qb:
				db.get_value.return_value = None
				qb.get_query.return_value.run.return_value = earlier
				self.assertEqual(_kitchen_ticket_kind(doc), kind)
				self.assertEqual(
					qb.get_query.call_args.kwargs["filters"],
					dict(
						restaurant_session="VISIT-1",
						sales_order=["!=", "SO-2"],
						docstatus=1,
						creation=["<", doc.creation],
					),
				)
				self.assertNotIn("for_update", qb.get_query.call_args.kwargs)


class TestKitchenDesigns(TestCase):
	def setUp(self):
		path = (
			Path(__file__).parents[1] / "vunapos/print_format/kitchen_order_ticket/kitchen_order_ticket.json"
		)
		self.format = json.loads(path.read_text())
		self.template = Environment(autoescape=False).from_string(self.format["html"])
		self.row = SimpleNamespace(
			line_id="dish",
			parent_line_id=None,
			item_name="Burger",
			qty=3,
			uom="Nos",
			modifiers='[{"label":"Medium"}]',
			note="No onions",
		)
		self.doc = SimpleNamespace(
			name="KOT-1",
			sales_order="SO-1",
			restaurant="Restaurant A",
			branch="Branch A",
			station_label="Grill",
			service_type="Dine In",
			table_labels="4",
			sent_at="2026-12-02 12:30",
			waiter="Alex",
			sent_by="Alex",
			status="Sent",
			remake_of=None,
			remake_reason=None,
			order_note="Serve together",
			print_action=None,
			print_delivery=dict(),
			print_kind="NEW ORDER",
			items=[self.row],
		)

	def render(self, action=None, manual=False, **changes):
		self.doc.print_delivery = (
			None if manual else SimpleNamespace(name="PRIVATE-JOB-ID", attempt=1, kind="NEW ORDER")
		)
		if action:
			line = SimpleNamespace(**vars(self.row) | dict(qty=1, before="No onions", after="Extra onions"))
			self.doc.print_action = SimpleNamespace(
				name="ACT-1",
				action=action,
				occurred_at="2026-12-02 12:35",
				actor="Sam",
				reason="Guest request",
				lines=[line],
			)
		for key, value in changes.items():
			setattr(self.doc, key, value)
		return self.template.render(
			doc=self.doc,
			_=lambda value: value,
			frappe=SimpleNamespace(
				utils=SimpleNamespace(parse_json=json.loads, get_system_timezone=lambda: "Africa/Nairobi")
			),
		)

	def test_automatic_order_and_round_have_plain_headings_and_no_copy_warning(self):
		for kind in ("NEW ORDER", "ADD-ON ROUND"):
			html = self.render(print_kind=kind)
			self.assertIn(f'<div class="kot-event">{kind}</div>', html)
			self.assertNotIn('class="kot-banner"', html)
			self.assertNotIn("MANUAL COPY", html)
			self.assertLess(html.index("No onions"), html.index("KOT-1"))

	def test_takeaway_heading_replaces_table(self):
		html = self.render(service_type="Takeaway", table_labels="")
		self.assertIn('<div class="kot-table">TAKEAWAY</div>', html)

	def test_every_action_has_distinct_heading_and_original_item_rules(self):
		for action, heading, qty in (
			("Cancel Items", "CANCEL ITEMS", 1),
			("Cancel Order", "ORDER CANCELLED", 3),
			("Stop Preparation", "STOP PREPARATION", 1),
			("Cancel Remake", "REPLACEMENT CANCELLED", 3),
		):
			with self.subTest(action=action):
				html = self.render(action=action)
				self.assertIn(heading, html)
				self.assertIn(f"{qty} \u00d7 Burger", html)
				self.assertIn("Original instructions", html)
				self.assertIn("Medium", html)
				self.assertIn("No onions", html)
				self.assertEqual("Original ticket contents" in html, qty == 3)
				self.assertNotIn(f"{4 - qty} \u00d7 Burger", html)

	def test_replacement_includes_both_references_and_reason_follows_items(self):
		html = self.render(remake_of="KOT-0", remake_reason="Wrong preparation")
		self.assertIn("REPLACEMENT", html)
		self.assertIn("Original KOT: KOT-0", html)
		self.assertLess(html.index("No onions"), html.index("Wrong preparation"))

	def test_corrections_show_saved_before_after_and_unchanged_modifiers(self):
		for before, after, expected_before, expected_after in (
			("No onions", "Extra onions", "No onions", "Extra onions"),
			("No onions", "", "No onions", "Note removed"),
			("", "No onions", "No previous note", "No onions"),
		):
			self.render(action="Update preparation notes")
			self.doc.print_action.lines[0].before = before
			self.doc.print_action.lines[0].after = after
			html = self.render()
			self.assertIn(expected_before, html)
			self.assertIn(expected_after, html)
			self.assertIn("Medium", html)
			self.assertNotIn("3 \u00d7 Burger", html)
			self.assertIn("Instructions only — no additional preparation.", html)

	def test_manual_warning_precedes_original_action_heading(self):
		for action, warning, heading in (
			("Cancel Items", "MANUAL COPY — NOT AN ADDITIONAL CANCELLATION", "CANCEL ITEMS"),
			(
				"Update preparation notes",
				"MANUAL COPY — NOT AN ADDITIONAL CORRECTION",
				"MODIFIED INSTRUCTIONS",
			),
		):
			html = self.render(action=action, manual=True)
			self.assertLess(html.index(warning), html.index(heading))
			self.assertIn("Check KDS for current state before acting.", html)
			self.assertIn("ACT-1", html)

	def test_manual_add_on_round_retains_heading_and_cancelled_status_warning(self):
		html = self.render(manual=True, print_kind="ADD-ON ROUND", status="Cancelled")
		self.assertLess(html.index("MANUAL COPY — NOT A NEW ORDER"), html.index("ADD-ON ROUND"))
		self.assertIn("CANCELLED — DO NOT PREPARE", html)

	def test_retry_warning_comes_first_without_internal_job_identity(self):
		html = self.render(print_delivery=SimpleNamespace(name="PRIVATE-JOB-ID", attempt=2, kind="NEW ORDER"))
		self.assertLess(html.index("RETRY — CHECK FOR AN EARLIER COPY"), html.index("NEW ORDER"))
		self.assertNotIn("PRIVATE-JOB-ID", html)
		self.assertNotIn("MANUAL COPY", html)

	def test_distinct_customized_lines_add_on_association_and_no_empty_boxes(self):
		second = SimpleNamespace(**vars(self.row) | dict(line_id="second", qty=1, note="Extra onions"))
		addon = SimpleNamespace(
			**vars(self.row)
			| dict(
				line_id="extra", parent_line_id="second", qty=1, item_name="Cheddar", modifiers="[]", note=""
			)
		)
		second.modifiers = '[{"label":"Medium"},{"label":"Cheddar", "addon_item":"Cheddar"}]'
		html = self.render(items=[self.row, second, addon])
		self.assertIn("No onions", html)
		self.assertIn("Extra onions", html)
		self.assertEqual(html.count("Cheddar"), 1)
		self.assertIn("For: Burger", html)
		self.assertEqual(html.count('class="kot-instructions"'), 2)

	def test_all_dynamic_instruction_and_reference_text_is_escaped(self):
		unsafe = '<script>alert("x")</script>'
		self.row.item_name = unsafe
		self.row.note = unsafe
		self.row.modifiers = json.dumps([dict(label=unsafe)])
		self.render(action="Update preparation notes")
		for field in ("before", "after"):
			setattr(self.doc.print_action.lines[0], field, unsafe)
		self.doc.print_action.reason = unsafe
		self.doc.print_action.name = unsafe
		html = self.render(
			name=unsafe,
			sales_order=unsafe,
			remake_of=unsafe,
			order_note=unsafe,
			station_label=unsafe,
			table_labels=unsafe,
		)
		self.assertNotIn("<script>", html)
		self.assertGreaterEqual(html.count("&lt;script&gt;"), 10)

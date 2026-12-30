import sys
from unittest import TestCase
from unittest.mock import MagicMock, patch

import frappe

from vunapos.services import transport_return_service as service
from vunapos.setup.utils import custom_field_definitions


class TestTransportReturnService(TestCase):
	def setUp(self):
		self.profile = frappe._dict(name="Till", company="Company", warehouse="Depot")

	def test_source_search_uses_transport_availability_and_pos_invoice_scope(self):
		source = frappe._dict(
			name="INV",
			doctype="Sales Invoice",
			customer="ABC",
			customer_name="ABC Corp",
			posting_date="2026-12-28",
		)
		available = MagicMock(side_effect=[iter([]), iter([{"item_code": "Milk"}])])
		with (
			patch.object(service, "_context", return_value=self.profile),
			patch(
				"frappe.get_list", side_effect=[[frappe._dict(name="USED"), frappe._dict(name="INV")], []]
			) as listing,
			patch.object(service, "_source", return_value=source) as validate,
			patch("frappe.new_doc", return_value=MagicMock()),
			patch.dict(
				sys.modules,
				{
					"vuna_transport.services.execution.return_source_items_service": MagicMock(
						_available_items=available
					)
				},
			),
		):
			rows = service.sources("Till", "Customer", "ABC")
			self.assertEqual([row["name"] for row in rows], ["INV"])
			filters = listing.call_args_list[0].kwargs["filters"]
			self.assertIn(["pos_profile", "=", "Till"], filters)
			self.assertIn(["vunapos_invoice", "=", 1], filters)
			self.assertIn(["customer_name", "like", "%ABC%"], listing.call_args_list[0].kwargs["or_filters"])
			self.assertEqual(validate.call_count, 2)
			self.assertEqual(available.call_count, 2)

	def test_depot_source_search_is_restricted_to_received_profile_warehouse(self):
		available = MagicMock()
		with (
			patch.object(service, "_context", return_value=self.profile),
			patch("frappe.get_list", return_value=[]) as listing,
			patch.dict(
				sys.modules,
				{
					"vuna_transport.services.execution.return_source_items_service": MagicMock(
						_available_items=available
					),
				},
			),
		):
			self.assertEqual(service.sources("Till", "Depot"), [])
			self.assertIn(
				["Stock Entry Detail", "t_warehouse", "=", "Depot"], listing.call_args.kwargs["filters"]
			)
			self.assertIn(["add_to_transit", "=", 0], listing.call_args.kwargs["filters"])
		available.assert_not_called()

	def test_source_search_never_bypasses_disabled_profile(self):
		with (
			patch.object(service, "_context", side_effect=frappe.PermissionError),
			patch("frappe.get_list") as listing,
			self.assertRaises(frappe.PermissionError),
		):
			service.sources("Till", "Customer")
		listing.assert_not_called()

	def test_history_is_permission_filtered_profile_scoped_and_bounded(self):
		with (
			patch("vunapos.services.profile_service.resolve_pos_profile", return_value=self.profile),
			patch.object(service, "profile_capabilities", return_value={"customer": True, "depot": False}),
			patch("frappe.get_list", return_value=[]) as listing,
		):
			service.history("Till", "1", "ABC", -10)
			args = listing.call_args.kwargs
			self.assertEqual(
				args["filters"],
				{
					"vunapos_return_profile": "Till",
					"company": "Company",
					"return_context": ["in", ["Customer"]],
					"docstatus": 1,
				},
			)
			self.assertEqual(args["start"], 0)
			self.assertEqual(args["page_length"], 21)
			self.assertIn(["customer", "like", "%ABC%"], args["or_filters"])

	def test_history_default_includes_all_statuses_and_cancelled_can_be_filtered(self):
		with (
			patch("vunapos.services.profile_service.resolve_pos_profile", return_value=self.profile),
			patch.object(service, "profile_capabilities", return_value={"customer": True, "depot": False}),
			patch("frappe.get_list", return_value=[]) as listing,
		):
			service.history("Till")
			self.assertEqual(listing.call_args.kwargs["filters"]["docstatus"], ["in", [0, 1, 2]])
			service.history("Till", "all")
			self.assertEqual(listing.call_args.kwargs["filters"]["docstatus"], ["in", [0, 1, 2]])
			service.history("Till", "2")
			self.assertEqual(listing.call_args.kwargs["filters"]["docstatus"], 2)

	def test_history_denies_disabled_profiles_and_invalid_status(self):
		with patch("vunapos.services.profile_service.resolve_pos_profile", return_value=self.profile):
			with (
				patch.object(
					service, "profile_capabilities", return_value={"customer": False, "depot": False}
				),
				self.assertRaises(frappe.PermissionError),
			):
				service.history("Till")
			with (
				patch.object(
					service, "profile_capabilities", return_value={"customer": True, "depot": False}
				),
				self.assertRaises(frappe.ValidationError),
			):
				service.history("Till", "not-a-status")

	def test_customer_and_draft_requests_never_offer_stock_creation(self):
		for context, status in (("Customer", 1), ("Depot", 0), ("Depot", 2)):
			self.assertFalse(
				service._stock_actions(frappe._dict(return_context=context, docstatus=status))[
					"can_create_stock_entry"
				]
			)

	def test_transfer_capability_requires_stock_read_permission_and_profile_switch(self):
		request = frappe._dict(return_context="Depot", docstatus=1, vunapos_return_profile="Till")
		actions = MagicMock()
		actions.get_return_action_context.return_value = {"actions": {"receive": {"allowed": True}}}
		linked = MagicMock()
		linked.linked_documents.return_value = []
		for enabled, permitted in ((True, True), (True, False), (False, True)):
			with (
				patch.dict(
					sys.modules,
					{
						"vuna_transport.services.execution.return_action_service": actions,
						"vuna_transport.services.execution.multi_source_return_service": linked,
					},
				),
				patch(
					"frappe.get_doc", return_value=frappe._dict(vunapos_allow_stock_entry_creation=enabled)
				),
				patch("frappe.has_permission", return_value=permitted) as permission,
			):
				self.assertEqual(
					service._stock_actions(request)["can_create_stock_entry"], enabled and permitted
				)
				permission.assert_called_once_with("Stock Entry", "read")

	def test_stock_creator_revalidates_and_never_submits(self):
		request = MagicMock()
		request.name = "RET-1"
		creator = MagicMock(return_value=[{"doctype": "Stock Entry", "name": "STE-1"}])
		with (
			patch.object(service, "_request", return_value=(self.profile, request)) as scope,
			patch.object(service, "_stock_actions", return_value={"can_create_stock_entry": True}),
			patch.object(
				service, "_details", return_value={"stock_entries": [{"name": "STE-1", "docstatus": 0}]}
			),
			patch.dict(
				sys.modules,
				{
					"vuna_transport.services.execution.return_action_service": MagicMock(
						get_return_action_context=MagicMock(return_value={"document_workflow": True})
					),
					"vuna_transport.services.execution.multi_source_return_service": MagicMock(
						create_return_documents=creator
					),
				},
			),
		):
			result = service.create_stock_entry("Till", "RET-1", "revision")
			scope.assert_called_once_with("Till", "RET-1", write=True, modified="revision")
			creator.assert_called_once_with("RET-1")
			request.reload.assert_called_once()
			request.submit.assert_not_called()
			self.assertEqual(result["stock_entries"][0]["docstatus"], 0)

	def test_stock_creator_denies_unavailable_action(self):
		with (
			patch.object(service, "_request", return_value=(self.profile, MagicMock())),
			patch.object(service, "_stock_actions", return_value={"can_create_stock_entry": False}),
			self.assertRaises(frappe.PermissionError),
		):
			service.create_stock_entry("Till", "RET", "revision")

	def test_return_transfer_editor_preserves_rows_and_source_links(self):
		from vunapos.services import stock_entry_creation as stock

		row = frappe._dict(
			name="ROW",
			item_code="ITEM",
			qty=5,
			uom="Nos",
			vuna_return_request_item="RET-ROW",
			ste_detail="SOURCE-ROW",
			batch_no=None,
			serial_no=None,
			serial_and_batch_bundle=None,
		)
		doc = MagicMock(items=[row], from_warehouse="Source", to_warehouse="Target")
		meta = MagicMock()
		meta.get_permitted_fieldnames.return_value = ["qty"]
		with (
			patch("frappe.get_meta", return_value=meta),
			patch("frappe.get_cached_value", return_value=0),
			patch.object(stock, "fields", return_value=[{"name": "remarks", "type": "Text"}]),
			patch.object(stock, "result", return_value={"name": "STE"}),
		):
			stock._save_return_transfer(
				doc,
				"Source",
				"Target",
				[{"row_id": "ROW", "item_code": "ITEM", "qty": 3, "uom": "Nos"}],
				[],
				{"remarks": "Partial"},
			)
			self.assertIs(doc.items[0], row)
			self.assertEqual(row.qty, 3)
			self.assertEqual(row.vuna_return_request_item, "RET-ROW")
			self.assertEqual(row.ste_detail, "SOURCE-ROW")
			doc.save.assert_called_once()
			with self.assertRaises(frappe.ValidationError):
				stock._save_return_transfer(doc, "Other", "Target", [], [], {})
			with self.assertRaises(frappe.ValidationError):
				stock._save_return_transfer(doc, "Source", "Target", [{"row_id": "FOREIGN"}], [], {})
			row.batch_no = "BATCH"
			with self.assertRaises(frappe.ValidationError):
				stock._save_return_transfer(
					doc,
					"Source",
					"Target",
					[{"row_id": "ROW", "item_code": "ITEM", "qty": 2, "uom": "Nos"}],
					[],
					{},
				)

	def test_profile_controls_default_off_and_do_not_change_immediate_returns(self):
		fields = {row["fieldname"]: row for row in custom_field_definitions()["POS Profile"]}
		for name in service.FIELDS.values():
			self.assertEqual(fields[name]["default"], "0")
		self.assertEqual(fields["vunapos_allow_returns"]["default"], "1")

	def test_absent_app_does_not_query_transport_permissions(self):
		with (
			patch("frappe.get_installed_apps", return_value=["vunapos"]),
			patch("frappe.has_permission") as permission,
		):
			self.assertEqual(
				service.profile_capabilities(self.profile),
				{"installed": False, "customer": False, "depot": False},
			)
			permission.assert_not_called()

	def test_missing_or_false_flags_are_disabled(self):
		with (
			patch("frappe.get_installed_apps", return_value=["vuna_transport"]),
			patch("frappe.has_permission", return_value=True),
		):
			for value in (None, 0, "0"):
				self.profile.update({field: value for field in service.FIELDS.values()})
				self.assertFalse(service.profile_capabilities(self.profile)["customer"])
				self.assertFalse(service.profile_capabilities(self.profile)["depot"])

	def test_customer_and_depot_controls_are_independent(self):
		with (
			patch("frappe.get_installed_apps", return_value=["vuna_transport"]),
			patch("frappe.has_permission", return_value=True),
		):
			self.profile.vunapos_allow_customer_return_requests = 1
			self.assertTrue(service.profile_capabilities(self.profile)["customer"])
			self.assertFalse(service.profile_capabilities(self.profile)["depot"])
			self.profile.vunapos_allow_customer_return_requests = 0
			self.profile.vunapos_allow_depot_return_requests = 1
			self.assertFalse(service.profile_capabilities(self.profile)["customer"])
			self.assertTrue(service.profile_capabilities(self.profile)["depot"])

	def test_flags_never_grant_permission(self):
		self.profile.update({field: 1 for field in service.FIELDS.values()})
		for denied in ("read", "create"):
			with (
				patch("frappe.get_installed_apps", return_value=["vuna_transport"]),
				patch("frappe.has_permission", side_effect=lambda dt, permission: permission != denied),
			):
				result = service.profile_capabilities(self.profile)
				self.assertFalse(result["customer"])
				self.assertFalse(result["depot"])

	def test_context_resolves_authorized_profile_before_transport_access(self):
		with (
			patch("vunapos.services.profile_service.resolve_pos_profile", side_effect=frappe.PermissionError),
			patch.object(service, "profile_capabilities") as capability,
		):
			with self.assertRaises(frappe.PermissionError):
				service._context("Other till", "Customer")
			capability.assert_not_called()

	def test_direct_calls_cannot_bypass_installation_or_flags(self):
		for result in ({"installed": False}, {"installed": True, "customer": False}):
			with (
				patch("vunapos.services.profile_service.resolve_pos_profile", return_value=self.profile),
				patch.object(service, "profile_capabilities", return_value=result),
			):
				with self.assertRaises(frappe.PermissionError):
					service.preview("Till", "Customer", "Sales Invoice", "Invoice")

	def invoice(self, **values):
		doc = MagicMock()
		doc.name, doc.company, doc.docstatus = "Invoice", "Company", 1
		doc.doctype, doc.customer = "Sales Invoice", "Customer"
		doc.get.side_effect = {"pos_profile": "Till", "vunapos_invoice": 1, **values}.get
		return doc

	def test_preview_delegates_to_transport_without_saving(self):
		loader = MagicMock()
		request = MagicMock()
		request.items = [
			frappe._dict(
				source_item="row",
				requested_return_qty=2,
				uom="Carton",
				conversion_factor=12,
				batch_no="B1",
				serial_no="S1\nS2",
				private_field="not exposed",
			)
		]
		request.get.side_effect = {"customer": "Customer", "source_warehouse": None}.get
		module = "vuna_transport.services.execution.return_source_items_service"
		with (
			patch.object(service, "_context", return_value=self.profile),
			patch.object(service, "_source", return_value=self.invoice()),
			patch("frappe.new_doc", return_value=request),
			patch.dict(sys.modules, {module: loader}),
		):
			result = service.preview("Till", "Customer", "Sales Invoice", "Invoice")
		loader.populate_source_items.assert_called_once_with(request)
		request.insert.assert_not_called()
		request.save.assert_not_called()
		request.submit.assert_not_called()
		self.assertEqual(result["items"][0]["requested_return_qty"], 2)
		self.assertEqual(result["items"][0]["uom"], "Carton")
		self.assertEqual(result["items"][0]["serial_no"], "S1\nS2")
		self.assertNotIn("private_field", result["items"][0])

	def test_save_retry_returns_same_draft_and_rejects_changed_payload(self):
		profile = frappe._dict(name="Till", company="Company")
		request = MagicMock(name="Return draft")
		warehouse = MagicMock(company="Company", is_group=0, disabled=0)
		warehouse.name = "Returns"
		with (
			patch.object(service, "_context", return_value=profile),
			patch.object(service, "_source"),
			patch.object(service, "_prepare", return_value=request) as prepare,
			patch.object(service, "_selected_items"),
			patch.object(service, "_details", return_value={"name": "RET-1", "docstatus": 0}),
			patch.object(service, "_request", return_value=(profile, request)),
			patch("frappe.get_doc", return_value=warehouse),
			patch.object(frappe.db, "get_value", return_value=None) as lookup,
		):
			args = ("Till", "Depot", "Stock Entry", "Receipt", [{"qty": 1}], "Returns")
			kwargs = {"idempotency_key": "unique-return-key", "delivery_method": "Company delivery"}
			first = service.save(*args, **kwargs)
			request.insert.assert_called_once()
			request.submit.assert_not_called()
			lookup.return_value = "RET-1"
			self.assertEqual(service.save(*args, **kwargs), first)
			prepare.assert_called_once()
			request.insert.assert_called_once()
			with self.assertRaises(frappe.ValidationError):
				service.save(*args, **{**kwargs, "delivery_method": "Other delivery"})
			request.insert.assert_called_once()

	def test_edit_preview_requires_same_source_and_draft_status(self):
		for status, origin in ((1, "Invoice"), (0, "Another invoice")):
			request = MagicMock(
				docstatus=status,
				vunapos_return_source_type="Sales Invoice",
				vunapos_return_source=origin,
				return_context="Customer",
			)
			with (
				patch.object(service, "_context"),
				patch.object(service, "_source"),
				patch.object(service, "_request", return_value=(None, request)),
				patch.object(service, "_prepare") as prepare,
				self.assertRaises(frappe.ValidationError),
			):
				service.preview("Till", "Customer", "Sales Invoice", "Invoice", name="RET-1")
			prepare.assert_not_called()

	def test_preview_preserves_transport_validation_errors(self):
		loader = MagicMock()
		loader.populate_source_items.side_effect = frappe.ValidationError("No eligible source items")
		module = "vuna_transport.services.execution.return_source_items_service"
		with (
			patch.object(service, "_context", return_value=self.profile),
			patch.object(service, "_source", return_value=self.invoice()),
			patch("frappe.new_doc"),
			patch.dict(sys.modules, {module: loader}),
			self.assertRaisesRegex(frappe.ValidationError, "No eligible source items"),
		):
			service.preview("Till", "Customer", "Sales Invoice", "Invoice")

	def test_invoice_requires_document_read_permission(self):
		doc = self.invoice()
		doc.check_permission.side_effect = frappe.PermissionError
		with patch("frappe.get_doc", return_value=doc), self.assertRaises(frappe.PermissionError):
			service._source(self.profile, "Customer", "Sales Invoice", "Invoice")

	def test_customer_source_is_profile_scoped(self):
		for overrides in ({"pos_profile": "Other"}, {"vunapos_invoice": 0}):
			with (
				patch("frappe.get_doc", return_value=self.invoice(**overrides)),
				self.assertRaises(frappe.PermissionError),
			):
				service._source(self.profile, "Customer", "Sales Invoice", "Invoice")

	def test_wrong_company_and_unsubmitted_invoices_are_rejected(self):
		doc = self.invoice()
		doc.company = "Other company"
		with patch("frappe.get_doc", return_value=doc), self.assertRaises(frappe.PermissionError):
			service._source(self.profile, "Customer", "Sales Invoice", "Invoice")
		doc.company, doc.docstatus = "Company", 0
		with patch("frappe.get_doc", return_value=doc), self.assertRaises(frappe.ValidationError):
			service._source(self.profile, "Customer", "Sales Invoice", "Invoice")

	def test_pos_invoice_is_not_silently_treated_as_sales_invoice(self):
		with patch("frappe.get_doc") as get_doc, self.assertRaises(frappe.ValidationError):
			service._source(self.profile, "Customer", "POS Invoice", "Invoice")
		get_doc.assert_not_called()

	def test_depot_source_must_receive_into_profile_warehouse(self):
		doc = self.invoice()
		doc.items = [frappe._dict(t_warehouse="Elsewhere", transfer_qty=4)]
		warehouse = frappe._dict(company="Company", is_group=0, disabled=0)
		warehouse.check_permission = MagicMock()
		with patch("frappe.get_doc", side_effect=[doc, warehouse]), self.assertRaises(frappe.ValidationError):
			service._source(self.profile, "Depot", "Stock Entry", "Receipt")
		doc.items[0].t_warehouse = "Depot"
		with patch("frappe.get_doc", side_effect=[doc, warehouse]):
			self.assertIs(service._source(self.profile, "Depot", "Stock Entry", "Receipt"), doc)

	def test_depot_add_to_transit_is_not_a_received_voucher(self):
		doc = self.invoice(add_to_transit=1)
		doc.items = [frappe._dict(t_warehouse="Depot", transfer_qty=4)]
		warehouse = MagicMock(company="Company", is_group=0, disabled=0)
		with patch("frappe.get_doc", side_effect=[doc, warehouse]), self.assertRaises(frappe.ValidationError):
			service._source(self.profile, "Depot", "Stock Entry", "Receipt")


class TestReturnRequestPersistence(TestCase):
	def row(self):
		return frappe._dict(
			source_document_type="Stock Entry",
			source_document="Receipt",
			source_item="Row",
			batch_no="B1",
			item_code="Milk",
			requested_return_qty=5,
			uom="Carton",
			conversion_factor=12,
		)

	def selected(self, **overrides):
		return dict(
			source_document_type="Stock Entry",
			source_document="Receipt",
			source_item="Row",
			batch_no="B1",
			qty=2,
			reason="Damaged packaging",
			**overrides,
		)

	def test_server_item_identity_and_conversion_are_preserved(self):
		request = MagicMock(items=[self.row()])
		service._selected_items(
			request, [self.selected(item_code="Different item", conversion_factor=999, uom="Nos")]
		)
		row = request.set.call_args.args[1][0]
		self.assertEqual(
			(row.item_code, row.uom, row.conversion_factor, row.requested_return_qty),
			("Milk", "Carton", 12, 2),
		)

	def test_invalid_overallocated_and_nonfinite_quantities_are_rejected(self):
		for qty in (0, -1, 6, "bad", float("nan"), float("inf")):
			value = self.selected()
			value["qty"] = qty
			with self.subTest(qty=qty), self.assertRaises(frappe.ValidationError):
				service._selected_items(MagicMock(items=[self.row()]), [value])

	def test_unknown_duplicate_and_reasonless_items_are_rejected(self):
		unknown, reasonless = self.selected(), self.selected()
		unknown["source_item"] = "Other row"
		reasonless["reason"] = " "
		for rows in ([], [unknown], [reasonless], [self.selected(), self.selected()]):
			with self.assertRaises(frappe.ValidationError):
				service._selected_items(MagicMock(items=[self.row()]), rows)

	def test_serial_selection_must_match_originals_and_stock_quantity(self):
		for serials in ("invented", "S1\nS1", "S1"):
			row = self.row()
			row.serial_no, row.conversion_factor = "S1\nS2\nS3", 1
			with self.assertRaises(frappe.ValidationError):
				service._selected_items(MagicMock(items=[row]), [self.selected(serial_no=serials)])
		row = self.row()
		row.serial_no, row.conversion_factor = "S1\nS2\nS3", 1
		request = MagicMock(items=[row])
		service._selected_items(request, [self.selected(serial_no="S1\nS3")])
		self.assertEqual(request.set.call_args.args[1][0].serial_no, "S1\nS3")

	def test_stale_request_cannot_be_written(self):
		request = MagicMock(return_context="Depot", modified="new")
		request.get.return_value = "Till"
		with (
			patch("frappe.get_doc", return_value=request),
			patch.object(service, "_context", return_value=frappe._dict(name="Till")),
			patch.object(service, "_source"),
			self.assertRaises(frappe.TimestampMismatchError),
		):
			service._request("Till", "Request", write=True, modified="old")

	def test_other_profiles_cannot_read_or_modify_request(self):
		request = MagicMock(return_context="Depot")
		request.get.return_value = "Other till"
		with (
			patch("frappe.get_doc", return_value=request),
			patch.object(service, "_context", return_value=frappe._dict(name="Till")),
			self.assertRaises(frappe.PermissionError),
		):
			service._request("Till", "Request")

	def test_workflow_cannot_be_bypassed_using_submit(self):
		request = MagicMock()
		with (
			patch.object(service, "_request", return_value=(None, request)),
			patch.object(
				service,
				"_actions",
				return_value={
					"workflow": "Approval",
					"actions": [{"action": "Send for approval"}],
					"can_submit": False,
				},
			),
			patch("frappe.model.workflow.apply_workflow") as apply,
			self.assertRaises(frappe.PermissionError),
		):
			service.perform_action("Till", "Request", "submit", "now")
		apply.assert_not_called()
		request.submit.assert_not_called()

	def test_permitted_workflow_delegates_and_reloads(self):
		request = MagicMock()
		with (
			patch.object(service, "_request", return_value=(None, request)),
			patch.object(
				service,
				"_actions",
				return_value={
					"workflow": "Approval",
					"actions": [{"action": "Send for approval"}],
					"can_submit": False,
				},
			),
			patch("frappe.model.workflow.apply_workflow") as apply,
			patch.object(service, "_details", return_value={"status": "Pending"}),
		):
			self.assertEqual(
				service.perform_action("Till", "Request", "Send for approval", "now"), {"status": "Pending"}
			)
		apply.assert_called_once_with(request, "Send for approval")
		request.reload.assert_called_once()
		request.submit.assert_not_called()

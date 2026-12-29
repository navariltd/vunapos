"""Optional, profile-scoped Vuna Transport return request integration.

Transport owns eligibility and the return lifecycle. Import it only after the
site installation gate; installations without it must continue to bootstrap.
"""

import hashlib
import json
import math

import frappe
from frappe import _
from frappe.utils import cint, flt

FIELDS = {
	"Customer": "vunapos_allow_customer_return_requests",
	"Depot": "vunapos_allow_depot_return_requests",
}


def profile_capabilities(profile):
	installed = "vuna_transport" in frappe.get_installed_apps()
	result = {"installed": installed, "customer": False, "depot": False}
	if not installed:
		return result
	can_request = frappe.has_permission("Return Request", "read")
	if can_request:
		can_request = frappe.has_permission("Return Request", "create")
	for context, field in FIELDS.items():
		result[context.lower()] = can_request and bool(cint(profile.get(field)))
	return result


def _context(pos_profile, context):
	# Local import avoids profile DTO / profile service initialization cycles.
	from vunapos.services.profile_service import resolve_pos_profile

	profile = resolve_pos_profile(pos_profile)
	if context not in FIELDS:
		frappe.throw(_("Choose customer or depot return."))
	capabilities = profile_capabilities(profile)
	if not capabilities["installed"]:
		frappe.throw(_("Vuna Transport is not installed on this site."), frappe.PermissionError)
	if not capabilities[context.lower()]:
		frappe.throw(
			_("Return requests are disabled for this POS Profile or your user does not have permission."),
			frappe.PermissionError,
		)
	return profile


def capabilities(pos_profile, context=None, source_doctype=None, source_name=None):
	from vunapos.services.profile_service import resolve_pos_profile

	profile = resolve_pos_profile(pos_profile)
	result = profile_capabilities(profile)
	if context in FIELDS and result[context.lower()] and source_doctype and source_name:
		try:
			_source(profile, context, source_doctype, source_name)
		except (frappe.ValidationError, frappe.PermissionError):
			result[context.lower()] = False
	return result


def _source(profile, context, source_doctype, source_name):
	if source_doctype == "POS Invoice":
		frappe.throw(
			_(
				"Vuna Transport does not support return requests against POS Invoices yet. No request was created."
			)
		)
	expected = "Sales Invoice" if context == "Customer" else "Stock Entry"
	if source_doctype != expected:
		frappe.throw(_("Select an eligible invoice or received stock entry."))
	source = frappe.get_doc(source_doctype, source_name)
	source.check_permission("read")
	if source.company != profile.company:
		frappe.throw(_("This document is not available for this POS Profile."), frappe.PermissionError)
	if source.docstatus != 1 or source.get("is_return"):
		frappe.throw(_("Select a submitted document that is not a return."))
	if context == "Customer":
		if source.get("pos_profile") != profile.name or not source.get("vunapos_invoice"):
			frappe.throw(_("This invoice is not available for this POS Profile."), frappe.PermissionError)
	else:
		warehouse = frappe.get_doc("Warehouse", profile.warehouse)
		warehouse.check_permission("read")
		if warehouse.company != profile.company or warehouse.is_group or warehouse.disabled:
			frappe.throw(_("The POS Profile must use an enabled company warehouse."))
		if source.get("add_to_transit") or not any(
			row.get("t_warehouse") == profile.warehouse and flt(row.get("transfer_qty")) > 0
			for row in source.items
		):
			frappe.throw(_("Select a stock entry that received goods into this POS Profile's warehouse."))
	return source


def _prepare(profile, context, source, request=None):
	from vuna_transport.services.execution.return_source_items_service import populate_source_items

	request = request or frappe.new_doc("Return Request")
	request.company = profile.company
	request.return_context = context
	request.customer = source.customer if context == "Customer" else None
	request.source_warehouse = profile.warehouse if context == "Depot" else None
	request.set("items", [])
	request.set("source_documents", [])
	request.set("invoice_references", [])
	request.append("source_documents", {"document_type": source.doctype, "source_document": source.name})
	populate_source_items(request)
	return request


def preview(pos_profile, context, source_doctype, source_name, name=None):
	"""Prepare an unsaved transport request; never approve, refund or move stock."""
	profile = _context(pos_profile, context)
	source = _source(profile, context, source_doctype, source_name)
	existing = None
	if name:
		_profile, existing = _request(pos_profile, name)
		existing.check_permission("write")
		if existing.docstatus != 0 or (
			existing.vunapos_return_source_type,
			existing.vunapos_return_source,
			existing.return_context,
		) != (source_doctype, source_name, context):
			frappe.throw(_("Only a draft request with the same source can be edited."))
	request = _prepare(profile, context, source, existing)
	fields = (
		"source_document_type",
		"source_document",
		"source_item",
		"item_code",
		"item_name",
		"requested_return_qty",
		"delivered_qty",
		"uom",
		"stock_uom",
		"conversion_factor",
		"batch_no",
		"serial_no",
	)
	return {
		"context": context,
		"source_doctype": source.doctype,
		"source_name": source.name,
		"company": profile.company,
		"customer": request.get("customer"),
		"source_warehouse": request.get("source_warehouse"),
		"sources": [
			{field: row.get(field) for field in ("document_type", "source_document", "pickup_address")}
			for row in request.source_documents
		],
		"items": [{field: row.get(field) for field in fields} for row in request.items],
	}


def sources(pos_profile, context, query="", start=0):
	"""Desk's available-item eligibility, restricted to this POS's source scope."""
	profile = _context(pos_profile, context)
	from vuna_transport.services.execution.return_source_items_service import _available_items

	doctype = "Sales Invoice" if context == "Customer" else "Stock Entry"
	filters = {"company": profile.company, "docstatus": 1}
	if context == "Customer":
		filters.update(pos_profile=profile.name, vunapos_invoice=1, is_return=0)
	else:
		filters.update(add_to_transit=0)
	conditions = [[key, "=", value] for key, value in filters.items()]
	if context == "Depot":
		conditions.append(["Stock Entry Detail", "t_warehouse", "=", profile.warehouse])
	search_fields = ["name", "customer", "customer_name"] if context == "Customer" else ["name"]
	first, offset, found = max(0, cint(start)), 0, []
	while len(found) < first + 21:
		candidates = frappe.get_list(
			doctype,
			filters=conditions,
			or_filters=[[field, "like", "%" + str(query or "")[:100] + "%"] for field in search_fields],
			fields=["name"],
			order_by="posting_date desc, name desc",
			start=offset,
			page_length=25,
			distinct=True,
		)
		if not candidates:
			break
		for candidate in candidates:
			previous_mute = frappe.flags.mute_messages
			frappe.flags.mute_messages = True
			try:
				source = _source(profile, context, doctype, candidate.name)
				request = frappe.new_doc("Return Request")
				request.update(
					{
						"company": profile.company,
						"return_context": context,
						"customer": source.get("customer"),
						"source_warehouse": profile.warehouse if context == "Depot" else None,
					}
				)
				if next(iter(_available_items(request, source)), None) is None:
					continue
			except (frappe.ValidationError, frappe.PermissionError):
				continue
			finally:
				frappe.flags.mute_messages = previous_mute
			found.append(
				{
					"name": source.name,
					"doctype": doctype,
					"posting_date": source.posting_date,
					"customer": source.get("customer"),
					"customer_name": source.get("customer_name"),
				}
			)
			if len(found) >= first + 21:
				break
		offset += len(candidates)
	return found[first : first + 21]


def _key(row):
	return tuple(
		row.get(field) or ""
		for field in ("source_document_type", "source_document", "source_item", "batch_no")
	)


def _selected_items(request, items):
	"""Accept quantities/notes, never client-provided item identities or UOM factors."""
	items = frappe.parse_json(items) if isinstance(items, str) else items
	if not isinstance(items, list) or not items or len(items) > 500:
		frappe.throw(_("Select between 1 and 500 return items."))
	available = {_key(row): row for row in request.items}
	selected, seen = [], set()
	for value in items:
		if not isinstance(value, dict):
			frappe.throw(_("Select valid return items."))
		key = _key(value)
		if key in seen or key not in available:
			frappe.throw(_("Return items have changed or are repeated. Reload the available items."))
		seen.add(key)
		try:
			qty = float(value.get("qty"))
		except (TypeError, ValueError):
			frappe.throw(_("Enter a valid return quantity."))
		row = available[key]
		if not math.isfinite(qty) or qty <= 0 or qty > flt(row.requested_return_qty):
			frappe.throw(_("Return quantity must be positive and no greater than the available quantity."))
		reason = str(value.get("reason") or "").strip()
		if not reason or len(reason) > 1000:
			frappe.throw(_("Enter a return reason of up to 1,000 characters for each item."))
		row.requested_return_qty = qty
		row.return_reason_notes = reason
		# Depot serials are original receipt identities. Only accept a subset.
		if row.get("serial_no"):
			serials = str(value.get("serial_no") or "").splitlines()
			serials = [serial.strip() for serial in serials if serial.strip()]
			allowed = set(row.serial_no.splitlines())
			if len(serials) != len(set(serials)) or not set(serials).issubset(allowed):
				frappe.throw(_("Choose serial numbers from the original receipt only."))
			if len(serials) != qty * flt(row.conversion_factor):
				frappe.throw(_("Selected serial numbers must match the return stock quantity."))
			row.serial_no = "\n".join(serials)
		elif value.get("serial_no"):
			frappe.throw(_("Serial selection is not available for this source row."))
		selected.append(row)
	request.set("items", selected)


def _request(pos_profile, name, *, write=False, modified=None):
	request = frappe.get_doc("Return Request", name, for_update=write)
	request.check_permission("write" if write else "read")
	profile = _context(pos_profile, request.return_context)
	if request.get("vunapos_return_profile") != profile.name:
		frappe.throw(_("This request is not available for this POS Profile."), frappe.PermissionError)
	_source(
		profile, request.return_context, request.vunapos_return_source_type, request.vunapos_return_source
	)
	if write and (not modified or str(request.modified) != str(modified)):
		frappe.throw(_("This request changed. Reload it before continuing."), frappe.TimestampMismatchError)
	return profile, request


def _actions(request):
	from frappe.model.workflow import get_transitions, get_workflow, get_workflow_name, has_approval_access

	workflow_name = get_workflow_name("Return Request")
	if workflow_name:
		workflow = get_workflow("Return Request")
		return {
			"workflow": workflow_name,
			"state": request.get(workflow.workflow_state_field),
			"actions": [
				{
					"action": row.action,
					"next_state": row.next_state,
					"next_docstatus": next(
						(
							cint(state.doc_status)
							for state in workflow.states
							if state.state == row.next_state
						),
						None,
					),
				}
				for row in get_transitions(request, workflow=workflow)
				if has_approval_access(frappe.session.user, request, row)
			],
			"can_submit": False,
		}
	return {
		"workflow": None,
		"state": request.status,
		"actions": [],
		"can_submit": request.docstatus == 0
		and bool(frappe.has_permission("Return Request", "submit", doc=request)),
	}


def _details(request):
	return {
		"name": request.name,
		"modified": str(request.modified),
		"docstatus": request.docstatus,
		"status": request.status,
		"context": request.return_context,
		"customer": request.customer,
		"source_doctype": request.vunapos_return_source_type,
		"source_name": request.vunapos_return_source,
		"source_warehouse": request.source_warehouse,
		"return_warehouse": request.return_warehouse,
		"delivery_method": request.delivery_method,
		"sources": [
			{field: row.get(field) for field in ("document_type", "source_document", "pickup_address")}
			for row in request.source_documents
		],
		"initiation_date": request.initiation_date,
		"can_edit": request.docstatus == 0
		and bool(frappe.has_permission("Return Request", "write", doc=request)),
		"items": [
			{
				field: row.get(field)
				for field in (
					"source_document_type",
					"source_document",
					"source_item",
					"item_code",
					"item_name",
					"requested_return_qty",
					"uom",
					"stock_uom",
					"conversion_factor",
					"batch_no",
					"serial_no",
					"return_reason_notes",
					"received_qty",
					"remaining_qty",
				)
			}
			for row in request.items
		],
		**_actions(request),
		**_stock_actions(request),
	}


def _stock_actions(request):
	result = {"can_create_stock_entry": False, "stock_entries": [], "stock_notices": []}
	if request.return_context != "Depot" or request.docstatus != 1:
		return result
	from vuna_transport.services.execution.multi_source_return_service import linked_documents
	from vuna_transport.services.execution.return_action_service import get_return_action_context

	context = get_return_action_context(request)
	result["stock_notices"] = context.get("notices", [])
	if reason := context["actions"].get("receive", {}).get("reason"):
		result["stock_notices"] = [*result["stock_notices"], reason]
	profile = frappe.get_doc("POS Profile", request.vunapos_return_profile)
	# The stock workspace's existing permission/profile gates remain in force.
	stock_enabled = bool(cint(profile.get("vunapos_allow_stock_entry_creation")))
	can_read_stock = frappe.has_permission("Stock Entry", "read")
	result["can_create_stock_entry"] = bool(
		stock_enabled and context["actions"].get("receive", {}).get("allowed") and can_read_stock
	)
	for doc in linked_documents(request):
		if doc.doctype != "Stock Entry" or not doc.has_permission("read"):
			continue
		result["stock_entries"].append(
			{
				"name": doc.name,
				"docstatus": doc.docstatus,
				"can_open": stock_enabled
				and all(profile.warehouse in (row.s_warehouse, row.t_warehouse) for row in doc.items),
			}
		)
	return result


def create_stock_entry(pos_profile, name, modified):
	"""Use Transport's Desk creator; it saves drafts only and reuses existing drafts."""
	_profile, request = _request(pos_profile, name, write=True, modified=modified)
	if not _stock_actions(request)["can_create_stock_entry"]:
		frappe.throw(
			_("Creating a Stock Entry is not available for this return request."), frappe.PermissionError
		)
	from vuna_transport.services.execution.return_action_service import get_return_action_context

	context = get_return_action_context(request)
	if context.get("vehicle_receipt") and not context.get("document_workflow"):
		from vuna_transport.services.execution.depot_return_receiving_service import create_vehicle_receipt

		create_vehicle_receipt(request.name)
	else:
		from vuna_transport.services.execution.multi_source_return_service import create_return_documents

		create_return_documents(request.name)
	request.reload()
	return _details(request)


def history(pos_profile, docstatus="all", query="", start=0):
	from vunapos.services.profile_service import resolve_pos_profile

	profile = resolve_pos_profile(pos_profile)
	cap = profile_capabilities(profile)
	contexts = [context for context in FIELDS if cap[context.lower()]]
	if not contexts:
		frappe.throw(_("Return requests are not available for this profile."), frappe.PermissionError)
	if str(docstatus) not in ("active", "all", "0", "1", "2"):
		frappe.throw(_("Choose draft, submitted or cancelled requests."))
	return frappe.get_list(
		"Return Request",
		filters={
			"vunapos_return_profile": profile.name,
			"company": profile.company,
			"return_context": ["in", contexts],
			"docstatus": ["in", [0, 1]]
			if docstatus == "active"
			else ["in", [0, 1, 2]]
			if docstatus == "all"
			else cint(docstatus),
		},
		or_filters=[
			[field, "like", "%" + str(query or "")[:100] + "%"]
			for field in ("name", "customer", "vunapos_return_source")
		],
		fields=[
			"name",
			"status",
			"docstatus",
			"initiation_date",
			"return_context",
			"customer",
			"vunapos_return_source_type",
			"vunapos_return_source",
		],
		order_by="modified desc, name desc",
		start=max(0, cint(start)),
		page_length=21,
	)


def details(pos_profile, name):
	_profile, request = _request(pos_profile, name)
	return _details(request)


def for_source(pos_profile, context, source_doctype, source_name, start=0):
	profile = _context(pos_profile, context)
	_source(profile, context, source_doctype, source_name)
	return frappe.get_list(
		"Return Request",
		filters={
			"vunapos_return_profile": profile.name,
			"vunapos_return_source_type": source_doctype,
			"vunapos_return_source": source_name,
			"return_context": context,
			"company": profile.company,
		},
		fields=["name", "status", "docstatus", "initiation_date", "modified"],
		order_by="modified desc, name desc",
		start=max(0, cint(start)),
		page_length=21,
	)


def save(
	pos_profile,
	context,
	source_doctype,
	source_name,
	items,
	return_warehouse,
	idempotency_key=None,
	name=None,
	modified=None,
	delivery_method=None,
	pickup_addresses=None,
):
	profile = _context(pos_profile, context)
	# Serialize retries for this profile. The unique key is an additional DB guard.
	frappe.db.get_value("POS Profile", profile.name, "name", for_update=True)
	source = _source(profile, context, source_doctype, source_name)
	payload = {
		"context": context,
		"source_type": source_doctype,
		"source": source_name,
		"items": frappe.parse_json(items) if isinstance(items, str) else items,
		"return_warehouse": return_warehouse,
		"delivery_method": delivery_method,
		"pickup_addresses": frappe.parse_json(pickup_addresses)
		if isinstance(pickup_addresses, str)
		else pickup_addresses,
	}
	fingerprint = hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()
	request = None
	if name:
		_profile, request = _request(pos_profile, name, write=True, modified=modified)
		if request.docstatus != 0 or (
			request.vunapos_return_source_type,
			request.vunapos_return_source,
			request.return_context,
		) != (source_doctype, source_name, context):
			frappe.throw(_("Only draft requests with the same source can be edited."))
	else:
		if not isinstance(idempotency_key, str) or not 8 <= len(idempotency_key) <= 128:
			frappe.throw(_("A valid request key is required. Reopen the return form."))
		key = hashlib.sha256(
			json.dumps([frappe.session.user, profile.name, idempotency_key]).encode()
		).hexdigest()
		existing = frappe.db.get_value("Return Request", {"vunapos_return_key": key}, "name")
		if existing:
			_profile, stored = _request(pos_profile, existing)
			if stored.vunapos_return_fingerprint != fingerprint:
				frappe.throw(
					_("This request was already saved with different values. Open the saved request.")
				)
			return _details(stored)
	request = _prepare(profile, context, source, request)
	_selected_items(request, payload["items"])
	if not delivery_method:
		frappe.throw(_("Choose a delivery method."))
	frappe.get_doc("Delivery Method", delivery_method).check_permission("read")
	request.delivery_method = delivery_method
	if payload["pickup_addresses"]:
		if context != "Customer" or not isinstance(payload["pickup_addresses"], list):
			frappe.throw(_("Select valid pickup addresses for customer returns."))
		from vuna_transport.services.execution.return_pickup_address_service import validate_customer_address

		sources = {(row.document_type, row.source_document): row for row in request.source_documents}
		seen = set()
		for value in payload["pickup_addresses"]:
			if not isinstance(value, dict):
				frappe.throw(_("Select valid pickup addresses."))
			key_source = (value.get("document_type"), value.get("source_document"))
			if key_source not in sources or key_source in seen:
				frappe.throw(_("Pickup addresses must belong to the selected sources."))
			seen.add(key_source)
			address = value.get("pickup_address")
			if address:
				validate_customer_address(address, request.customer)
				sources[key_source].pickup_address = address
	warehouse = frappe.get_doc("Warehouse", return_warehouse)
	warehouse.check_permission("read")
	if warehouse.company != profile.company or warehouse.is_group or warehouse.disabled:
		frappe.throw(_("Choose an enabled return warehouse in the same company."))
	request.return_warehouse = warehouse.name
	request.vunapos_return_profile = profile.name
	request.vunapos_return_source_type = source_doctype
	request.vunapos_return_source = source_name
	request.vunapos_return_fingerprint = fingerprint
	if not name:
		request.vunapos_return_key = key
		request.insert()
	else:
		request.save()
	return _details(request)


def options(pos_profile, context, source_doctype, source_name, field, query=""):
	profile = _context(pos_profile, context)
	source = _source(profile, context, source_doctype, source_name)
	if field == "return_warehouse":
		doctype = "Warehouse"
		filters = {"company": profile.company, "is_group": 0, "disabled": 0}
		if context == "Depot":
			filters["name"] = ["!=", profile.warehouse]
	elif field == "delivery_method":
		doctype = "Delivery Method"
		filters = {"disabled": 0, "internal" if context == "Depot" else "selling": 1}
	elif field == "pickup_address" and context == "Customer":
		doctype = "Address"
		filters = [
			["Dynamic Link", "link_doctype", "=", "Customer"],
			["Dynamic Link", "link_name", "=", source.customer],
		]
	else:
		frappe.throw(_("Unsupported return field."))
	return frappe.get_list(
		doctype,
		filters=filters,
		or_filters=[["name", "like", "%" + str(query or "")[:100] + "%"]],
		fields=["name"],
		order_by="name",
		page_length=30,
		distinct=True,
	)


def perform_action(pos_profile, name, action, modified):
	_profile, request = _request(pos_profile, name, write=True, modified=modified)
	available = _actions(request)
	if available["workflow"]:
		if action not in {row["action"] for row in available["actions"]}:
			frappe.throw(_("This workflow action is no longer available."), frappe.PermissionError)
		from frappe.model.workflow import apply_workflow

		apply_workflow(request, action)
	elif action == "submit" and available["can_submit"]:
		from vuna_transport.services.execution.return_service import transition_return_request

		transition_return_request(request.name, "submit")
	else:
		frappe.throw(_("This action is not available."), frappe.PermissionError)
	request.reload()
	return _details(request)

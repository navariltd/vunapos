from unittest import TestCase
from unittest.mock import patch

import frappe

from vunapos.services import invoice_service as service
from vunapos.services.checkout_field_service import shipping_address_requirements


class TestShippingAddressPolicy(TestCase):
	def apply(self, selected=None, existing=None, addresses=None, required=False):
		doc = frappe._dict(
			doctype="Sales Invoice", pos_profile="Till", customer="Customer", shipping_address_name=existing
		)
		with (
			patch.object(service, "get_customer_addresses", return_value=addresses or []) as fetch,
			patch.object(service, "validate_customer_address") as validate,
			patch.object(service, "resolve_pos_profile", return_value=frappe._dict(name="Till")),
			patch.object(service, "shipping_address_requirements", return_value={"Sales Invoice": required}),
			patch.object(
				service, "_set_if_has_field", side_effect=lambda doc, field, value: doc.update({field: value})
			),
			patch.object(service.frappe, "throw", side_effect=frappe.ValidationError),
		):
			service._apply_shipping_address(doc, selected)
			return doc, fetch, validate

	def test_primary_address_is_used_without_explicit_selection(self):
		doc, _, validate = self.apply(
			addresses=[
				{"name": "Other", "is_default": False},
				{"name": "Primary", "is_default": True},
			]
		)
		self.assertEqual(doc.shipping_address_name, "Primary")
		validate.assert_called_once_with(pos_profile="Till", customer="Customer", address_name="Primary")

	def test_existing_draft_address_is_preserved(self):
		doc, fetch, _ = self.apply(existing="Draft address")
		self.assertEqual(doc.shipping_address_name, "Draft address")
		fetch.assert_not_called()

	def test_explicit_selection_overrides_existing_address(self):
		doc, fetch, _ = self.apply(selected="Selected", existing="Draft address")
		self.assertEqual(doc.shipping_address_name, "Selected")
		fetch.assert_not_called()

	def test_optional_address_does_not_select_arbitrary_first_address(self):
		doc, _, validate = self.apply(addresses=[{"name": "Other"}])
		self.assertIsNone(doc.shipping_address_name)
		validate.assert_not_called()

	def test_missing_required_address_is_rejected(self):
		with self.assertRaises(frappe.ValidationError):
			self.apply(required=True)

	def test_requirements_include_document_and_pos_configuration(self):
		with (
			patch(
				"vunapos.services.checkout_field_service.get_global_checkout_fields",
				return_value=[
					{"doctype": "Sales Order", "fieldname": "shipping_address_name", "required": True},
				],
			),
			patch("vunapos.services.checkout_field_service.frappe.get_meta") as meta,
		):
			meta.return_value.get_field.return_value = frappe._dict(reqd=0)
			self.assertEqual(
				shipping_address_requirements(),
				{"POS Invoice": False, "Sales Invoice": False, "Sales Order": True},
			)
			meta.return_value.get_field.return_value = frappe._dict(reqd=1)
			self.assertTrue(all(shipping_address_requirements().values()))

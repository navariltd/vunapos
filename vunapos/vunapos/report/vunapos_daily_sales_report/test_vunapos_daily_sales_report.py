# Copyright (c) 2025, Navari Limited and contributors
# For license information, please see license.txt

import importlib
import sys
import types
import unittest
from datetime import timedelta
from unittest.mock import MagicMock, patch


def _ensure_frappe_stub():
	try:
		import frappe

		return False
	except ImportError:
		frappe_mod = types.ModuleType("frappe")
		frappe_mod.__path__ = []

		class _AttrDict(dict):
			def __getattr__(self, key):
				try:
					return self[key]
				except KeyError:
					raise AttributeError(key) from None

			def __setattr__(self, key, value):
				self[key] = value

		frappe_mod._dict = _AttrDict
		frappe_mod._ = lambda s: s
		frappe_mod.whitelist = lambda *a, **kw: (lambda fn: fn)
		frappe_mod.db = MagicMock()
		frappe_mod.qb = MagicMock()
		frappe_mod.get_all = MagicMock(return_value=[])
		frappe_mod.get_meta = MagicMock(return_value=None)

		utils_mod = types.ModuleType("frappe.utils")
		utils_mod.__path__ = []
		utils_user_mod = types.ModuleType("frappe.utils.user")
		utils_user_mod.is_website_user = lambda *a, **kw: False

		qb_mod = types.ModuleType("frappe.query_builder")

		class _Field:
			def __init__(self, table, name):
				self.table = table
				self.name = name

			def as_(self, alias):
				return ("as", self.table, self.name, alias)

			def __eq__(self, other):
				return ("eq", self.table, self.name, other)

			def __ge__(self, other):
				return ("ge", self.table, self.name, other)

			def __le__(self, other):
				return ("le", self.table, self.name, other)

			def isin(self, vals):
				return ("isin", self.table, self.name, tuple(vals))

			def isnull(self):
				return ("isnull", self.table, self.name)

			def __or__(self, other):
				return ("or", self, other)

		class _Table:
			def __init__(self, name):
				self._name = name

			def __getattr__(self, col):
				return _Field(self._name, col)

		class _Criterion:
			@staticmethod
			def any(items):
				return ("any", list(items))

		class _Functions:
			@staticmethod
			def Concat(*args):
				return _Field("fn", f"Concat({args!r})")

			@staticmethod
			def Coalesce(*args):
				return _Field("fn", f"Coalesce({args!r})")

			@staticmethod
			def NullIf(a, b):
				return _Field("fn", f"NullIf({a!r},{b!r})")

		qb_mod.DocType = _Table
		qb_mod.Criterion = _Criterion
		qb_mod.functions = _Functions

		sys.modules["frappe"] = frappe_mod
		sys.modules["frappe.utils"] = utils_mod
		sys.modules["frappe.utils.user"] = utils_user_mod
		sys.modules["frappe.query_builder"] = qb_mod
		return True


_STUBBED = _ensure_frappe_stub()

import frappe

from vunapos.vunapos.report.vunapos_daily_sales_report import vunapos_daily_sales_report as report


class _FakeQuery:
	def __init__(self, rows):
		self._rows = rows

	def from_(self, *_args):
		return self

	def join(self, *_args):
		return self

	def on(self, *_args):
		return self

	def select(self, *_args):
		return self

	def where(self, *_args):
		return self

	def orderby(self, *_args):
		return self

	def run(self, as_dict=True):
		return [dict(r) for r in self._rows]


class TestVunaPOSDailySalesReport(unittest.TestCase):
	def setUp(self):
		importlib.reload(report)
		if getattr(frappe, "cache", None) is None:
			p = patch.object(report, "_", side_effect=lambda text: text)
			p.start()
			self.addCleanup(p.stop)

	def _sample_invoice_rows(self):
		return [
			{
				"invoice": "SINV-001",
				"docstatus": 1,
				"posting_date": "2026-12-10",
				"posting_time": timedelta(hours=9, minutes=5, seconds=3),
				"pos_profile": "Main Cafe",
				"company": "Onja Limited",
				"owner": "waiter@onja.com",
				"modified_by": "cashier@onja.com",
				"vunapos_session_cashier": "cashier@onja.com",
				"item_code": "ITEM-LATTE",
				"item_name": "Latte",
				"item_group": "Beverages",
				"qty": 2.0,
				"rate": 300.0,
				"amount": 600.0,
			},
			{
				"invoice": "SINV-001",
				"docstatus": 1,
				"posting_date": "2026-12-10",
				"posting_time": timedelta(hours=9, minutes=5, seconds=3),
				"pos_profile": "Main Cafe",
				"company": "Onja Limited",
				"owner": "waiter@onja.com",
				"modified_by": "cashier@onja.com",
				"vunapos_session_cashier": "cashier@onja.com",
				"item_code": "ITEM-CAKE",
				"item_name": "Chocolate Cake",
				"item_group": "Bakery",
				"qty": 1.0,
				"rate": 450.0,
				"amount": 450.0,
			},
			{
				"invoice": "SINV-002",
				"docstatus": 1,
				"posting_date": "2026-12-10",
				"posting_time": "14:20:00",
				"pos_profile": "Main Cafe",
				"company": "Onja Limited",
				"owner": "cashier2@onja.com",
				"modified_by": "cashier2@onja.com",
				"vunapos_session_cashier": "cashier2@onja.com",
				"item_code": "ITEM-LATTE",
				"item_name": "Latte",
				"item_group": "Beverages",
				"qty": 1.0,
				"rate": 300.0,
				"amount": 300.0,
			},
			{
				"invoice": "SINV-003",
				"docstatus": 2,
				"posting_date": "2026-12-10",
				"posting_time": "16:10:00",
				"pos_profile": "Main Cafe",
				"company": "Onja Limited",
				"owner": "waiter@onja.com",
				"modified_by": "manager@onja.com",
				"vunapos_session_cashier": "cashier@onja.com",
				"item_code": "ITEM-CAKE",
				"item_name": "Chocolate Cake",
				"item_group": "Bakery",
				"qty": 3.0,
				"rate": 450.0,
				"amount": 1350.0,
			},
		]

	def _sample_vunapos_sessions(self):
		return {
			"SINV-001": {
				"name": "RS-001",
				"billing_invoice": "SINV-001",
				"service_type": "Dine In",
				"waiter": "waiter@onja.com",
				"confirmed_by": None,
				"accepted_by": None,
				"owner": "waiter@onja.com",
				"status": "Settled",
				"cancelled_by": None,
				"cancel_approved_by": None,
				"cancel_reason": None,
				"tables": ["T1", "T2"],
				"_table_ids": ["rt-1", "rt-2"],
			},
			"SINV-002": {
				"name": "RS-002",
				"billing_invoice": "SINV-002",
				"service_type": "Takeaway",
				"waiter": "waiter2@onja.com",
				"confirmed_by": None,
				"accepted_by": None,
				"owner": "waiter2@onja.com",
				"status": "Settled",
				"cancelled_by": None,
				"cancel_approved_by": None,
				"cancel_reason": None,
				"tables": [],
				"_table_ids": [],
			},
			"SINV-003": {
				"name": "RS-003",
				"billing_invoice": "SINV-003",
				"service_type": "Dine In",
				"waiter": "waiter@onja.com",
				"confirmed_by": None,
				"accepted_by": None,
				"owner": "waiter@onja.com",
				"status": "Cancelled",
				"cancelled_by": "cashier@onja.com",
				"cancel_approved_by": "manager@onja.com",
				"cancel_reason": "Customer walked out",
				"tables": ["T3"],
				"_table_ids": ["rt-3"],
			},
		}

	def _vunapos_backend(self):
		return {
			"has_vunapos": True,
			"has_vunapos_cashier": True,
			"has_ury_table": False,
			"has_ury_order_type": False,
			"has_ury_waiter": False,
			"has_ury_cashier": False,
			"has_ury_cancel_reason": False,
		}

	def test_item_summary_excludes_cancelled_and_deduplicates_sales_team_and_tables(self):
		sales_map = {"SINV-001": ["Alice", "Bob"], "SINV-002": ["Alice"], "SINV-003": ["Bob"]}

		with (
			patch.object(report, "_detect_backend", return_value=self._vunapos_backend()),
			patch.object(report, "get_invoice_items", return_value=self._sample_invoice_rows()),
			patch.object(report, "_get_sales_person_map", return_value=sales_map),
			patch.object(report, "_get_vunapos_session_map", return_value=self._sample_vunapos_sessions()),
		):
			cols, rows = report.execute(
				{
					"company": "Onja Limited",
					"view_mode": "Item Summary",
					"status": "All (incl. Cancelled)",
				}
			)

		self.assertEqual([c["fieldname"] for c in cols], ["item_group", "item_name", "rate", "qty", "amount"])
		grand_total = rows[-1]
		self.assertEqual(grand_total["item_group"], "Grand Total")
		self.assertEqual(grand_total["qty"], 4.0)
		self.assertEqual(grand_total["amount"], 1350.0)

	def test_grouped_views_by_table_service_type_and_sales_person(self):
		submitted_only = [r for r in self._sample_invoice_rows() if r["docstatus"] == 1]
		sales_map = {"SINV-001": ["Alice", "Bob"], "SINV-002": ["Alice"]}

		with (
			patch.object(report, "_detect_backend", return_value=self._vunapos_backend()),
			patch.object(report, "get_invoice_items", return_value=submitted_only),
			patch.object(report, "_get_sales_person_map", return_value=sales_map),
			patch.object(report, "_get_vunapos_session_map", return_value=self._sample_vunapos_sessions()),
		):
			cols_t, rows_t = report.execute({"view_mode": "By Table"})
			cols_st, rows_st = report.execute({"view_mode": "By Service Type"})
			cols_sp, rows_sp = report.execute({"view_mode": "By Sales Person"})

		self.assertEqual(cols_t[0]["label"], "Table")
		self.assertEqual(rows_t[0]["group_key"], "T1, T2")
		self.assertEqual(rows_t[0]["order_count"], 1)
		self.assertEqual(rows_t[0]["amount"], 1050.0)
		# SINV-002 had no tables -> Unassigned appears after named tables
		unassigned_header = next(r for r in rows_t if r["group_key"] == "Unassigned")
		self.assertEqual(unassigned_header["amount"], 300.0)
		self.assertEqual(rows_t[-1]["group_key"], "Grand Total")
		self.assertEqual(rows_t[-1]["order_count"], 2)
		self.assertEqual(rows_t[-1]["amount"], 1350.0)

		self.assertEqual(cols_st[0]["label"], "Service Type")
		dine_in = next(r for r in rows_st if r["group_key"] == "Dine In")
		self.assertEqual(dine_in["order_count"], 1)
		self.assertEqual(dine_in["amount"], 1050.0)

		self.assertEqual(cols_sp[0]["label"], "Sales Person")
		alice_bob = next(r for r in rows_sp if r["group_key"] == "Alice, Bob")
		self.assertEqual(alice_bob["amount"], 1050.0)
		self.assertEqual(rows_sp[-1]["amount"], 1350.0)

	def test_sales_person_and_table_id_or_label_filters(self):
		submitted_only = [r for r in self._sample_invoice_rows() if r["docstatus"] == 1]
		sales_map = {"SINV-001": ["Alice", "Bob"], "SINV-002": ["Alice"]}

		with (
			patch.object(report, "_detect_backend", return_value=self._vunapos_backend()),
			patch.object(report, "get_invoice_items", return_value=submitted_only),
			patch.object(report, "_get_sales_person_map", return_value=sales_map),
			patch.object(report, "_get_vunapos_session_map", return_value=self._sample_vunapos_sessions()),
		):
			# Filtering by Bob should return SINV-001 (1050)
			_, rows_bob = report.execute({"view_mode": "By Sales Person", "sales_person": "Bob"})
			self.assertEqual(rows_bob[-1]["amount"], 1050.0)

			# Filtering by table label "T1" or raw ID "rt-2" both match merged SINV-001
			_, rows_t1 = report.execute({"view_mode": "By Table", "table": "T1"})
			_, rows_rt2 = report.execute({"view_mode": "By Table", "table": "rt-2"})
			self.assertEqual(rows_t1[-1]["amount"], 1050.0)
			self.assertEqual(rows_rt2[-1]["amount"], 1050.0)

			# Filtering by service_type "Takeaway" matches SINV-002 (300)
			_, rows_takeaway = report.execute({"view_mode": "By Service Type", "service_type": "Takeaway"})
			self.assertEqual(rows_takeaway[-1]["amount"], 300.0)

	def test_order_audit_detail_with_vunapos_and_unbilled_cancelled_session(self):
		sales_map = {"SINV-001": ["Alice", "Bob"], "SINV-002": ["Alice"], "SINV-003": ["Bob"]}
		unbilled_cancelled = [
			{
				"document_type": "Restaurant Session",
				"reference": "RS-004",
				"posting_datetime": "2026-12-10 18:45:00",
				"status": "Cancelled (Unbilled)",
				"pos_profile": "Main Cafe",
				"table": "T4",
				"service_type": "Dine In",
				"sales_person": "",
				"placed_by": "waiter2@onja.com",
				"payment_received_by": "",
				"cancelled_by": "waiter2@onja.com (Approved: manager@onja.com)",
				"cancel_reason": "Wrong table entered",
				"qty": 0.0,
				"amount": 0.0,
				"is_cancelled": 1,
				"docstatus": 2,
			}
		]

		with (
			patch.object(report, "_detect_backend", return_value=self._vunapos_backend()),
			patch.object(report, "get_invoice_items", return_value=self._sample_invoice_rows()),
			patch.object(report, "_get_sales_person_map", return_value=sales_map),
			patch.object(report, "_get_vunapos_session_map", return_value=self._sample_vunapos_sessions()),
			patch.object(report, "_get_cancelled_vunapos_sessions", return_value=unbilled_cancelled),
		):
			cols, rows = report.execute(
				{
					"company": "Onja Limited",
					"source_document": "Sales Invoice",
					"view_mode": "Order / Audit Detail",
					"status": "All (incl. Cancelled)",
				}
			)

		self.assertEqual(cols[1]["fieldname"], "reference")
		# 4 orders (RS-004, SINV-003, SINV-002, SINV-001) + Grand Total row
		self.assertEqual(len(rows), 5)
		self.assertEqual(rows[0]["reference"], "RS-004")
		self.assertEqual(rows[0]["status"], "Cancelled (Unbilled)")
		self.assertEqual(rows[0]["cancel_reason"], "Wrong table entered")

		sinv3 = next(r for r in rows if r["reference"] == "SINV-003")
		self.assertEqual(sinv3["status"], "Cancelled")
		self.assertEqual(sinv3["cancelled_by"], "cashier@onja.com (Approved: manager@onja.com)")
		self.assertEqual(sinv3["cancel_reason"], "Customer walked out")

		sinv1 = next(r for r in rows if r["reference"] == "SINV-001")
		self.assertEqual(sinv1["posting_datetime"], "2026-12-10 09:05:03")
		self.assertEqual(sinv1["placed_by"], "waiter@onja.com")
		self.assertEqual(sinv1["payment_received_by"], "cashier@onja.com")
		self.assertEqual(sinv1["table"], "T1, T2")
		self.assertEqual(sinv1["amount"], 1050.0)

		# Grand total must exclude SINV-003 (1350.0) and RS-004 (0.0)
		grand_total = rows[-1]
		self.assertEqual(grand_total["document_type"], "Grand Total (Submitted Only)")
		self.assertEqual(grand_total["qty"], 4.0)
		self.assertEqual(grand_total["amount"], 1350.0)

	def test_ury_backend_and_plain_erpnext_fallback(self):
		ury_backend = {
			"has_vunapos": False,
			"has_vunapos_cashier": False,
			"has_ury_table": True,
			"has_ury_order_type": True,
			"has_ury_waiter": True,
			"has_ury_cashier": True,
			"has_ury_cancel_reason": True,
		}
		ury_rows = [
			{
				"invoice": "PINV-101",
				"docstatus": 1,
				"posting_date": "2026-12-10",
				"posting_time": "12:00:00",
				"pos_profile": "URY POS",
				"company": "Onja Limited",
				"owner": "pos_user@onja.com",
				"modified_by": "pos_user@onja.com",
				"restaurant_table": "Table 7",
				"order_type": "Dine In",
				"waiter": "ury_waiter@onja.com",
				"cashier": "ury_cashier@onja.com",
				"cancel_reason": None,
				"item_code": "ITEM-BURGER",
				"item_name": "Burger",
				"item_group": "Food",
				"qty": 2.0,
				"rate": 500.0,
				"amount": 1000.0,
			},
			{
				"invoice": "PINV-102",
				"docstatus": 2,
				"posting_date": "2026-12-10",
				"posting_time": "12:30:00",
				"pos_profile": "URY POS",
				"company": "Onja Limited",
				"owner": "pos_user@onja.com",
				"modified_by": "ury_manager@onja.com",
				"restaurant_table": "Table 8",
				"order_type": "Take Away",
				"waiter": "ury_waiter@onja.com",
				"cashier": "ury_cashier@onja.com",
				"cancel_reason": "Duplicate order",
				"item_code": "ITEM-BURGER",
				"item_name": "Burger",
				"item_group": "Food",
				"qty": 1.0,
				"rate": 500.0,
				"amount": 500.0,
			},
		]

		with (
			patch.object(report, "_detect_backend", return_value=ury_backend),
			patch.object(report, "get_invoice_items", return_value=ury_rows),
			patch.object(report, "_get_sales_person_map", return_value={}),
		):
			_, rows = report.execute(
				{
					"source_document": "POS Invoice",
					"view_mode": "Order / Audit Detail",
					"status": "All (incl. Cancelled)",
				}
			)

		pinv_102 = next(r for r in rows if r["reference"] == "PINV-102")
		self.assertEqual(pinv_102["table"], "Table 8")
		self.assertEqual(pinv_102["service_type"], "Take Away")
		self.assertEqual(pinv_102["placed_by"], "ury_waiter@onja.com")
		self.assertEqual(pinv_102["payment_received_by"], "ury_cashier@onja.com")
		self.assertEqual(pinv_102["cancelled_by"], "ury_manager@onja.com")
		self.assertEqual(pinv_102["cancel_reason"], "Duplicate order")
		self.assertEqual(rows[-1]["amount"], 1000.0)

		# Plain ERPNext fallback: no VunaPOS and no URY columns
		plain_backend = {k: False for k in ury_backend}
		plain_rows = [
			{
				"invoice": "SINV-PLAIN-1",
				"docstatus": 1,
				"posting_date": "2026-12-10",
				"posting_time": "10:00:00",
				"pos_profile": "",
				"company": "Onja Limited",
				"owner": "sales@onja.com",
				"modified_by": "sales@onja.com",
				"item_code": "ITEM-1",
				"item_name": "Bread",
				"item_group": "Bakery",
				"qty": 4.0,
				"rate": 100.0,
				"amount": 400.0,
			}
		]
		with (
			patch.object(report, "_detect_backend", return_value=plain_backend),
			patch.object(report, "get_invoice_items", return_value=plain_rows),
			patch.object(report, "_get_sales_person_map", return_value={"SINV-PLAIN-1": ["Rep One"]}),
		):
			_, plain_out = report.execute({"view_mode": "Order / Audit Detail", "status": "Submitted"})

		self.assertEqual(plain_out[0]["placed_by"], "sales@onja.com")
		self.assertEqual(plain_out[0]["payment_received_by"], "sales@onja.com")
		self.assertEqual(plain_out[0]["sales_person"], "Rep One")
		self.assertEqual(plain_out[0]["table"], "")
		self.assertEqual(plain_out[0]["service_type"], "")

	def test_get_filter_options_vunapos_ury_and_empty(self):
		# VunaPOS options (with table_label)
		mock_db = MagicMock()
		mock_db.exists.side_effect = lambda dt, name: name in ("Restaurant Service Type", "Restaurant Table")
		mock_db.has_column.return_value = True
		with (
			patch.object(frappe, "db", mock_db),
			patch.object(
				frappe,
				"get_all",
				side_effect=lambda dt, **kw: (
					["Dine In", "Takeaway"]
					if dt == "Restaurant Service Type"
					else [{"name": "rt-1", "table_label": "T2"}, {"name": "rt-2", "table_label": "T1"}]
				),
			),
		):
			opts = report.get_filter_options("Onja Limited")
		self.assertEqual(opts["service_types"], ["Dine In", "Takeaway"])
		self.assertEqual(opts["tables"], ["T1", "T2"])

		# URY options
		meta = MagicMock()
		meta.get_field.return_value = MagicMock(options="\nDine In\nDelivery\n")
		mock_db_ury = MagicMock()
		mock_db_ury.exists.side_effect = lambda dt, name: name == "URY Table"
		mock_db_ury.has_column.side_effect = lambda dt, col: dt == "POS Invoice" and col == "order_type"
		with (
			patch.object(frappe, "db", mock_db_ury),
			patch.object(frappe, "get_meta", return_value=meta),
			patch.object(frappe, "get_all", return_value=["Table A", "Table B"]),
		):
			opts_ury = report.get_filter_options()
		self.assertEqual(opts_ury["service_types"], ["Delivery", "Dine In"])
		self.assertEqual(opts_ury["tables"], ["Table A", "Table B"])

		# Plain ERPNext (neither installed)
		mock_db_plain = MagicMock()
		mock_db_plain.exists.return_value = False
		mock_db_plain.has_column.return_value = False
		with patch.object(frappe, "db", mock_db_plain):
			opts_plain = report.get_filter_options()
		self.assertEqual(opts_plain, {"service_types": [], "tables": []})

	def test_query_builder_pipeline_with_mocked_qb(self):
		sample_rows = [
			{
				"invoice": "SINV-Q1",
				"docstatus": 1,
				"posting_date": "2026-12-10",
				"posting_time": "08:00:00",
				"pos_profile": "",
				"company": "Onja Limited",
				"owner": "cashier@onja.com",
				"modified_by": "cashier@onja.com",
				"item_code": "ITEM-1",
				"item_name": "Bread",
				"item_group": "Bakery",
				"qty": 2.0,
				"rate": 100.0,
				"amount": 200.0,
			}
		]
		fake_qb = MagicMock()
		fake_qb.from_.return_value = _FakeQuery(sample_rows)
		fake_qb.DocType = lambda name: MagicMock()
		mock_db = MagicMock()
		mock_db.exists.return_value = False
		mock_db.has_column.return_value = False

		with (
			patch.object(frappe, "qb", fake_qb),
			patch.object(frappe, "db", mock_db),
			patch.object(report, "DocType", side_effect=lambda name: MagicMock(), create=True),
		):
			rows = report.get_data(
				{
					"company": "Onja Limited",
					"from_date": "2026-12-10",
					"to_date": "2026-12-10",
					"user": "cashier@onja.com",
				}
			)

		self.assertEqual(len(rows), 1)
		self.assertEqual(rows[0]["invoice"], "SINV-Q1")

	@unittest.skipIf(_STUBBED, "Requires real frappe.query_builder")
	def test_real_mariadb_sql_generation_for_all_queries(self):
		import pypika
		from frappe.query_builder.builder import MariaDB

		captured_queries = []

		class _SqlCapture:
			def __init__(self, inner):
				self._inner = inner

			def __getattr__(self, name):
				attr = getattr(self._inner, name)
				if callable(attr):
					return lambda *a, **kw: _SqlCapture(attr(*a, **kw))
				return attr

			def run(self, as_dict=True):
				captured_queries.append(self._inner.get_sql())
				return []

		class _RealFakeQB:
			@staticmethod
			def from_(table):
				return _SqlCapture(MariaDB.from_(table))

		mock_db = MagicMock()
		mock_db.exists.return_value = True
		mock_db.has_column.return_value = True

		with (
			patch.object(frappe, "qb", _RealFakeQB()),
			patch.object(frappe, "db", mock_db),
			patch.object(report, "DocType", side_effect=lambda name: pypika.Table(f"tab{name}"), create=True),
		):
			report.get_invoice_items(
				{
					"company": "Onja Limited",
					"source_document": "POS Invoice",
					"status": "All (incl. Cancelled)",
					"user": "cashier@onja.com",
					"pos_profile": "Main Cafe",
					"from_date": "2026-12-10",
					"to_date": "2026-12-10",
					"item_group": "Beverages",
					"item_code": "ITEM-LATTE",
				},
				"POS Invoice",
				report._detect_backend("POS Invoice"),
			)
			report._get_sales_person_map("POS Invoice", ["PINV-1"])
			report._get_vunapos_session_map("POS Invoice", ["PINV-1"])
			report._get_vunapos_session_tables(["RS-1"])
			report._get_table_label_map({"rt-1"})
			report._get_cancelled_vunapos_sessions(
				{
					"company": "Onja Limited",
					"pos_profile": "Main Cafe",
					"service_type": "Dine In",
					"user": "waiter@onja.com",
					"from_date": "2026-12-10",
					"to_date": "2026-12-10",
				}
			)

		self.assertEqual(len(captured_queries), 6)
		self.assertIn(
			"COALESCE(NULLIF(`tabPOS Invoice`.`vunapos_session_cashier`,''),"
			"NULLIF(`tabPOS Invoice`.`cashier`,''),`tabPOS Invoice`.`owner`)='cashier@onja.com'",
			captured_queries[0],
		)
		self.assertIn("`tabPOS Invoice`.`docstatus` IN (1,2)", captured_queries[0])
		self.assertIn("FROM `tabSales Team`", captured_queries[1])
		self.assertIn("FROM `tabRestaurant Session`", captured_queries[2])
		self.assertIn("FROM `tabRestaurant Session Table`", captured_queries[3])
		self.assertIn("FROM `tabRestaurant Table`", captured_queries[4])
		self.assertIn("`status`='Cancelled'", captured_queries[5])


if __name__ == "__main__":
	unittest.main()

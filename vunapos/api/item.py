import frappe

from vunapos.services.item_service import (
	checkout_item_facts,
	get_item_details_for_pos,
	get_product_bundle_details,
	get_stock_quantities,
	resolve_scanned_barcode,
)
from vunapos.services.item_service import (
	get_template_variants as get_template_variants_service,
)
from vunapos.services.item_service import search_items as search_items_service
from vunapos.utils.response import failure, success


@frappe.whitelist()
def search_items(
	query: str | None = None,
	pos_profile: str | None = None,
	customer: str | None = None,
	price_list: str | None = None,
	limit: int | None = None,
):
	try:
		return success(
			search_items_service(
				query=query,
				pos_profile=pos_profile,
				customer=customer,
				price_list=price_list,
				limit=limit,
			)
		)
	except Exception as exc:
		return failure(str(exc), code=exc.__class__.__name__)


@frappe.whitelist()
def get_checkout_items(
	pos_profile: str, item_codes: list[str], customer: str | None = None, price_list: str | None = None
):
	try:
		return success(checkout_item_facts(item_codes, pos_profile, customer, price_list))
	except Exception as exc:
		return failure(str(exc), code=exc.__class__.__name__)


@frappe.whitelist()
def subscribe_stock_balances(pos_profile: str, item_codes: list[str]):
	from vunapos.services.stock_change_events import subscribe_retail

	try:
		return success(subscribe_retail(item_codes, pos_profile))
	except Exception as exc:
		return failure(str(exc), code=exc.__class__.__name__)


@frappe.whitelist()
def get_stock_balances(pos_profile: str, item_codes: list[str]):
	try:
		return success(get_stock_quantities(item_codes, pos_profile))
	except Exception as exc:
		return failure(str(exc), code=exc.__class__.__name__)


@frappe.whitelist()
def get_item_details(
	item_code: str,
	pos_profile: str | None = None,
	customer: str | None = None,
	price_list: str | None = None,
):
	try:
		return success(
			get_item_details_for_pos(
				item_code=item_code,
				pos_profile=pos_profile,
				customer=customer,
				price_list=price_list,
			)
		)
	except Exception as exc:
		return failure(str(exc), code=exc.__class__.__name__)


@frappe.whitelist()
def get_product_bundle(
	item_code: str,
	pos_profile: str | None = None,
	customer: str | None = None,
	price_list: str | None = None,
):
	try:
		return success(
			get_product_bundle_details(
				item_code=item_code,
				pos_profile=pos_profile,
				customer=customer,
				price_list=price_list,
			)
		)
	except Exception as exc:
		return failure(str(exc), code=exc.__class__.__name__)


@frappe.whitelist()
def get_template_variants(
	template_item_code: str,
	pos_profile: str | None = None,
	customer: str | None = None,
	price_list: str | None = None,
):
	try:
		return success(
			get_template_variants_service(
				template_item_code=template_item_code,
				pos_profile=pos_profile,
				customer=customer,
				price_list=price_list,
			)
		)
	except Exception as exc:
		return failure(str(exc), code=exc.__class__.__name__)


@frappe.whitelist()
def resolve_barcode(
	barcode: str,
	pos_profile: str | None = None,
	customer: str | None = None,
	price_list: str | None = None,
):
	try:
		return success(
			resolve_scanned_barcode(
				barcode=barcode,
				pos_profile=pos_profile,
				customer=customer,
				price_list=price_list,
			)
		)
	except Exception as exc:
		return failure(str(exc), code=exc.__class__.__name__)

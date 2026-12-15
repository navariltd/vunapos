"""Short-lived, site-local subscriptions to the pools in one authorized menu response."""

from time import time
from uuid import uuid4

import frappe
from frappe import _
from redis.exceptions import RedisError

PREFIX = "vunapos:restaurant:pools:v1:"
# get_value expects Frappe's serialized format, not the legacy raw Redis UUID.
GENERATION_KEY = PREFIX + "generation:v2"
MAPPING_SECONDS = 600


def mapping_generation():
	# Losing the generation must also invalidate any surviving subscriptions.
	try:
		value = frappe.cache.get_value(GENERATION_KEY, use_local_cache=False)
		if value is not None:
			return value
		# Only the first reader after invalidation needs to initialize the key.
		with frappe.cache.lock(
			frappe.cache.make_key(GENERATION_KEY + ":lock"), timeout=5, blocking_timeout=2
		):
			value = frappe.cache.get_value(GENERATION_KEY, use_local_cache=False)
			if value is None:
				frappe.cache.set_value(GENERATION_KEY, uuid4().hex.encode())
				# The wrapper can suppress a failed Redis write; don't issue a
				# subscription unless other workers can read the generation.
				value = frappe.cache.get_value(GENERATION_KEY, use_local_cache=False)
			return value
	except RedisError:
		return None


def invalidate_mapping(*args):
	frappe.db.after_commit.add(_rotate_generation)


def _rotate_generation():
	frappe.cache.delete_value(GENERATION_KEY)


def subscribe(profile, scope, pools, boms, items):
	from vunapos.services.kitchen_service import allowed_stations

	generation, service, table, floor = scope
	if not generation:
		return None
	revision = uuid4().hex
	mapping = {
		"user": frappe.session.user,
		"profile": profile.name,
		"generation": generation,
		"service": service,
		"table": table,
		"floor": floor,
		"boms": boms,
		"items": items,
		"stations": {
			s.name for s in allowed_stations(profile.vunapos_restaurant, profile.vunapos_branch, floor)
		}
		if boms
		else set(),
		"pools": {pool: pair for pair, pool in pools.items()},
	}
	frappe.cache.set_value(PREFIX + revision, mapping, expires_in_sec=MAPPING_SECONDS)
	return revision


def _expired():
	from vunapos.services.kitchen_service import fail

	fail("MENU_STOCK_MAPPING_EXPIRED", _("This menu stock mapping is no longer available. Reload the menu."))


def refresh(pos_profile, mapping_revision, pool_ids):
	from vunapos.services.floor_plan_service import require_restaurant_profile
	from vunapos.services.kitchen_service import allowed_stations
	from vunapos.services.menu_service import resolve_table_floor
	from vunapos.services.profile_service import resolve_pos_profile
	from vunapos.services.restaurant_stock_service import (
		_can_read_balances,
		_read_pool_balances,
		_readable_boms,
	)
	from vunapos.services.service_type_service import resolve_service_type

	if len(mapping_revision) != 32 or any(c not in "0123456789abcdef" for c in mapping_revision):
		_expired()
	if (
		not isinstance(pool_ids, list)
		or not 1 <= len(pool_ids) <= 200
		or not all(isinstance(p, str) for p in pool_ids)
	):
		frappe.throw(_("Choose between 1 and 200 menu stock keys."))
	profile = resolve_pos_profile(pos_profile)
	require_restaurant_profile(profile.name)
	m = frappe.cache.get_value(PREFIX + mapping_revision, use_local_cache=False)
	if (
		not m
		or m["profile"] != profile.name
		or m["user"] != frappe.session.user
		or m["generation"] != mapping_generation()
	):
		_expired()
	if not _can_read_balances() or any(p not in m["pools"] for p in pool_ids):
		_expired()
	resolve_service_type(profile, m["service"])
	floor = resolve_table_floor(profile.name, m["table"])
	if floor != m["floor"] or _readable_boms(m["boms"]) != m["boms"]:
		_expired()
	if m["boms"] and m["stations"] != {
		s.name for s in allowed_stations(profile.vunapos_restaurant, profile.vunapos_branch, floor)
	}:
		_expired()
	if set(m["items"]) != set(
		frappe.get_list("Item", filters={"name": ["in", m["items"]]}, pluck="name", limit_page_length=0)
	):
		_expired()
	from vunapos.services.stock_change_events import watch

	balances = _read_pool_balances({m["pools"][p]: p for p in pool_ids})
	watch(mapping_revision, {p: m["pools"][p] for p in balances})
	return {
		"mapping_revision": mapping_revision,
		"expires": int(time() * 1000) + 60000,
		"balances": balances,
	}

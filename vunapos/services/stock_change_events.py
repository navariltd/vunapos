"""Advisory invalidations for tills that have requested a live stock balance."""

import hashlib
import json
from collections import defaultdict
from time import time

import frappe
from frappe.realtime import get_user_room
from redis.exceptions import RedisError

from vunapos.services.restaurant_balance_subscription import MAPPING_SECONDS, PREFIX, mapping_generation

EVENT = "vunapos_menu_stock_changed"
RETAIL_EVENT = "vunapos_retail_stock_changed"
WATCHING = PREFIX + "listeners"


def _index_key(pair):
	digest = hashlib.sha256(json.dumps(pair, separators=(",", ":")).encode()).hexdigest()
	return frappe.cache.make_key(PREFIX + "watch:" + digest)


def watch(revision, pools):
	"""Index only keys returned by a permission-checked read. Expire abandoned indexes."""
	if not pools:
		return
	try:
		pipe = frappe.cache.pipeline(transaction=False)
		now = time()
		for pair in pools.values():
			key = _index_key(pair)
			pipe.zremrangebyscore(key, "-inf", now)
			pipe.zadd(key, {revision: now + MAPPING_SECONDS})
			pipe.expire(key, MAPPING_SECONDS)
		pipe.set(frappe.cache.make_key(WATCHING), 1, ex=MAPPING_SECONDS)
		pipe.execute()
	except RedisError:
		# Poll/reconnect still works without notifications.
		pass


def capture(doc, method=None):
	"""Capture the first balance before ledger movement or a native Bin.db_set."""
	pair = (doc.item_code, doc.warehouse)
	if not all(pair):
		return
	pending = getattr(frappe.local, "vunapos_pending_stock", None)
	if pending is None:
		try:
			listening = frappe.cache.exists(WATCHING)
		except RedisError:
			listening = False
		# No subscribed tills: one Redis probe per transaction, no per-item reads.
		frappe.db.after_rollback.add(_discard)
		if not listening:
			frappe.local.vunapos_pending_stock = False
			frappe.db.after_commit.add(_discard)
			return
		pending = frappe.local.vunapos_pending_stock = {}
		frappe.db.after_commit.add(_flush)
	if pending is False or pair in pending:
		return
	try:
		watched = frappe.cache.exists(_index_key(pair), shared=True)
	except RedisError:
		watched = False
	pending[pair] = _balance(pair) if watched else None


def _balance(pair):
	row = frappe.db.get_value(
		"Bin", {"item_code": pair[0], "warehouse": pair[1]}, ["actual_qty", "reserved_stock"]
	)
	# Distinguish a missing bin from a bin with zero stock.
	return tuple(row) if row else ()


def _discard():
	frappe.local.vunapos_pending_stock = None
	frappe.local.vunapos_tracked_writes = None


def capture_tracking(doc, method=None):
	# A batch substitution can leave total stock unchanged. Keep only ledger
	# witnesses for watched bins, and verify they survived any savepoint rollback.
	pending = getattr(frappe.local, "vunapos_pending_stock", None)
	if not pending or pending.get((doc.item_code, doc.warehouse)) is None:
		return
	if doc.get("serial_and_batch_bundle") or doc.get("batch_no") or doc.get("serial_no"):
		writes = getattr(frappe.local, "vunapos_tracked_writes", None)
		if writes is None:
			writes = frappe.local.vunapos_tracked_writes = set()
		writes.add(doc.name)


def _flush():
	pending = frappe.local.vunapos_pending_stock or {}
	writes = getattr(frappe.local, "vunapos_tracked_writes", None)
	_discard()
	# Savepoint rollbacks don't clear after_commit callbacks. Compare committed
	# balances to the first observed values so undone work produces no hint.
	by_warehouse = defaultdict(list)
	for (code, warehouse), before in pending.items():
		if before is not None:
			by_warehouse[warehouse].append(code)
	changed = set()
	if writes:
		changed.update(
			tuple(row)
			for row in frappe.get_all(
				"Stock Ledger Entry",
				filters={"name": ["in", list(writes)], "docstatus": 1},
				fields=["item_code", "warehouse"],
				as_list=True,
			)
		)
	for warehouse, codes in by_warehouse.items():
		current = {
			code: (actual, reserved)
			for code, actual, reserved in frappe.get_all(
				"Bin",
				filters={"warehouse": warehouse, "item_code": ["in", codes]},
				fields=["item_code", "actual_qty", "reserved_stock"],
				as_list=True,
			)
		}
		changed.update(
			(code, warehouse) for code in codes if current.get(code, ()) != pending[code, warehouse]
		)
	if not changed:
		return
	pipe = frappe.cache.pipeline(transaction=False)
	for pair in changed:
		pipe.zrangebyscore(_index_key(pair), time(), "+inf")
	by_revision = defaultdict(set)
	for pair, revisions in zip(changed, pipe.execute(), strict=True):
		for revision in revisions:
			by_revision[revision.decode()].add(pair)
	generation = mapping_generation()
	for revision, pairs in by_revision.items():
		mapping = frappe.cache.get_value(PREFIX + revision, use_local_cache=False)
		if not mapping or mapping["generation"] != generation:
			for pair in pairs:
				frappe.cache.zrem(_index_key(pair), revision)
			continue
		retail = "dependencies" in mapping
		ids = (
			sorted({i for pair in pairs for i in mapping["dependencies"].get(pair, [])})
			if retail
			else [pool for pool, pair in mapping["pools"].items() if pair in pairs]
		)
		if ids:
			# An explicit room avoids Frappe routing background submits to the job room.
			frappe.publish_realtime(
				RETAIL_EVENT if retail else EVENT,
				{"mapping_revision": revision, "pool_ids": ids},
				room=get_user_room(mapping["user"]),
			)


def subscribe_retail(item_codes, pos_profile):
	"""Only expose the same balances as the profile-authorized retail stock read."""
	from vunapos.services.item_service import _get_product_bundle_map, _stock_quantities, _stock_request

	codes, profile = _stock_request(item_codes, pos_profile)
	generation = mapping_generation()
	revision = None
	if profile.warehouse and generation:
		# Repeated registrations for the same cashier/window reuse a bounded Redis entry.
		revision = hashlib.sha256(
			json.dumps([generation.decode(), frappe.session.user, profile.name, codes]).encode()
		).hexdigest()
		dependencies = defaultdict(list)
		bundles = _get_product_bundle_map(codes)
		for index, code in enumerate(codes):
			for part in {
				code,
				*(row["item_code"] for row in bundles.get(code, {}).get("items", []) if row["is_stock_item"]),
			}:
				dependencies[(part, profile.warehouse)].append(str(index))
		frappe.cache.set_value(
			PREFIX + revision,
			{"generation": generation, "user": frappe.session.user, "dependencies": dict(dependencies)},
			expires_in_sec=MAPPING_SECONDS,
		)
		watch(revision, dict(enumerate(dependencies)))
	return {"mapping_revision": revision, "balances": _stock_quantities(codes, profile)}

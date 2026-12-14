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


def _flush():
	pending = frappe.local.vunapos_pending_stock or {}
	_discard()
	# Savepoint rollbacks don't clear after_commit callbacks. Compare committed
	# balances to the first observed values so undone work produces no hint.
	by_warehouse = defaultdict(list)
	for (code, warehouse), before in pending.items():
		if before is not None:
			by_warehouse[warehouse].append(code)
	changed = []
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
		changed.extend(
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
		ids = [pool for pool, pair in mapping["pools"].items() if pair in pairs]
		if ids:
			# An explicit room avoids Frappe routing background submits to the job room.
			frappe.publish_realtime(
				EVENT, {"mapping_revision": revision, "pool_ids": ids}, room=get_user_room(mapping["user"])
			)

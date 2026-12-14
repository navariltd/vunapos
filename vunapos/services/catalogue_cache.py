"""Short-lived Redis caches for permission-scoped POS catalogue responses."""

import hashlib
import json

import frappe

CACHE_KEY_PREFIX = "vunapos:catalogue:v2:"
CACHE_TTL_SECONDS = 30


def _key(kind, *parts):
	digest = hashlib.sha256(json.dumps(parts, separators=(",", ":")).encode()).hexdigest()
	return f"{CACHE_KEY_PREFIX}{kind}:{digest}"


def item_search_key(user, query, profile, customer, price_list, limit, item_groups=None, item_codes=None):
	groups = None if item_groups is None else sorted(item_groups)
	codes = None if item_codes is None else sorted(item_codes)
	kind = "tracked-search" if len(query or "") >= 3 else "items"
	return _key(kind, user, query, profile, customer, price_list, limit, groups, codes)


def customer_search_key(user, query, limit, customer_groups=None, profile=None):
	return _key("customers", user, query, limit, sorted(customer_groups or []), profile)


def item_structure_key(user, profile, items):
	# Only enrich rows already selected for this request. A different selection or
	# a saved change to an Item (including its child tables) must miss this cache.
	return _key("item-structure", user, profile, sorted((row.name, str(row.modified)) for row in items))


def get(key):
	return frappe.cache.get_value(key)


def set(key, value, *, ttl=CACHE_TTL_SECONDS):
	frappe.cache.set_value(key, value, expires_in_sec=ttl)


def invalidate_customer_search_cache(*args):
	frappe.cache.delete_keys(CACHE_KEY_PREFIX + "customers:")


def invalidate_tracked_search_cache(*args):
	frappe.cache.delete_keys(CACHE_KEY_PREFIX + "tracked-search:")


def invalidate_catalogue_cache(doc=None, method=None):
	"""Configuration changes invalidate item results; stock quantities are never cached here."""
	frappe.cache.delete_keys(CACHE_KEY_PREFIX + "items:")
	invalidate_tracked_search_cache()
	if doc and doc.doctype == "POS Profile":
		invalidate_customer_search_cache()

"""Name-only suggestions for typed searches beyond the browser's cached catalogue."""

import re

import frappe


def _near_word(token, word):
	if len(token) < 4 or not token.isalpha() or not word.isalpha() or abs(len(token) - len(word)) > 1:
		return False
	i = next(
		(i for i, (a, b) in enumerate(zip(token, word, strict=False)) if a != b), min(len(token), len(word))
	)
	if len(token) != len(word):
		return token[i + (len(token) > len(word)) :] == word[i + (len(word) > len(token)) :]
	return token[i + 1 :] == word[i + 1 :] or (
		token[i : i + 2] == word[i : i + 2][::-1] and token[i + 2 :] == word[i + 2 :]
	)


def _matches(tokens, name):
	words = re.findall(r"[^\W_]+", name.lower())
	rest = []
	for token in tokens:
		if token in words:
			words.remove(token)
		else:
			rest.append(token)
	for token in rest:
		match = next((word for word in words if _near_word(token, word)), None)
		if match is None:
			return False
		words.remove(match)
	return True


def suggested_codes(query, filters, existing, limit):
	tokens = query.lower().split()
	if not tokens or not all(token.isalnum() for token in tokens) or not any(c.isalpha() for c in query):
		return []
	anchor = max(tokens, key=len)
	if len(tokens) == 1 and (len(anchor) < 4 or not anchor.isalpha()):
		return []
	parts = [anchor]
	if anchor.isalpha() and len(anchor) >= 4:
		# After one edit at least one half is intact, except a swap across
		# the midpoint, for which we can search the transposed word directly.
		mid = len(anchor) // 2
		parts = [
			anchor[:mid],
			anchor[mid:],
			anchor[: mid - 1] + anchor[mid - 1 : mid + 1][::-1] + anchor[mid + 1 :],
		]
	candidates = frappe.get_all(
		"Item",
		filters=filters,
		or_filters=[["Item", "item_name", "like", f"%{part}%"] for part in dict.fromkeys(parts)],
		fields=["name", "item_name"],
		order_by="item_name asc, name asc",
	)
	matches = []
	for row in candidates:
		if row.name not in existing and _matches(tokens, row.item_name):
			matches.append(row.name)
			if len(matches) == limit:
				break
	return matches

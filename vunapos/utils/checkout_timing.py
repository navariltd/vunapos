"""Request-local preview timings, with no document identifiers or persisted logs."""

from contextlib import contextmanager
from time import perf_counter

import frappe


@contextmanager
def checkout_preview_timing():
	started = perf_counter()
	durations = []

	@contextmanager
	def phase(name):
		phase_started = perf_counter()
		try:
			yield
		finally:
			durations.append((name, (perf_counter() - phase_started) * 1000))

	try:
		yield phase
	finally:
		durations.append(("total", (perf_counter() - started) * 1000))
		headers = getattr(frappe.local, "response_headers", None)
		if headers is not None:
			metrics = ", ".join(f"pos_preview_{name};dur={duration:.2f}" for name, duration in durations)
			previous = headers.get("Server-Timing")
			headers["Server-Timing"] = f"{previous}, {metrics}" if previous else metrics

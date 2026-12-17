from html import escape

import frappe

from vunapos.branding import get_pos_branding, json_for_script

no_cache = 1


def get_context(context):
	branding = get_pos_branding()
	context.update(
		{
			"build_version": frappe.utils.get_build_version(),
			"vunapos_site_name": frappe.local.site,
			"vunapos_app_title": escape(branding["title"], quote=True),
			"vunapos_branding_json": json_for_script(branding),
		}
	)
	return context

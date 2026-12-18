app_name = "vunapos"
app_title = "VunaPOS"
app_publisher = "Navari Limited"
app_description = "VunaPOS"
app_email = "solutions@navari.co.ke"
app_license = "agpl-3.0"

# Apps
# ------------------

required_apps = ["frappe/erpnext"]

# Each item in the list will be shown as an app in the apps page
app_logo_url = "/assets/vunapos/logo.png"
app_icon_title = "VunaPOS"
app_home = "/vunapos"

add_to_apps_screen = [
	{
		"name": app_name,
		"logo": app_logo_url,
		"title": app_title,
		"route": "/vunapos",
		"desk_route": "/desk/vunapos/pos-profile",
		"has_permission": "vunapos.permissions.has_app_permission",
	},
]

fixtures = [
	{
		"doctype": "Custom HTML Block",
		"filters": [["name", "=", "VunaPOS Launcher"]],
	}
]

# Includes in <head>
# ------------------

# include js, css files in header of desk.html
# app_include_css = "/assets/vunapos/css/vunapos.css"
app_include_js = [
	"/assets/vunapos/js/receipt_inspection_context.js",
	"/assets/vunapos/js/branding_fallback.js",
]

boot_session = "vunapos.branding.apply_branding_to_boot"

# include js, css files in header of web template
# web_include_css = "/assets/vunapos/css/vunapos.css"
# web_include_js = "/assets/vunapos/js/vunapos.js"

# include custom scss in every website theme (without file extension ".scss")
# website_theme_scss = "vunapos/public/scss/website"

# include js, css files in header of web form
# webform_include_js = {"doctype": "public/js/doctype.js"}
# webform_include_css = {"doctype": "public/css/doctype.css"}

# include js in page
# page_js = {"page" : "public/js/file.js"}

# include js in doctype views
doctype_js = {
	"Item": "public/js/item_restaurant.js",
	"POS Profile": "public/js/pos_profile.js",
	"POS Settings": "public/js/pos_profile.js",
	"Quality Inspection": "public/js/quality_inspection.js",
}
# doctype_list_js = {"doctype" : "public/js/doctype_list.js"}
# doctype_tree_js = {"doctype" : "public/js/doctype_tree.js"}
# doctype_calendar_js = {"doctype" : "public/js/doctype_calendar.js"}

# Svg Icons
# ------------------
# include app icons in desk
app_include_icons = ["/assets/vunapos/icons/vunapos-icons.svg"]

# Home Pages
# ----------

# application home page (will override Website Settings)
# home_page = "login"

# website user home page (by Role)
# role_home_page = {
# 	"Role": "home_page"
# }

# Generators
# ----------

# automatically create page for each record of this doctype
# website_generators = ["Web Page"]

# automatically load and sync documents of this doctype from downstream apps
# importable_doctypes = [doctype_1]

# Jinja
# ----------

# add methods and filters to jinja environment
jinja = {
	"methods": [
		"vunapos.utils.print_context.vunapos_receipt_context",
		"vunapos.utils.print_context.vunapos_kitchen_ticket_context",
	],
}

# Installation
# ------------

# before_install = "vunapos.install.before_install"
after_install = "vunapos.setup.utils.ensure_vunapos_custom_fields"
after_migrate = "vunapos.setup.utils.ensure_vunapos_custom_fields"

# Uninstallation
# ------------

# before_uninstall = "vunapos.uninstall.before_uninstall"
# after_uninstall = "vunapos.uninstall.after_uninstall"

# Integration Setup
# ------------------
# To set up dependencies/integrations with other apps
# Name of the app being installed is passed as an argument

# before_app_install = "vunapos.utils.before_app_install"
# after_app_install = "vunapos.utils.after_app_install"

# Integration Cleanup
# -------------------
# To clean up dependencies/integrations with other apps
# Name of the app being uninstalled is passed as an argument

# before_app_uninstall = "vunapos.utils.before_app_uninstall"
# after_app_uninstall = "vunapos.utils.after_app_uninstall"

# Build
# ------------------
# To hook into the build process

# after_build = "vunapos.build.after_build"

# Desk Notifications
# ------------------
# See frappe.core.notifications.get_notification_config

# notification_config = "vunapos.notifications.get_notification_config"

# Permissions
# -----------
# Permissions evaluated in scripted ways

# permission_query_conditions = {
# 	"Event": "frappe.desk.doctype.event.event.get_permission_query_conditions",
# }
#
# has_permission = {
# 	"Event": "frappe.desk.doctype.event.event.has_permission",
# }
permission_query_conditions = {
	"Restaurant": "vunapos.restaurant_permissions.query_conditions",
	"Restaurant Floor": "vunapos.restaurant_permissions.floor_conditions",
	"Restaurant Table": "vunapos.restaurant_permissions.table_conditions",
	"Restaurant Session": "vunapos.restaurant_permissions.session_conditions",
	"Kitchen Station": "vunapos.restaurant_permissions.station_conditions",
	"Restaurant Availability": "vunapos.restaurant_permissions.availability_conditions",
	"Kitchen Order Ticket": "vunapos.restaurant_permissions.ticket_conditions",
	"Kitchen Ticket Action": "vunapos.restaurant_permissions.ticket_action_conditions",
	"Sales Order": "vunapos.restaurant_permissions.order_conditions",
}
has_permission = {
	"VunaPOS Gateway Payment Link": "vunapos.restaurant_permissions.gateway_link_has_permission",
	"Restaurant": "vunapos.restaurant_permissions.has_permission",
	"Restaurant Floor": "vunapos.restaurant_permissions.related_has_permission",
	"Restaurant Table": "vunapos.restaurant_permissions.related_has_permission",
	"Restaurant Session": "vunapos.restaurant_permissions.related_has_permission",
	"Kitchen Station": "vunapos.restaurant_permissions.related_has_permission",
	"Restaurant Availability": "vunapos.restaurant_permissions.related_has_permission",
	"Kitchen Order Ticket": "vunapos.restaurant_permissions.related_has_permission",
	"Kitchen Ticket Action": "vunapos.restaurant_permissions.related_has_permission",
	"Sales Order": "vunapos.restaurant_permissions.related_has_permission",
}

# Document Events
# ---------------
# Hook on document methods and events

doc_events = {
	doctype: {
		"on_update": "vunapos.realtime.publish_configuration_change",
		"on_trash": "vunapos.realtime.publish_configuration_change",
	}
	for doctype in (
		"POS Profile",
		"POS Settings",
		"Accounts Settings",
		"Selling Settings",
		"Sales Taxes and Charges Template",
		"Item Tax Template",
		"Item",
		"Item Price",
		"Price List",
		"Pricing Rule",
		"Mode of Payment",
		"Restaurant",
		"Restaurant Menu",
		"Menu Section",
		"Restaurant Modifier Group",
		"Kitchen Station",
		"Restaurant Availability",
	)
}
doc_events["POS Settings"] = {
	"validate": [
		"vunapos.services.checkout_field_service.validate_global_checkout_fields",
		"vunapos.services.restaurant_sound_settings.validate_sound_settings",
		"vunapos.branding.validate_branding",
	],
	"on_update": [
		"vunapos.realtime.publish_configuration_change",
		"vunapos.branding.invalidate_branding_cache",
	],
	"on_trash": "vunapos.realtime.publish_configuration_change",
}
doc_events["Payment Entry"] = {"before_cancel": "vunapos.services.cash_drop_service.reverse_transfer"}
doc_events["POS Profile"] = {
	"validate": [
		"vunapos.services.cash_drop_service.validate_settings",
		"vunapos.services.payment_settings.validate_checkout_payment_entries",
		"vunapos.services.checkout_field_service.validate_global_checkout_fields",
		"vunapos.services.restaurant_service.validate_profile_restaurant",
		"vunapos.services.restaurant_sound_settings.validate_sound_settings",
		"vunapos.services.customer_service.validate_profile_customer_defaults",
		"vunapos.services.pin_service.name_new_pin_rows",
	],
	"before_save": "vunapos.realtime.capture_pos_profile_realtime_recipients",
	"on_update": "vunapos.realtime.publish_configuration_change",
	"on_trash": "vunapos.realtime.publish_configuration_change",
}
doc_events["Branch"] = {
	"validate": "vunapos.services.restaurant_service.validate_branch_doc",
}
doc_events["Item"]["validate"] = "vunapos.services.modifier_service.validate_item_options"
doc_events["Sales Order"] = {
	"before_validate": [
		"vunapos.services.customer_group_service.validate_retail_customer_group",
		"vunapos.services.item_group_service.validate_retail_document",
	],
	"validate": [
		"vunapos.services.restaurant_location_service.validate_location_snapshot",
		"vunapos.services.restaurant_session_service.protect_session_round",
	],
	"on_cancel": "vunapos.services.kitchen_lifecycle_service.allow_cancelled_order_audit_links",
	"on_submit": "vunapos.services.kitchen_service.generate_tickets",
	"before_cancel": "vunapos.services.kitchen_service.protect_order_cancellation",
	"before_update_after_submit": [
		"vunapos.services.restaurant_location_service.validate_location_snapshot",
		"vunapos.services.restaurant_session_service.protect_committed_round",
	],
}
doc_events["Stock Entry"] = {
	"before_insert": [
		"vunapos.services.restaurant_stop_service.lock_production",
		"vunapos.services.restaurant_remake_service.lock_native_production",
	],
	"before_validate": [
		"vunapos.services.restaurant_stop_service.lock_production",
		"vunapos.services.restaurant_remake_service.lock_native_production",
	],
	"validate": [
		"vunapos.services.restaurant_remake_service.protect_issue",
		"vunapos.services.restaurant_stop_service.protect_entry",
	],
	"on_submit": "vunapos.services.restaurant_remake_service.consume_native_output",
	"before_cancel": [
		"vunapos.services.restaurant_stop_service.lock_production",
		"vunapos.services.restaurant_remake_service.protect_issue",
		"vunapos.services.restaurant_stop_service.protect_entry",
	],
}
# Balances are overlaid at read time. Only tracking identifiers change search membership.
for _doctype in ("Batch", "Serial No"):
	doc_events[_doctype] = {
		event: "vunapos.services.catalogue_cache.invalidate_tracked_search_cache"
		for event in ("on_update", "on_trash", "after_rename")
	}
doc_events["Customer"] = {
	event: "vunapos.services.catalogue_cache.invalidate_customer_search_cache"
	for event in ("on_update", "on_trash", "after_rename")
}
doc_events["Stock Ledger Entry"] = {
	"before_insert": "vunapos.services.stock_change_events.capture",
	"on_submit": "vunapos.services.stock_change_events.capture_tracking",
}
doc_events["Bin"] = {"before_change": "vunapos.services.stock_change_events.capture"}
doc_events["Product Bundle"] = {
	event: "vunapos.services.catalogue_cache.invalidate_catalogue_cache"
	for event in ("on_update", "on_trash")
}

doc_events.update(
	{
		"VunaPOS Gateway Payment Link": {
			"on_update": "vunapos.realtime.publish_gateway_payment_change",
		},
		"KE Payment Request": {
			"on_change": "vunapos.services.gateway_payment_service.sync_gateway_payment_source_change",
		},
		"KE C2B Payment Register": {
			"on_change": "vunapos.services.gateway_payment_service.sync_gateway_payment_source_change",
		},
	}
)

# Scheduled Tasks
# ---------------

for _billing_doctype in ("Sales Invoice", "POS Invoice"):
	doc_events.setdefault(_billing_doctype, {}).update(
		{
			"before_validate": [
				"vunapos.services.customer_group_service.validate_retail_customer_group",
				"vunapos.services.item_group_service.validate_retail_document",
			],
			"validate": [
				"vunapos.services.restaurant_location_service.validate_location_snapshot",
				"vunapos.services.restaurant_billing_service.validate_billing_invoice",
				"vunapos.services.restaurant_waste_service.protect_waste_accounting",
			],
			"before_update_after_submit": "vunapos.services.restaurant_location_service.validate_location_snapshot",
			"on_submit": "vunapos.services.restaurant_billing_service.on_submit",
			"before_submit": "vunapos.services.restaurant_billing_service.before_submit",
			"before_cancel": "vunapos.services.restaurant_waste_service.protect_waste_accounting",
		}
	)

doc_events["Sales Invoice"]["validate"].append(
	"vunapos.services.checkout_receipt_service.protect_checkout_intent"
)
doc_events["Sales Invoice"]["before_print"] = (
	"vunapos.services.checkout_receipt_service.display_checkout_payments"
)

scheduler_events = {
	"cron": {
		"*/5 * * * *": ["vunapos.services.checkout_queue_service.recover_stale_checkout_jobs"],
		"17 * * * *": ["vunapos.services.checkout_queue_service.audit_checkout_queue_integrity"],
		"*/10 * * * *": ["vunapos.services.gateway_payment_service.expire_stale_gateway_payment_links"],
	},
}

# Testing
# -------

before_tests = "vunapos.setup.utils.before_tests"

# Extend DocType Class
# ------------------------------
#
# Specify custom mixins to extend the standard doctype controller.
# extend_doctype_class = {
# 	"Task": "vunapos.custom.task.CustomTaskMixin"
# }
extend_doctype_class = {
	"POS Closing Entry": "vunapos.overrides.pos_closing_entry.VunaPOSClosingEntryMixin",
	"POS Opening Entry": "vunapos.overrides.pos_opening_entry.VunaPOSOpeningEntryMixin",
	"Sales Invoice": [
		"vunapos.overrides.sales_invoice.VunaPOSSalesInvoiceReservationMixin",
		"vunapos.overrides.service_type_pricing.VunaPOSServiceTypePricingMixin",
	],
	"POS Invoice": [
		"vunapos.overrides.credit_sale.VunaPOSCreditSaleMixin",
		"vunapos.overrides.service_type_pricing.VunaPOSServiceTypePricingMixin",
	],
	"Stock Reservation Entry": "vunapos.overrides.stock_reservation_entry.VunaPOSStockReservationEntryMixin",
}

# Overriding Methods
# ------------------------------
#
# override_whitelisted_methods = {
# 	"frappe.desk.doctype.event.event.get_events": "vunapos.event.get_events"
# }
#
# each overriding function accepts a `data` argument;
# generated from the base implementation of the doctype dashboard,
# along with any modifications made in other Frappe apps
# override_doctype_dashboards = {
# 	"Task": "vunapos.task.get_dashboard_data"
# }

# exempt linked doctypes from being automatically cancelled
#
# auto_cancel_exempted_doctypes = ["Auto Repeat"]

# Ignore links to specified DocTypes when deleting documents
# -----------------------------------------------------------

# ignore_links_on_delete = ["Communication", "ToDo"]

# Request Events
# ----------------
# before_request = ["vunapos.utils.before_request"]
# after_request = ["vunapos.utils.after_request"]

# Job Events
# ----------
# before_job = ["vunapos.utils.before_job"]
# after_job = ["vunapos.utils.after_job"]

# User Data Protection
# --------------------

# user_data_fields = [
# 	{
# 		"doctype": "{doctype_1}",
# 		"filter_by": "{filter_by}",
# 		"redact_fields": ["{field_1}", "{field_2}"],
# 		"partial": 1,
# 	},
# 	{
# 		"doctype": "{doctype_2}",
# 		"filter_by": "{filter_by}",
# 		"partial": 1,
# 	},
# 	{
# 		"doctype": "{doctype_3}",
# 		"strict": False,
# 	},
# 	{
# 		"doctype": "{doctype_4}"
# 	}
# ]

# Authentication and authorization
# --------------------------------

# auth_hooks = [
# 	"vunapos.auth.validate"
# ]

# Automatically update python controller files with type annotations for this app.
# export_python_type_annotations = True

# default_log_clearing_doctypes = {
# 	"Logging DocType Name": 30  # days to retain logs
# }

# Translation
# ------------
# List of apps whose translatable strings should be excluded from this app's translations.
# ignore_translatable_strings_from = []

website_route_rules = [
	{"from_route": "/vunapos/<path:app_path>", "to_route": "vunapos"},
	{"from_route": "/vunapos", "to_route": "vunapos"},
]

# Delivery records commit atomically with their immutable kitchen source events.
doc_events["Kitchen Order Ticket"] = {"on_submit": "vunapos.services.kitchen_printing.enqueue_ticket"}
doc_events["Kitchen Ticket Action"] = {"after_insert": "vunapos.services.kitchen_printing.enqueue_action"}

# Invalidate recipe/routing mappings, never on balance movement. The revision
# changes after commit so a rolled-back configuration edit doesn't evict tills.
for _doctype in (
	"BOM",
	"Item",
	"UOM",
	"Item Group",
	"Kitchen Station",
	"Restaurant Menu",
	"Menu Section",
	"Restaurant",
	"Restaurant Table",
	"Restaurant Floor",
	"Restaurant Service Type",
	"Restaurant Modifier Group",
	"Restaurant Availability",
	"POS Profile",
	"Item Price",
	"Product Bundle",
	"User Permission",
	"DocShare",
	"Custom DocPerm",
	"Property Setter",
	"User",
	"Role Profile",
):
	for _event in ("on_change", "after_delete", "after_rename"):
		doc_events.setdefault(_doctype, {})[_event] = (
			"vunapos.services.restaurant_balance_subscription.invalidate_mapping"
		)
permission_query_conditions["Kitchen Print Job"] = "vunapos.restaurant_permissions.print_job_conditions"
has_permission["Kitchen Print Job"] = "vunapos.restaurant_permissions.related_has_permission"
scheduler_events["cron"]["* * * * *"] = ["vunapos.services.kitchen_printing.recover"]

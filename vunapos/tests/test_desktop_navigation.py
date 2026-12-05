import json
import xml.etree.ElementTree as ET
from pathlib import Path
from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase

from vunapos.hooks import add_to_apps_screen


class TestVunaPOSDesktopNavigation(IntegrationTestCase):
	def setUp(self):
		frappe.set_user("Administrator")

	def test_sidebar_logo_uses_the_current_app_asset(self):
		root = Path(__file__).resolve().parents[1]
		sprite = ET.parse(root / "public" / "icons" / "vunapos-icons.svg")
		image = sprite.find(
			".//{http://www.w3.org/2000/svg}symbol[@id='icon-vunapos-duotone']/{http://www.w3.org/2000/svg}image"
		)
		self.assertIsNotNone(image)
		self.assertEqual(image.get("href"), "/assets/vunapos/logo.png")
		self.assertTrue((root / "public" / "logo.png").is_file())

	def test_apps_screen_has_one_entry_with_the_setup_route_as_desk_route(self):
		self.assertEqual(len(add_to_apps_screen), 1)
		entry = add_to_apps_screen[0]
		self.assertEqual(entry["name"], "vunapos")
		self.assertEqual(entry["title"], "VunaPOS")
		self.assertEqual(entry["route"], "/vunapos")
		self.assertEqual(entry["desk_route"], "/desk/vunapos/pos-profile")
		self.assertEqual(entry["logo"], "/assets/vunapos/logo.png")
		self.assertEqual(entry["has_permission"], "vunapos.permissions.has_app_permission")

	def test_frappe_apps_response_has_a_single_vunapos_entry(self):
		from frappe.apps import get_apps

		entries = [entry for entry in get_apps() if entry["name"] == "vunapos"]
		self.assertEqual(len(entries), 1)
		self.assertEqual(entries[0]["route"], "/vunapos")

	def test_desktop_grid_fixture_opens_the_existing_sidebar(self):
		root = Path(__file__).resolve().parents[1]
		icon = json.loads((root / "desktop_icon" / "vunapos_setup.json").read_text())
		sidebar = json.loads((root / "vunapos" / "sidebar" / "vunapos" / "vunapos.json").read_text())
		self.assertEqual(icon["label"], "POS Setup")
		self.assertEqual(icon["link"], "/desk/vunapos/pos-profile")
		self.assertEqual(icon["link_type"], "External")
		self.assertEqual(icon["logo_url"], "/assets/vunapos/workspace_logo.png")
		self.assertEqual(sidebar["name"], "VunaPOS")
		self.assertTrue(any(row.get("link_to") == "POS Profile" for row in sidebar["items"]))
		# Restaurant navigation can live in its own sidebar; this launcher opens POS setup.
		self.assertTrue(any(row.get("link_to") == "POS Settings" for row in sidebar["items"]))

	def test_desk_boot_payload_carries_the_desk_route_under_the_terminal_icon(self):
		from frappe.boot import get_app_data

		entries = [row for row in get_app_data() if row.get("app_name", "").startswith("vunapos")]
		self.assertEqual(len(entries), 1)
		self.assertEqual(entries[0]["app_name"], "vunapos")
		self.assertEqual(entries[0]["app_route"], "/vunapos")
		self.assertEqual(entries[0]["desk_route"], "/desk/vunapos/pos-profile")

	def test_pos_sidebar_links_to_cash_drop_list(self):
		from frappe.boot import get_module_sidebars

		rows = get_module_sidebars()["POS"]["items"]
		self.assertTrue(
			any(row.get("link_type") == "DocType" and row.get("link_to") == "POS Cash Drop" for row in rows)
		)

	def test_desk_route_opens_a_real_list_in_the_vunapos_shell_not_a_removed_workspace(self):
		from frappe.boot import get_module_sidebars

		sidebar = get_module_sidebars()["VunaPOS"]
		self.assertTrue(any(row.get("link_to") == "POS Profile" for row in sidebar["items"]))
		self.assertFalse(frappe.get_meta("POS Profile").issingle)
		desk_route = add_to_apps_screen[0]["desk_route"]
		self.assertEqual(desk_route.strip("/").split("/"), ["desk", "vunapos", "pos-profile"])

	def test_legacy_launcher_migration_does_not_redirect_setup_icon(self):
		from vunapos.patches.v1_0.remove_vunapos_workspace import execute

		with (
			patch("frappe.get_all", return_value=["VunaPOS"]) as get_all,
			patch("frappe.db.exists", return_value=False),
			patch("frappe.db.set_value") as set_value,
			patch("frappe.cache.delete_key"),
		):
			execute()
			self.assertEqual(
				get_all.call_args.kwargs["filters"]["label"], ["not in", ["VunaPOS Setup", "POS Setup"]]
			)
			set_value.assert_called_once_with(
				"Desktop Icon",
				"VunaPOS",
				{"link": "/vunapos", "link_type": "External"},
				update_modified=False,
			)

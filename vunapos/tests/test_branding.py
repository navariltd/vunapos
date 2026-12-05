from __future__ import annotations

import os
from io import BytesIO
from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase
from PIL import Image

from vunapos.branding import (
	APP_NAME,
	CACHE_KEY,
	LOGO_FIELD,
	SETTINGS_DOCTYPE,
	TITLE_FIELD,
	apply_branding_to_boot,
	get_app_branding,
	get_default_branding,
)
from vunapos.setup.utils import ensure_vunapos_custom_fields


def _make_image_bytes(
	fmt: str = "PNG",
	size: tuple[int, int] = (64, 64),
	color: tuple[int, int, int] = (12, 95, 168),
) -> bytes:
	buf = BytesIO()
	img = Image.new("RGBA" if fmt == "PNG" else "RGB", size, color)
	img.save(buf, format=fmt)
	return buf.getvalue()


def _attach_public_file(
	filename: str,
	content: bytes,
	*,
	is_private: int = 0,
	attached_to_doctype: str | None = SETTINGS_DOCTYPE,
	attached_to_name: str | None = SETTINGS_DOCTYPE,
	attached_to_field: str | None = LOGO_FIELD,
):
	return frappe.get_doc(
		{
			"doctype": "File",
			"file_name": filename,
			"is_private": is_private,
			"attached_to_doctype": attached_to_doctype,
			"attached_to_name": attached_to_name,
			"attached_to_field": attached_to_field,
			"content": content,
		}
	).insert(ignore_permissions=True)


def _make_user(email: str, roles: list[str]):
	if frappe.db.exists("User", email):
		user = frappe.get_doc("User", email)
		user.roles = []
		for role in roles:
			user.append("roles", {"role": role})
		user.save(ignore_permissions=True)
		return user
	return frappe.get_doc(
		{
			"doctype": "User",
			"email": email,
			"first_name": "Test",
			"last_name": "User",
			"enabled": 1,
			"send_welcome_email": 0,
			"roles": [{"role": role} for role in roles],
		}
	).insert(ignore_permissions=True)


class TestVunaPOSBranding(IntegrationTestCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		frappe.set_user("Administrator")
		ensure_vunapos_custom_fields()

	def setUp(self):
		frappe.set_user("Administrator")
		doc = frappe.get_single(SETTINGS_DOCTYPE)
		doc.set(TITLE_FIELD, "")
		doc.set(LOGO_FIELD, "")
		doc.save(ignore_permissions=True)
		frappe.cache.delete_value(CACHE_KEY)

	def test_b01_defaults_when_blank(self):
		default_title, default_logo = get_default_branding()
		branding = get_app_branding()
		self.assertEqual(branding, {"app_name": APP_NAME, "title": default_title, "logo": default_logo})

	def test_b02_independent_title_and_logo_override_and_clear(self):
		default_title, default_logo = get_default_branding()
		file_doc = _attach_public_file("vunapos-brand-a.png", _make_image_bytes("PNG", color=(10, 20, 30)))

		doc = frappe.get_single(SETTINGS_DOCTYPE)
		doc.set(TITLE_FIELD, "  Acme POS  ")
		doc.save()
		b = get_app_branding()
		self.assertEqual(b["title"], "Acme POS")
		self.assertEqual(b["logo"], default_logo)

		doc.reload()
		doc.set(LOGO_FIELD, file_doc.file_url)
		doc.save()
		b = get_app_branding()
		self.assertEqual(b["title"], "Acme POS")
		self.assertTrue(b["logo"].startswith(f"{file_doc.file_url}?v="))

		doc.set(TITLE_FIELD, "")
		doc.save()
		b = get_app_branding()
		self.assertEqual(b["title"], default_title)
		self.assertTrue(b["logo"].startswith(f"{file_doc.file_url}?v="))

		doc.set(LOGO_FIELD, "")
		doc.save()
		b = get_app_branding()
		self.assertEqual(b["title"], default_title)
		self.assertEqual(b["logo"], default_logo)

	def test_b03_b19_role_enforcement_and_accounts_manager_operational_save(self):
		_make_user("acct_mgr_branding@example.com", ["Accounts Manager"])
		_make_user("sys_mgr_branding@example.com", ["System Manager"])

		frappe.set_user("sys_mgr_branding@example.com")
		doc = frappe.get_single(SETTINGS_DOCTYPE)
		doc.set(TITLE_FIELD, "SysMgr POS")
		doc.save()
		self.assertEqual(get_app_branding()["title"], "SysMgr POS")

		frappe.set_user("acct_mgr_branding@example.com")
		doc = frappe.get_single(SETTINGS_DOCTYPE)
		doc.post_change_gl_entries = 1 if not doc.post_change_gl_entries else 0
		doc.save()
		self.assertEqual(get_app_branding()["title"], "SysMgr POS")

		doc.set(TITLE_FIELD, "SysMgr POS ")
		with self.assertRaises(frappe.PermissionError):
			doc.save()

	def test_b04_b11_boot_overlay_and_desk_route_gating(self):
		file_doc = _attach_public_file("vunapos-boot.webp", _make_image_bytes("WEBP", color=(40, 50, 60)))
		doc = frappe.get_single(SETTINGS_DOCTYPE)
		doc.set(TITLE_FIELD, "Retail Pro")
		doc.set(LOGO_FIELD, file_doc.file_url)
		doc.save()

		_make_user("desk_no_setup@example.com", ["Employee"])
		frappe.set_user("desk_no_setup@example.com")
		bootinfo = frappe._dict(
			app_data=[
				{
					"app_name": APP_NAME,
					"app_title": "VunaPOS",
					"app_logo_url": "/assets/vunapos/logo.png",
					"app_route": "/vunapos",
					"desk_route": "/desk/vunapos/pos-profile",
					"on_apps_screen": True,
					"dock": [],
				}
			],
			desktop_icons=[
				{
					"name": "VunaPOS",
					"label": "VunaPOS",
					"icon_type": "App",
					"app": APP_NAME,
					"standard": 1,
					"link": "/vunapos",
					"logo_url": "/assets/vunapos/logo.png",
				},
				{
					"name": "VunaPOS Setup",
					"label": "POS Setup",
					"icon_type": "App",
					"app": APP_NAME,
					"standard": 1,
					"link": "/desk/vunapos/pos-profile",
					"logo_url": "/assets/vunapos/workspace_logo.png",
				},
			],
		)
		with (
			patch("frappe.get_installed_apps", return_value=["frappe", "erpnext", APP_NAME]),
			patch("vunapos.branding._has_setup_permission", return_value=False),
		):
			apply_branding_to_boot(bootinfo)

		entry = bootinfo.app_data[0]
		self.assertEqual(entry["app_title"], "Retail Pro")
		self.assertTrue(entry["app_logo_url"].startswith(file_doc.file_url))
		self.assertEqual(entry["desk_route"], "")

		self.assertEqual(bootinfo.desktop_icons[0]["label"], "Retail Pro")
		self.assertEqual(bootinfo.desktop_icons[1]["label"], "POS Setup")

		denied_boot = frappe._dict(
			app_data=[
				{
					"app_name": APP_NAME,
					"app_title": "VunaPOS",
					"app_logo_url": "/assets/vunapos/logo.png",
					"app_route": "",
					"desk_route": "/desk/vunapos/pos-profile",
					"on_apps_screen": False,
					"dock": [],
				}
			]
		)
		with patch("frappe.get_installed_apps", return_value=["frappe", "erpnext", APP_NAME]):
			apply_branding_to_boot(denied_boot)
		self.assertEqual(denied_boot.app_data[0]["app_title"], "VunaPOS")
		self.assertEqual(denied_boot.app_data[0]["desk_route"], "")

	def test_b05_b06_b18_validation_rejects_bad_titles_and_logos(self):
		doc = frappe.get_single(SETTINGS_DOCTYPE)

		doc.set(TITLE_FIELD, "A" * 80)
		doc.save()
		self.assertEqual(get_app_branding()["title"], "A" * 80)

		for bad_title in ("A" * 81, "Bad\nTitle", "Bad\x00Title", "<script>alert(1)</script>"):
			bad_doc = frappe.get_single(SETTINGS_DOCTYPE)
			bad_doc.set(TITLE_FIELD, bad_title)
			with self.assertRaises(frappe.ValidationError):
				bad_doc.save()

		doc = frappe.get_single(SETTINGS_DOCTYPE)
		doc.set(TITLE_FIELD, "")
		doc.save()

		for bad_url in (
			"https://evil.example.com/logo.png",
			"//evil.example.com/logo.png",
			"data:image/png;base64,AAAA",
			"/private/files/secret.png",
			"/files/../secret.png",
		):
			bad_doc = frappe.get_single(SETTINGS_DOCTYPE)
			bad_doc.set(LOGO_FIELD, bad_url)
			with self.assertRaises(frappe.ValidationError):
				bad_doc.save()

		priv = _attach_public_file(
			"priv-logo.png", _make_image_bytes("PNG", color=(70, 80, 90)), is_private=1
		)
		bad_doc = frappe.get_single(SETTINGS_DOCTYPE)
		bad_doc.set(LOGO_FIELD, priv.file_url)
		with self.assertRaises(frappe.ValidationError):
			bad_doc.save()
		self.assertEqual(frappe.db.get_value("File", priv.name, "is_private"), 1)

		other = _attach_public_file(
			"other-doc.png",
			_make_image_bytes("PNG", color=(100, 110, 120)),
			attached_to_doctype="User",
			attached_to_name="Administrator",
			attached_to_field=None,
		)
		bad_doc = frappe.get_single(SETTINGS_DOCTYPE)
		bad_doc.set(LOGO_FIELD, other.file_url)
		with self.assertRaises(frappe.ValidationError):
			bad_doc.save()

		svg_spoof = _attach_public_file("spoof.png", b"<svg xmlns='http://www.w3.org/2000/svg'></svg>")
		bad_doc = frappe.get_single(SETTINGS_DOCTYPE)
		bad_doc.set(LOGO_FIELD, svg_spoof.file_url)
		with self.assertRaises(frappe.ValidationError):
			bad_doc.save()

		wide = _attach_public_file(
			"too-wide.png", _make_image_bytes("PNG", (2049, 10), color=(130, 140, 150))
		)
		bad_doc = frappe.get_single(SETTINGS_DOCTYPE)
		bad_doc.set(LOGO_FIELD, wide.file_url)
		with self.assertRaises(frappe.ValidationError):
			bad_doc.save()

		# > 2 MiB rejected even if valid PNG bytes
		oversize_bytes = _make_image_bytes("PNG", (64, 64), color=(140, 150, 160)) + (
			b"\x00" * (2 * 1024 * 1024 + 16)
		)
		oversize = _attach_public_file("too-big.png", oversize_bytes)
		bad_doc = frappe.get_single(SETTINGS_DOCTYPE)
		bad_doc.set(LOGO_FIELD, oversize.file_url)
		with self.assertRaises(frappe.ValidationError):
			bad_doc.save()

		# Exact 2048x2048 PNG and valid JPEG/WebP accepted
		max_dim = _attach_public_file(
			"exact-2048.png", _make_image_bytes("PNG", (2048, 2048), color=(150, 160, 170))
		)
		ok_doc = frappe.get_single(SETTINGS_DOCTYPE)
		ok_doc.set(LOGO_FIELD, max_dim.file_url)
		ok_doc.save()
		self.assertTrue(get_app_branding()["logo"].startswith(max_dim.file_url))

		jpg_doc = _attach_public_file(
			"valid-logo.jpg", _make_image_bytes("JPEG", (128, 64), color=(160, 170, 180))
		)
		ok_doc = frappe.get_single(SETTINGS_DOCTYPE)
		ok_doc.set(LOGO_FIELD, jpg_doc.file_url)
		ok_doc.save()
		self.assertTrue(get_app_branding()["logo"].startswith(jpg_doc.file_url))

	def test_b07_b10_deleted_or_replaced_disk_file_and_cache_version(self):
		_default_title, default_logo = get_default_branding()
		file_doc = _attach_public_file("temp-logo.jpg", _make_image_bytes("JPEG", color=(180, 190, 200)))
		doc = frappe.get_single(SETTINGS_DOCTYPE)
		doc.set(TITLE_FIELD, "Custom Title")
		doc.set(LOGO_FIELD, file_doc.file_url)
		doc.save()

		warm = get_app_branding()
		self.assertTrue(warm["logo"].startswith(f"{file_doc.file_url}?v="))

		# Same-name replacement on disk updates cache-busting version hash automatically
		disk_path = frappe.get_site_path("public", "files", os.path.basename(file_doc.file_url))
		with open(disk_path, "wb") as handle:
			handle.write(_make_image_bytes("JPEG", color=(200, 10, 10)))
		frappe.cache.delete_value(CACHE_KEY)
		replaced = get_app_branding()
		self.assertTrue(replaced["logo"].startswith(f"{file_doc.file_url}?v="))

		os.remove(disk_path)
		fallback = get_app_branding()
		self.assertEqual(fallback["title"], "Custom Title")
		self.assertEqual(fallback["logo"], default_logo)

	def test_b12_idempotent_custom_fields_and_no_custom_docperm(self):
		ensure_vunapos_custom_fields()
		ensure_vunapos_custom_fields()
		fields = frappe.get_all(
			"Custom Field",
			filters={"dt": SETTINGS_DOCTYPE, "fieldname": ["in", [TITLE_FIELD, LOGO_FIELD]]},
			pluck="name",
		)
		self.assertEqual(len(fields), 2)
		custom_perms = frappe.get_all("Custom DocPerm", filters={"parent": SETTINGS_DOCTYPE}, pluck="name")
		self.assertEqual(custom_perms, [])

"""Protect prepared snapshots on direct download, including native owner shortcuts."""

from vunapos.utils.permissions import prepared_file_permission


class RestaurantReportFileMixin:
	def is_downloadable(self):
		if prepared_file_permission(self) is False:
			return False
		return super().is_downloadable()

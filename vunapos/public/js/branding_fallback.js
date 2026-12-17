(() => {
	const DEFAULT_LOGO = "/assets/vunapos/logo.png";

	function getActiveCustomLogo() {
		const app = (frappe.boot?.app_data || []).find((row) => row.app_name === "vunapos");
		const logo = app?.app_logo_url;
		if (!logo || logo === DEFAULT_LOGO) return null;
		return logo;
	}

	document.addEventListener(
		"error",
		(event) => {
			const img = event.target;
			if (!img || img.tagName !== "IMG") return;
			if (img.dataset.vunaposFallbackApplied === "1") return;

			const customLogo = getActiveCustomLogo();
			if (!customLogo) return;

			const srcAttr = img.getAttribute("src") || "";
			if (srcAttr === customLogo || img.src.endsWith(customLogo)) {
				img.dataset.vunaposFallbackApplied = "1";
				img.src = DEFAULT_LOGO;
			}
		},
		true
	);
})();

import { useCallback, useEffect, useState } from "react";

import { navigateToPosPage, setNavigationGuard, type POSPage } from "../../../lib/stores/navigationStore";

// Holds in-app navigation (sidebar, bottom nav, back button) while there are
// unsaved changes, and asks the browser to warn before closing or reloading.
export function useUnsavedChangesGuard(dirty: boolean, allowStockDetour = false) {
	const [pendingPage, setPendingPage] = useState<POSPage | null>(null);

	useEffect(() => {
		if (!dirty) return;
		setNavigationGuard((page) => {
			// Stock has its own draft. Opening it does not abandon the dining order.
			if (allowStockDetour && page === "End Transit") return true;
			setPendingPage(page);
			return false;
		});
		const warnBeforeUnload = (event: BeforeUnloadEvent) => {
			event.preventDefault();
		};
		window.addEventListener("beforeunload", warnBeforeUnload);
		return () => {
			setNavigationGuard(null);
			window.removeEventListener("beforeunload", warnBeforeUnload);
		};
	}, [dirty, allowStockDetour]);

	// Leave without saving: drop the guard first so the navigation goes through.
	const discardAndLeave = useCallback((page: POSPage) => {
		setNavigationGuard(null);
		setPendingPage(null);
		navigateToPosPage(page);
	}, []);

	const stay = useCallback(() => setPendingPage(null), []);

	return { pendingPage, requestLeave: setPendingPage, discardAndLeave, stay };
}

import { useCallback, useEffect, useRef } from "react";
import { useFrappeEventListener } from "frappe-react-sdk";

export const CONFIGURATION_EVENT = "vunapos_configuration_changed";

export type ConfigurationChangeEvent = {
	doctype?: string;
	action?: string;
	refresh?: "full";
};

const restaurantOnly = new Set([
	"Restaurant", "Restaurant Availability", "Restaurant Menu", "Menu Section",
	"Restaurant Modifier Group", "Kitchen Station",
]);

/** Realtime notifications are sent to a user, who can operate tills in both modes. */
export function retailConfigurationRefresh(events: ConfigurationChangeEvent[]) {
	const relevant = events.filter(event => !restaurantOnly.has(event.doctype ?? ""));
	if (!relevant.length && events.length) return "none";
	if (relevant.length && relevant.every(event => event.doctype === "Mode of Payment")) return "payments";
	return "full";
}

export function useConfigurationRealtime(
	onRefresh: (events: ConfigurationChangeEvent[]) => Promise<void>,
) {
	const refreshRef = useRef(onRefresh);
	const timerRef = useRef<number | null>(null);
	const pendingRef = useRef(new Map<string, ConfigurationChangeEvent>());
	const runningRef = useRef(false);

	useEffect(() => {
		refreshRef.current = onRefresh;
	}, [onRefresh]);

	const handleEvent = useCallback((event: ConfigurationChangeEvent) => {
		pendingRef.current.set(event?.doctype || "", event || {});
		if (timerRef.current !== null) window.clearTimeout(timerRef.current);
		timerRef.current = window.setTimeout(() => {
			timerRef.current = null;
			if (runningRef.current) return;
			void (async () => {
				runningRef.current = true;
				try {
					while (pendingRef.current.size && timerRef.current === null) {
						const events = Array.from(pendingRef.current.values());
						pendingRef.current.clear();
						await refreshRef.current(events);
					}
				} finally {
					runningRef.current = false;
				}
			})();
		}, 350);
	}, []);

	useFrappeEventListener<ConfigurationChangeEvent>(CONFIGURATION_EVENT, handleEvent);

	useEffect(() => () => {
		pendingRef.current.clear();
		if (timerRef.current !== null) window.clearTimeout(timerRef.current);
		timerRef.current = null;
	}, []);
}

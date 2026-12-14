import { useEffect, useState } from "react";
import { useFrappePostCall } from "frappe-react-sdk";

import type { ItemDTO } from "../types";
import { catalogueMatch, searchCatalogue } from "../../../lib/catalogueSearch";
import { itemRepository } from "../../../lib/repositories/itemRepository";
import { profileRepository } from "../../../lib/repositories/profileRepository";
import { useRuntimeCacheStore } from "../../../lib/stores/runtimeCacheStore";
import { searchItems } from "../../../services/vunaApi";

// Search the current server-hydrated in-memory catalogue without a request per keypress.
// Reloading the application starts empty and requires a fresh server bootstrap.
export function useItemSearch(query: string, priceList?: string, includeUnavailable = false) {
	const searchCall = useFrappePostCall("vunapos.api.item.search_items");
	const [debouncedQuery, setDebouncedQuery] = useState(query);
	const [result, setResult] = useState<{ query: string; items: ItemDTO[] }>();
	const revision = useRuntimeCacheStore((state) => state.revision);
	const catalogueReady = useRuntimeCacheStore((state) => state.catalogueReady);

	useEffect(() => {
		const timeout = window.setTimeout(() => {
			setDebouncedQuery(query);
		}, 300);

		return () => window.clearTimeout(timeout);
	}, [query]);

	useEffect(() => {
		let cancelled = false;
		void profileRepository.getActive().then(async (profile) => {
			const localRows = await itemRepository.search(debouncedQuery, 60, {
				watchUnavailable: true,
				hideUnavailable: Boolean(profile?.hide_unavailable_items) && !includeUnavailable,
			});
			// Normal item/name searches stay entirely in the hydrated catalogue. Use
			// the server only when the local catalogue cannot resolve the query,
			// which is the common case for serial and batch identifiers.
			if (!debouncedQuery.trim() || !profile?.name) return localRows;
			// A capped bootstrap may omit an exact barcode or a second partial
			// match. Resolve the complete query before enabling single-match add.
			if (localRows.some((row) => catalogueMatch(row, debouncedQuery) !== "suggestion") && await itemRepository.count() < 500) return localRows;
			try {
				const serverRows = await searchItems(searchCall.call, {
					query: debouncedQuery,
					pos_profile: profile.name,
					price_list: priceList,
					limit: 60,
				});
				const visibleServerRows = profile.hide_unavailable_items && !includeUnavailable
					? serverRows.filter((row) => {
						const isUnavailable = Boolean(row.is_stock_item ?? true)
							&& !row.allow_negative_stock
							&& Number(row.actual_qty || 0) <= 0;
						return !isUnavailable;
					})
					: serverRows;
				const merged = new Map(
					[...visibleServerRows, ...localRows].map((row) => [row.item_code, row]),
				);
				return searchCatalogue(Array.from(merged.values()), debouncedQuery, true).slice(0, 60);
			} catch {
				return localRows;
			}
		}).then((rows) => {
			if (!cancelled) setResult({ query: debouncedQuery, items: rows as ItemDTO[] });
		});
		return () => { cancelled = true; };
	}, [debouncedQuery, includeUnavailable, priceList, revision, searchCall.call]);

	return {
		error: null as string | null,
		isLoading: query !== result?.query || (!catalogueReady && !result?.items.length),
		items: result?.items ?? [],
		reload: () => { },
	};
}

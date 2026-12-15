import { create } from "zustand";

type RuntimeCacheStore = {
	revision: number;
	paymentRevision: number;
	touchPayments: () => void;
	catalogueReady: boolean;
	touch: () => void;
	markCatalogueReady: () => void;
};

export const useRuntimeCacheStore = create<RuntimeCacheStore>((set) => ({
	revision: 0,
	paymentRevision: 0,
	touchPayments: () => set(state => ({ paymentRevision: state.paymentRevision + 1 })),
	catalogueReady: false,
	touch: () => set((state) => ({ revision: state.revision + 1 })),
	markCatalogueReady: () => set((state) => ({ revision: state.revision + 1, catalogueReady: true })),
}));

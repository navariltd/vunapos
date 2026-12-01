import { defineConfig, mergeConfig } from "vite";
import { cashierConfig } from "./vite.cashier";
import commonSiteConfig from "../../../sites/common_site_config.json" with { type: "json" };

import proxyOptions from "./proxyOptions";

const defaultSite = (commonSiteConfig as { default_site?: string }).default_site || "";

// https://vite.dev/config/
export default defineConfig(({ command }) => mergeConfig(cashierConfig(command === "serve" ? defaultSite : ""), {
	server: {
		port: 8080,
		host: "0.0.0.0",
		proxy: proxyOptions,
	},
	build: {
		outDir: "../vunapos/public/vunapos",
	},
}));

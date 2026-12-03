import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import type { UserConfig } from "vite";

// Both release targets compile the web index.html and its complete import graph.
export function cashierConfig(devSite = ""): UserConfig {
  return {
    plugins: [react(), tailwindcss()],
    define: { __FRAPPE_DEV_SITE__: JSON.stringify(devSite) },
    build: { target: "es2015", emptyOutDir: true },
  };
}

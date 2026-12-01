import { defineConfig, mergeConfig, type Plugin } from "vite";
import { cashierConfig } from "./vite.cashier";

// The site supplies its own authenticated HTML and release hashes. Keep the
// hashed assets (chunks can reference each other) and add WebView2's aliases.
function desktopEntryAliases(): Plugin {
  return {
    name: "desktop-cashier-entry",
    enforce: "post",
    generateBundle(_, bundle) {
      const html = bundle["index.html"];
      if (html?.type !== "asset") this.error("Missing web cashier HTML entry");
      const source = String(html.source);
      for (const extension of ["js", "css"]) {
        const pattern = new RegExp('(?:src|href)="/assets/vunapos/vunapos/(assets/index-[\\w-]+\\.' + extension + ')"', "g");
        const matches = [...source.matchAll(pattern)];
        if (matches.length !== 1) this.error("Expected one web cashier " + extension + " entry");
        const asset = bundle[matches[0][1]];
        if (!asset) this.error("Missing web cashier asset " + matches[0][1]);
        this.emitFile({
          type: "asset", fileName: "assets/selling." + extension,
          source: asset.type === "chunk" ? asset.code : asset.source,
        });
      }
    },
  };
}

export default defineConfig(mergeConfig(cashierConfig(), {
  base: "/assets/vunapos/vunapos/",
  publicDir: false,
  plugins: [desktopEntryAliases()],
  build: { outDir: "dist/desktop/selling" },
}));

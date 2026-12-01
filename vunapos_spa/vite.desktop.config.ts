import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  root: "desktop",
  base: "./",
  publicDir: false,
  plugins: [react(), tailwindcss()],
  build: { outDir: "../dist/desktop", emptyOutDir: true },
});

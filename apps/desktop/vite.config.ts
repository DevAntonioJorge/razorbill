import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite-plus";

import { buildDesktopCsp } from "./src/electron-helpers.ts";

const injectProductionCspPlugin = (): Plugin => ({
  name: "razorbill-desktop-csp",
  transformIndexHtml(html, ctx) {
    if (ctx.server) {
      return html;
    }
    const csp = buildDesktopCsp(null, { forMeta: true });
    return [
      {
        tag: "meta",
        attrs: {
          "http-equiv": "Content-Security-Policy",
          content: csp,
        },
        injectTo: "head-prepend",
      },
    ];
  },
});

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss(), injectProductionCspPlugin()],
  server: {
    host: "127.0.0.1",
    port: 5174,
    strictPort: true,
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});

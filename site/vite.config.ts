import { defineConfig } from "vite";

// Project Pages URL: https://living-water-international.github.io/lwi-definition-ledger/
export default defineConfig({
  base: "/lwi-definition-ledger/",
  build: {
    rollupOptions: {
      // multi-page: both the ledger and the model explorer build
      input: {
        index: "index.html",
        explorer: "explorer.html",
      },
    },
  },
});

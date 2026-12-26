import { defineConfig } from "vite";

export default defineConfig({
  define: {
    // Shown small on the menus so you can tell which build you are playing.
    __BUILD_STAMP__: JSON.stringify(process.env.VITE_BUILD_STAMP || ""),
  },
  build: {
    chunkSizeWarningLimit: 2500,
  },
});

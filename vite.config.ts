import { defineConfig } from "vite";

// IndexedDB belongs to the exact origin, including the port.
const localAddress = { host: "localhost", port: 5173, strictPort: true };

export default defineConfig(({ isSsrBuild }) => ({
  base: "./",
  server: localAddress,
  preview: localAddress,
  build: {
    target: "es2022",
    rollupOptions: isSsrBuild
      ? {}
      : { input: ["index.html", "setup.html", "demo.html", "schedule-demo.html"] },
  },
}));

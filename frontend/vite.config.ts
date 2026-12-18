import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          react_vendor: ["react", "react-dom"],
          charts_motion: ["recharts", "framer-motion", "lucide-react"],
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8000",
        changeOrigin: true,
      },
    },
    // Dev-server convenience only: lets the workspace browser check reach the dev
    // server through a *.vercel.run host. Never affects `dist/` or production
    // headers — those are defined in vercel.json / netlify.toml.
    host: true,
    allowedHosts: [".vercel.run", ".p1.mlaiworld.com"],
  },
  preview: {
    port: 4173,
    // Same scoped allowance for `vite preview` QA. Production CSP lives in
    // vercel.json / netlify.toml and is unaffected by this option.
    host: true,
    allowedHosts: [".vercel.run", ".p1.mlaiworld.com"],
  },
});

import tailwindcss from "@tailwindcss/vite";
import basicSsl from "@vitejs/plugin-basic-ssl";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const api = process.env.API_PROXY_TARGET ?? "http://127.0.0.1:3000";
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  // The API only enables login for an https: APP_PUBLIC_URL, and in
  // development that address is this server's.
  plugins: [react(), tailwindcss(), basicSsl()],
  server: {
    port: 5173,
    // Another port would not be the origin the API accepts.
    strictPort: true,
    // By default Vite serves any file of the repository, to any page on
    // localhost; the web only needs itself, the installed packages and the
    // sources of the package it shares with the repository.
    fs: {
      allow: [
        here("."),
        here("../../node_modules"),
        here("../../packages/shared/src"),
      ],
    },
    // The web and the API share one origin. The browser's Origin header goes
    // through as it is; the API compares it with APP_PUBLIC_URL.
    proxy: {
      "/api": { target: api },
      // The invitation page, with its script and style.
      "/invitacion": { target: api },
    },
  },
});

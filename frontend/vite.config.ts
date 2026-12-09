import babel from "@rolldown/plugin-babel";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// React Compiler runs through Babel (babel-plugin-react-compiler) via
// @rolldown/plugin-babel, using the preset exported by @vitejs/plugin-react.
export default defineConfig({
  plugins: [react(), babel({ presets: [reactCompilerPreset()] })],
  server: {
    port: 5173,
    proxy: {
      "/api": { target: "http://127.0.0.1:3001", changeOrigin: true },
      // changeOrigin must stay off for /ws: the backend only accepts same-origin sockets (Origin vs Host).
      "/ws": { target: "ws://127.0.0.1:3001", ws: true, changeOrigin: false },
    },
  },
});

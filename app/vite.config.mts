import path from "node:path"
import tailwindcss from "@tailwindcss/vite"
import { defineConfig } from "vite"

export default defineConfig({
  root: path.resolve(import.meta.dirname, "ui"),
  // percorsi relativi: in produzione Electron carica index.html da file://
  base: "./",
  plugins: [tailwindcss()],
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "ui/src") },
  },
  build: { outDir: "dist", emptyOutDir: true },
})

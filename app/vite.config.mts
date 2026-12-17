import path from "node:path"
import tailwindcss from "@tailwindcss/vite"
import { defineConfig } from "vite"

export default defineConfig({
  root: path.resolve(import.meta.dirname, "ui"),
  // percorsi relativi: funzionano sia con il dev server sia con ui/dist servito da Tauri
  base: "./",
  plugins: [tailwindcss()],
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "ui/src") },
  },
  build: { outDir: "dist", emptyOutDir: true },
})

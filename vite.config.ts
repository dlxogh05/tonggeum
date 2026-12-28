import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  // 하위 경로에 올릴 때만 바꾼다. 예: BASE_PATH=/tonggeum/ npm run build
  base: process.env.BASE_PATH ?? "/",
  plugins: [react()],
  server: { port: 5190, strictPort: true },
  worker: { format: "es" }
});

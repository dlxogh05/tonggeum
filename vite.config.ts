import { existsSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/** 배포한 곳에서는 베르셀이 돌리는 api/ 함수를 개발 서버에서도 돌린다. 인증키는 .env.local에서 읽는다. */
const serverFunctions: Plugin = {
  name: "server-functions",
  configureServer(server) {
    if (existsSync(".env.local")) process.loadEnvFile(".env.local");
    server.middlewares.use("/api/live", async (request, response) => {
      const { default: live } = await server.ssrLoadModule("/api/live.ts");
      const answer: Response = await live.fetch(new Request(new URL(request.originalUrl!, "http://localhost")));
      response.writeHead(answer.status, Object.fromEntries(answer.headers)).end(await answer.text());
    });
  }
};

export default defineConfig({
  // 하위 경로에 올릴 때만 바꾼다. 예: BASE_PATH=/tonggeum/ npm run build
  base: process.env.BASE_PATH ?? "/",
  plugins: [react(), serverFunctions],
  server: { port: 5190, strictPort: true },
  worker: { format: "es" }
});

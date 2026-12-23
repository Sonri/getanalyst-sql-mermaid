import { defineConfig, loadEnv } from "vite";
import { handleGenerate } from "./server/generate.js";

function localApi() {
  const middleware = async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks).toString("utf8");
      const response = await handleGenerate(new Request("http://localhost/api/generate", {
        method: req.method,
        headers: { "Content-Type": "application/json" },
        body: req.method === "POST" ? body : undefined
      }));
      res.statusCode = response.status;
      response.headers.forEach((value, key) => res.setHeader(key, value));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ error: "Локальный API временно недоступен." }));
    }
  };
  const register = (server) => {
    server.middlewares.use("/api/generate", middleware);
  };
  return {
    name: "local-generate-api",
    configureServer: register,
    // Позволяет проверять именно готовый dist; на Netlify запрос обслуживает Function.
    configurePreviewServer: register
  };
}

export default defineConfig(({ mode }) => {
  // loadEnv читает локальный .env; значения остаются только в Node-процессе Vite.
  const env = loadEnv(mode, process.cwd(), "");
  for (const [key, value] of Object.entries(env)) {
    if (process.env[key] === undefined) process.env[key] = value;
  }
  return {
    plugins: [localApi()],
    server: { host: "0.0.0.0" },
    preview: { host: "0.0.0.0" },
    build: { target: "es2022" }
  };
});

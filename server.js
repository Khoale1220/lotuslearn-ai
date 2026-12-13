import express from "express";
import dotenv from "dotenv";
import path from "path";
import { existsSync } from "node:fs";
import { fileURLToPath } from "url";
import apiRoutes from "./server/routes/api.js";
import { structuredRequestLogger } from "./server/middleware/logger.js";
import { getAppConfig } from "./server/config/index.js";
dotenv.config();
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
async function startServer() {
  const config = getAppConfig();
  const app = express();
  const PORT = config.port;
  app.set("trust proxy", 1);
  app.use(structuredRequestLogger);
  app.use(express.json({ limit: "25mb" }));
  app.use(express.urlencoded({ extended: true, limit: "25mb" }));
  app.use("/api", apiRoutes);
  app.get("/healthz", (_req, res) => {
    res.json({ status: "ok" });
  });
  app.get("/health", (_req, res) => {
    const currentConfig = getAppConfig();
    res.json({
      status: "ok",
      service: "LotusLearn AI",
      environment: currentConfig.nodeEnv,
      privacyProvider: currentConfig.privacyProvider
    });
  });
  const isProduction = config.nodeEnv === "production";
  const useQaStatic =
    config.nodeEnv === "test" &&
    process.env.LOTUSLEARN_QA_SERVE_DIST === "1";

  if (useQaStatic) {
    const clientPath = path.resolve(
      process.cwd(), "dist", "qa-client"
    );

    const indexPath = path.join(clientPath, "index.html");

    if (!existsSync(indexPath)) {
      throw new Error("QA_CLIENT_ARTIFACTS_REQUIRED");
    }

    app.use(express.static(clientPath, {
      dotfiles: "deny",
      redirect: false
    }));

    app.get("*", (req, res) => {
      let requestPath;

      try {
        requestPath = decodeURIComponent(req.path);
      } catch {
        return res.sendStatus(400);
      }

      const reserved =
        /^\/(?:api|assets|qa-client)(?:\/|$)/.test(requestPath) ||
        requestPath.split("/").some(segment =>
          segment.includes(".") || segment.startsWith("@")
        ) ||
        requestPath.includes("\\");

      if (reserved || !req.accepts("html")) {
        return res.sendStatus(404);
      }

      return res.sendFile(indexPath);
    });
  } else if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.resolve(distPath, "index.html"));
    });
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(
      `[LotusLearn AI] Server running on http://0.0.0.0:${PORT} (env=${config.nodeEnv}, privacyProvider=${config.privacyProvider})`
    );
  });
}
startServer().catch((err) => {
  console.error("[LotusLearn AI] Fatal server startup error:", err);
  process.exit(1);
});

import express, { Request, Response } from "express";
import path from "path";
import { config } from "../shared/config";
import { logger } from "../shared/logger";
import { createApiRouter } from "./api";

export function startWebServer(): void {
  const app = express();

  app.use(express.json());
  app.use(express.static(path.join(__dirname, "public")));

  app.use("/api", createApiRouter());

  // SPA fallback
  app.get("*", (_req: Request, res: Response) => {
    res.sendFile(path.join(__dirname, "public", "index.html"));
  });

  app.listen(config.webPort, () => {
    logger.info("Web", `Web interface running at http://localhost:${config.webPort}`);
  });
}

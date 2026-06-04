import express, { Request, Response, NextFunction } from "express";
import path from "path";
import zlib from "zlib";
import { config } from "../shared/config";
import { logger } from "../shared/logger";
import { createApiRouter } from "./api";

// ==================== Simple rate limiter (no external dep) ====================
const rateLimitStore = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT_WINDOW = 60 * 1000; // 1 minute
const RATE_LIMIT_MAX = 120; // requests per window

function rateLimit(req: Request, res: Response, next: NextFunction): void {
  const key = req.ip || "unknown";
  const now = Date.now();
  let entry = rateLimitStore.get(key);

  if (!entry || now > entry.resetAt) {
    entry = { count: 0, resetAt: now + RATE_LIMIT_WINDOW };
    rateLimitStore.set(key, entry);
  }

  entry.count++;
  res.setHeader("X-RateLimit-Limit", RATE_LIMIT_MAX);
  res.setHeader("X-RateLimit-Remaining", Math.max(0, RATE_LIMIT_MAX - entry.count));

  if (entry.count > RATE_LIMIT_MAX) {
    res.status(429).json({ error: "Too many requests. Try again later." });
    return;
  }
  next();
}

// Clean up rate limit store periodically
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of rateLimitStore) {
    if (now > entry.resetAt) rateLimitStore.delete(key);
  }
}, 5 * 60 * 1000).unref();

// ==================== Auth middleware ====================
function apiAuth(req: Request, res: Response, next: NextFunction): void {
  // Skip auth for health endpoint
  if (req.path === "/health") { next(); return; }

  const token = req.headers.authorization?.replace("Bearer ", "") ||
                req.query.token as string;

  if (token === config.apiToken) {
    next();
    return;
  }

  // Allow local connections without token (backward-compatible)
  const ip = req.ip || req.socket.remoteAddress || "";
  if (ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1") {
    next();
    return;
  }

  res.status(401).json({ error: "Unauthorized. Provide Bearer token or access from localhost." });
}

// ==================== Compression middleware ====================
function compress(req: Request, res: Response, next: NextFunction): void {
  const acceptEncoding = req.headers["accept-encoding"] || "";
  if (typeof acceptEncoding !== "string" || !acceptEncoding.includes("gzip")) {
    next();
    return;
  }

  const originalJson = res.json.bind(res);
  res.json = function (body: any) {
    const data = JSON.stringify(body);
    // Only compress responses > 1KB
    if (data.length < 1024) {
      return originalJson(body);
    }
    const compressed = zlib.gzipSync(data);
    res.setHeader("Content-Encoding", "gzip");
    res.setHeader("Content-Type", "application/json");
    res.end(compressed);
    return res;
  };
  next();
}

// ==================== Request logging middleware ====================
function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const start = Date.now();
  res.on("finish", () => {
    const ms = Date.now() - start;
    const status = res.statusCode;
    if (status >= 400) {
      logger.warn("HTTP", `${req.method} ${req.path} ${status} ${ms}ms`);
    } else {
      logger.debug("HTTP", `${req.method} ${req.path} ${status} ${ms}ms`);
    }
  });
  next();
}

let server: ReturnType<typeof express.prototype.listen> | null = null;

export function startWebServer(): void {
  const app = express();

  // CORS
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    if (_req.method === "OPTIONS") { res.sendStatus(204); return; }
    next();
  });

  // Security headers
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    next();
  });

  app.use(express.json({ limit: "1mb" }));
  app.use(requestLogger);
  app.use(express.static(path.join(__dirname, "public")));

  // API with auth, rate limit, compression
  app.use("/api", rateLimit, apiAuth, compress, createApiRouter());

  // SPA fallback
  app.get("*", (_req: Request, res: Response) => {
    res.sendFile(path.join(__dirname, "public", "index.html"));
  });

  // Global error handler
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    logger.error("HTTP", `Unhandled error: ${err.message}`);
    res.status(500).json({ error: "Internal server error" });
  });

  server = app.listen(config.webPort, () => {
    logger.info("Web", `Web interface running at http://localhost:${config.webPort}`);
    logger.info("Web", `API token: ${config.apiToken} (use for non-local access)`);
  });
}

export function stopWebServer(): Promise<void> {
  return new Promise((resolve) => {
    if (server) {
      server.close(() => {
        logger.info("Web", "Web server stopped");
        resolve();
      });
    } else {
      resolve();
    }
  });
}

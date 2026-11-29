// Builds the Express app with all global middleware (in this order): shutdown guard, proxy setting,
// security headers, gzip compression, CORS and body parsers. Routes are added afterwards in server.ts.
import express, { Express } from "express";
import cors from "cors";
import compression from "compression";
import { originResolver } from "./config/allowedOrigins";
import { rejectRequestsWhileShuttingDown } from "./middleware/gracefulShutdown";
import { securityHeaders } from "./middleware/securityHeaders";

// TRUST_PROXY=true | false | <number of proxies> | <subnet/ip list>. Needed behind a load balancer so that
// req.ip (used by the rate limiters) is the real client address.
function configureTrustProxy(app: Express): void {
  if (process.env.TRUST_PROXY === undefined) return;
  const setting = String(process.env.TRUST_PROXY).trim().toLowerCase();
  if (setting === "true") {
    app.set("trust proxy", true);
  } else if (setting === "false") {
    app.set("trust proxy", false);
  } else if (!isNaN(Number(process.env.TRUST_PROXY))) {
    app.set("trust proxy", Number(process.env.TRUST_PROXY));
  } else if (process.env.TRUST_PROXY.trim()) {
    app.set("trust proxy", process.env.TRUST_PROXY.trim());
  }
}

export function createExpressApp(): Express {
  const app = express();

  app.use(rejectRequestsWhileShuttingDown);
  configureTrustProxy(app);
  app.use(securityHeaders);
  app.use(compression());
  app.use(
    cors({
      origin: originResolver("Access-Control-Allow-Origin"),
      methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
    })
  );
  app.use(express.json({ limit: "100mb" }));
  app.use(express.urlencoded({ limit: "100mb", extended: true }));

  return app;
}

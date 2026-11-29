// Clean shutdown on SIGTERM / SIGINT: stop taking new requests (they get a 503), close the HTTP server,
// disconnect sockets, drain the database pool, then exit. A 10 second timer forces the exit if something hangs.
import type { NextFunction, Request, Response } from "express";
import type { Server as HttpServer } from "http";
import type { Server as SocketIoServer } from "socket.io";
import type { DatabasePool } from "../types/databasePool";

let isShuttingDown = false;

/** Express middleware: while the server is shutting down, answer 503 and close the connection. */
export function rejectRequestsWhileShuttingDown(_req: Request, res: Response, next: NextFunction): void {
  if (isShuttingDown) {
    res.setHeader("Connection", "close");
    res.status(503).json({ error: "Server is shutting down, please try again shortly." });
    return;
  }
  next();
}

export function registerGracefulShutdown(server: HttpServer, io: SocketIoServer, pool: DatabasePool): void {
  let shutdownInProgress = false;

  async function gracefulShutdown(signal: string): Promise<void> {
    if (shutdownInProgress) return;
    shutdownInProgress = true;
    isShuttingDown = true;
    console.log(`\n🛑 [Shutdown] Received ${signal}. Starting graceful shutdown...`);

    // Hard exit fallback timer (10 seconds) to prevent hanging during process manager stops
    const forceExitTimer = setTimeout(() => {
      console.error("🚨 [Shutdown] Forced shutdown due to 10s timeout.");
      process.exit(1);
    }, 10000);
    forceExitTimer.unref();

    try {
      // 1. Stop accepting new HTTP connections and close server
      await new Promise<void>((resolve) => {
        server.close((err) => {
          if (err) console.warn("Notice closing HTTP server:", err.message);
          else console.log("✅ [Shutdown] HTTP server closed.");
          resolve();
        });
      });

      // 2. Disconnect Socket.IO active clients cleanly
      if (io) {
        await new Promise<void>((resolve) => {
          io.close(() => {
            console.log("✅ [Shutdown] Socket.IO server closed.");
            resolve();
          });
        });
      }

      // 3. Close database connection pool cleanly
      if (pool && typeof pool.end === "function") {
        await pool.end();
        console.log("✅ [Shutdown] Database connection pool drained.");
      }

      console.log("🏁 [Shutdown] Graceful shutdown completed cleanly.");
      process.exit(0);
    } catch (err) {
      console.error("🚨 [Shutdown] Error during shutdown:", err);
      process.exit(1);
    }
  }

  process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
  process.on("SIGINT", () => gracefulShutdown("SIGINT"));
}

// Last-resort Express error handler: turns any error that reaches it into a clean JSON answer
// (and never leaks internal error messages for 500s). Must be registered after all routes.
import multer from "multer";
import type { NextFunction, Request, Response } from "express";

interface HttpError extends Error {
  status?: number;
  statusCode?: number;
  code?: string;
  body?: unknown;
}

const isHttpStatus = (value: unknown): value is number => typeof value === "number" && value >= 400 && value < 600;

export function globalErrorHandler(err: HttpError, req: Request, res: Response, _next: NextFunction): void {
  // The origin / method / URL tell which page or tool is calling (for CORS errors the origin is the blocked one).
  console.error("🚨 [GlobalErrorHandler] Error caught:", err.message || err, `| origin: ${req.headers.origin || "none"} | ${req.method} ${req.originalUrl}`);

  // Handle JSON parse errors from express.json()
  if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
    res.status(400).json({ error: "Invalid JSON payload format" });
    return;
  }

  // Handle Multer file size / upload errors
  if (err.code === "LIMIT_FILE_SIZE") {
    res.status(400).json({ error: "File size exceeds the 100MB limit. Please upload a file smaller than 100MB." });
    return;
  }
  if (err instanceof multer.MulterError) {
    res.status(400).json({ error: `Upload error: ${err.message}` });
    return;
  }

  const statusCode = isHttpStatus(err.status) ? err.status : isHttpStatus(err.statusCode) ? err.statusCode : 500;
  const safeMessage = statusCode === 500
    ? "Internal server error"
    : (err.message || "An error occurred processing your request");

  res.status(statusCode).json({ error: safeMessage });
}

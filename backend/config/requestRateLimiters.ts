// In-memory sliding window rate limiter (no external dependencies), plus the ready-made limiters
// used by the routes: login, password check, token refresh, invites, AI, uploads and exports.
import type { NextFunction, Request, RequestHandler, Response } from "express";

interface RateLimiterOptions {
  /** Length of the counting window in milliseconds. */
  windowMs: number;
  /** How many requests one key may make inside the window. */
  max: number;
  /** Error text sent back with the 429 response. */
  message?: string;
  /** Decides who is counted; the client IP is used when this is not given. */
  keyGenerator?: (req: Request) => string;
}

/** Hits of one key: how many, and when its window ends. */
interface HitRecord {
  count: number;
  resetTime: number;
}

export function createRateLimiter({ windowMs, max, message, keyGenerator }: RateLimiterOptions): RequestHandler {
  const hits = new Map<string, HitRecord>();

  // Periodic cleanup every 2 minutes
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, record] of hits.entries()) {
      if (now - record.resetTime > windowMs) {
        hits.delete(key);
      }
    }
  }, 2 * 60 * 1000);
  cleanupTimer.unref(); // Do not block event loop shutdown

  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || (req.headers["x-forwarded-for"] as string | undefined) || req.socket?.remoteAddress || "unknown";
    const key = keyGenerator ? keyGenerator(req) : ip;
    const now = Date.now();

    // Start a new window if this key is new or its window has ended, otherwise count this hit.
    let record = hits.get(key);
    if (!record || now > record.resetTime) {
      record = { count: 1, resetTime: now + windowMs };
      hits.set(key, record);
    } else {
      record.count += 1;
    }

    const remaining = Math.max(0, max - record.count);
    const resetSeconds = Math.ceil((record.resetTime - now) / 1000);

    res.setHeader("X-RateLimit-Limit", max);
    res.setHeader("X-RateLimit-Remaining", remaining);
    res.setHeader("X-RateLimit-Reset", resetSeconds);

    if (record.count > max) {
      res.setHeader("Retry-After", resetSeconds);
      return res.status(429).json({
        error: message || "Too many requests, please try again later.",
        retryAfter: resetSeconds,
      });
    }

    next();
  };
}

// 1. Auth Limiter (Login, Register, Org Register)
export const authLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 20, // 20 requests per 15 minutes
  message: "Too many authentication attempts from this IP, please try again after 15 minutes.",
});

// 2. Strict Password Verify Limiter
export const passwordVerifyLimiter = createRateLimiter({
  windowMs: 5 * 60 * 1000, // 5 minutes
  max: 5, // 5 attempts per 5 minutes
  keyGenerator: (req) => `pw_verify_${req.user?.userId || req.ip}`,
  message: "Too many password verification attempts. Please wait 5 minutes.",
});

// 3. Token Refresh Limiter
export const refreshLimiter = createRateLimiter({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 60, // 60 refresh calls per minute per IP
  message: "Too many token refresh requests. Please slow down.",
});

// 4. Invite Members Limiter
export const inviteLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000, // 10 minutes
  max: 30, // 30 invites per 10 minutes
  keyGenerator: (req) => `invite_${req.user?.organization_id || req.user?.orgId || req.ip}`,
  message: "Too many invitation requests. Please try again later.",
});

// 5. AI Summary Generation Limiter
export const aiLimiter = createRateLimiter({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 10, // 10 AI generations per minute
  keyGenerator: (req) => `ai_${req.user?.userId || req.ip}`,
  message: "AI summary request limit exceeded. Please wait a minute.",
});

// 6. File Upload Limiter
export const uploadLimiter = createRateLimiter({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 30, // 30 uploads per minute
  keyGenerator: (req) => `upload_${req.user?.userId || req.ip}`,
  message: "File upload rate limit exceeded. Please try again in a minute.",
});

// 7. CSV Export Limiter
export const exportLimiter = createRateLimiter({
  windowMs: 5 * 60 * 1000, // 5 minutes
  max: 10, // 10 exports per 5 minutes
  keyGenerator: (req) => `export_${req.user?.userId || req.user?.organization_id || req.ip}`,
  message: "CSV export rate limit exceeded. Please wait 5 minutes before exporting again.",
});

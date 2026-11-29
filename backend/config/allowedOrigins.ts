// Which browser origins may call the API and connect sockets (used by both Express CORS and Socket.IO CORS).
//
// Allowed: ALLOWED_ORIGINS (comma separated), plus CLIENT_URL / FRONTEND_URL / FRONTENDURL, falling back to
// http://localhost:3000. Outside production the usual local dev origins are always allowed as well.
const DEV_DEFAULT_ORIGINS = [
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:5173",
];

function getAllowedOrigins(): string[] {
  const configured: string[] = [];
  if (process.env.ALLOWED_ORIGINS) {
    process.env.ALLOWED_ORIGINS.split(",").forEach((origin) => {
      const trimmed = origin.trim();
      if (trimmed) configured.push(trimmed);
    });
  }
  const singleClient = process.env.CLIENT_URL || process.env.FRONTEND_URL || process.env.FRONTENDURL;
  if (singleClient && !configured.includes(singleClient.trim())) {
    configured.push(singleClient.trim());
  }
  if (configured.length === 0) {
    configured.push("http://localhost:3000");
  }
  return configured;
}

const allowedOriginsList = getAllowedOrigins();

export function isOriginAllowed(origin: string | undefined): boolean {
  if (!origin) return true; // Allow non-browser, server-to-server, or same-origin requests
  const normalizedOrigin = origin.replace(/\/+$/, "");
  // In development/test mode, always allow standard local dev origins
  if (process.env.NODE_ENV !== "production") {
    if (DEV_DEFAULT_ORIGINS.includes(normalizedOrigin)) {
      return true;
    }
  }
  return allowedOriginsList.some((allowed) => allowed.replace(/\/+$/, "") === normalizedOrigin);
}

/** Callback shape shared by the `cors` package and Socket.IO. */
type OriginCallback = (error: Error | null, allow?: boolean) => void;

/** Builds the `origin` option for CORS; `source` only changes the error text. */
export function originResolver(source: string): (origin: string | undefined, callback: OriginCallback) => void {
  return (origin, callback) => {
    if (isOriginAllowed(origin)) {
      callback(null, true);
    } else {
      callback(new Error(`CORS policy: Not allowed by ${source}`));
    }
  };
}

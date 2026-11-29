// Every environment variable the backend reads (from .env), so `process.env.X` is checked and autocompleted.
// Values are always strings (or undefined when not set).
declare global {
  namespace NodeJS {
    interface ProcessEnv {
      NODE_ENV?: "development" | "production" | "test";
      PORT?: string;
      TRUST_PROXY?: string;

      // Database (Postgres)
      DATABASE_URL: string;
      DB_SSL_REJECT_UNAUTHORIZED?: string;

      // Auth and encryption
      ACCESS_SECRET: string;
      REFRESH_SECRET: string;
      ENCRYPTION_KEY: string;

      // CORS and links sent in emails
      ALLOWED_ORIGINS?: string;
      CLIENT_URL?: string;
      FRONTEND_URL?: string;
      FRONTENDURL?: string;

      // Email (SparkPost SMTP)
      SPARKPOST_PASSWORD?: string;
      FROM_EMAIL?: string;

      // AI features
      GEMINI_API_KEY?: string;

      // Behaviour switches
      DIRECT_SOCKET_SAVE?: string;
    }
  }
}

export {};

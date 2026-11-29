// Retention job (SEC-DB-08): deletes refresh tokens that expired or were revoked more than 30 days ago.
// Runs once at startup and then every 24 hours.
import databasePool from "../config/databasePool";
import type { WriteResult } from "../types/databasePool";

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

async function cleanupExpiredTokens(): Promise<void> {
  try {
    const [result] = await databasePool.execute<WriteResult>(`
      DELETE FROM refresh_tokens
      WHERE (expires_at < DATE_SUB(NOW(), INTERVAL 30 DAY))
         OR (revoked_at IS NOT NULL AND revoked_at < DATE_SUB(NOW(), INTERVAL 30 DAY))
    `);
    if (result && result.affectedRows > 0) {
      console.log(`🧹 [Retention] Purged ${result.affectedRows} expired/revoked refresh token(s) older than 30 days`);
    }
  } catch (err) {
    console.warn("Notice during periodic token cleanup:", (err as Error).message);
  }
}

export function startExpiredTokenCleanup(): void {
  cleanupExpiredTokens();
  const timer = setInterval(cleanupExpiredTokens, ONE_DAY_MS);
  timer.unref(); // does not keep the process alive by itself
}

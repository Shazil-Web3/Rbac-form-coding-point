// Backend entry point (npm start). It only wires things together:
//   1. check secrets, 2. create the Express app, HTTP server and Socket.IO server,
//   3. register every feature module, 4. add the error handler, 5. start listening.
// What each piece does lives in its own file (see the imports).
import "dotenv/config";
import http from "http";
import fs from "fs";
import path from "path";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import CryptoJS from "crypto-js";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { v4 as uuidv4 } from "uuid";

import databasePool from "./config/databasePool";
import { assertRequiredSecretsAreSet } from "./config/requiredSecrets";
import {
  ACCESS_TOKEN_EXPIRY, DUMMY_BCRYPT_HASH, ENCRYPTION_KEY, JWT_AUDIENCE, JWT_ISSUER, REFRESH_TOKEN_EXPIRY_DAYS,
} from "./config/authSettings";
import { upload, uploadsDir } from "./config/fileUploads";
import { transporter, verifyMailTransporterInBackground } from "./config/mailTransporter";
import {
  aiLimiter, authLimiter, exportLimiter, inviteLimiter, passwordVerifyLimiter, refreshLimiter, uploadLimiter,
} from "./config/requestRateLimiters";
import { logAuditEvent } from "./config/auditEventLogger";
import { cleanStaleWorkflowApprovers } from "./config/staleWorkflowApproversCleanup";
import { selfHealDocumentPermissions } from "./config/documentPermissionsSelfHeal";
import { dbOps } from "./db/sharedDatabaseOperations";
import { safeJsonStringify } from "./db/safeJsonStringify";
import { generateInvitationToken } from "./auth/invitationToken";
import {
  buildFolderPath, calculateFolderPath, checkCircularReference, getCategoryAncestors, updateChildrenPaths,
} from "./templates/templateCategoryPaths";
import { authenticateToken } from "./middleware/authenticateToken";
import { globalErrorHandler } from "./middleware/globalErrorHandler";
import { registerGracefulShutdown } from "./middleware/gracefulShutdown";
import { startExpiredTokenCleanup } from "./jobs/expiredTokenCleanup";
import { createExpressApp } from "./app";
import { createSocketServer } from "./socketServer";
import type { ServerDependencies } from "./types/serverDependencies";

// Feature modules (each folder's index registers its routes)
import { registerAuthRoutes } from "./auth";
import { registerTemplateRoutes } from "./templates";
import { registerDocumentRoutes } from "./documents";
import { registerCollaboration } from "./collaboration";
import { registerReferenceRoutes } from "./references/referenceRoutes";
import { registerTrainingRoutes } from "./training/trainingRoutes";
import registerRbacRoutes from "./rbac/rbacRoutes";
import { permissionDeniedAudit, registerAuditEventRoutes } from "./config/auditHttpEvents";

assertRequiredSecretsAreSet();

const app = createExpressApp();
const server = http.createServer(app);
const io = createSocketServer(server);

verifyMailTransporterInBackground();
cleanStaleWorkflowApprovers(databasePool).catch((e) => console.log("Workflow notice:", e.message));
// Re-create missing author / reviewer / approver access rows (lost in the TypeScript move).
selfHealDocumentPermissions(databasePool).catch((e) => console.log("Permissions self-heal notice:", e.message));

// Everything the feature modules may ask for. Each module picks only what it needs.
const dependencies: ServerDependencies = {
  app,
  pool: databasePool,
  io,
  authenticateToken,
  bcrypt,
  jwt,
  CryptoJS,
  ENCRYPTION_KEY,
  ACCESS_TOKEN_EXPIRY,
  REFRESH_TOKEN_EXPIRY_DAYS,
  JWT_ISSUER,
  JWT_AUDIENCE,
  DUMMY_BCRYPT_HASH,
  generateInvitationToken,
  authLimiter,
  passwordVerifyLimiter,
  refreshLimiter,
  inviteLimiter,
  aiLimiter,
  uploadLimiter,
  exportLimiter,
  dbOps,
  transporter,
  safeJsonStringify,
  logAuditEvent,
  calculateFolderPath,
  buildFolderPath,
  checkCircularReference,
  getCategoryAncestors,
  updateChildrenPaths,
  upload,
  uploadsDir,
  fs,
  path,
  uuidv4,
  GoogleGenerativeAI,
};

// Every 403 for a signed-in user becomes a "Permission Denied" audit row; the browser reports Copy / Print / PDF / Access.
app.use(permissionDeniedAudit(databasePool, logAuditEvent));
registerAuditEventRoutes({ app, pool: databasePool, authenticateToken, logAuditEvent });
registerAuthRoutes(dependencies);
registerTemplateRoutes(dependencies);
registerDocumentRoutes(dependencies);
registerCollaboration({ io, pool: databasePool }); // real-time (Socket.IO) editing
registerReferenceRoutes(dependencies);
registerTrainingRoutes(dependencies);
// RBAC admin API (roles, permissions, matrix). It talks plain Postgres, so it gets the raw pg pool.
registerRbacRoutes({ app, pool: databasePool.raw, authenticateToken, logAuditEvent });

// Must come after all routes
app.use(globalErrorHandler);

startExpiredTokenCleanup();

// Issue #4: npm start NEVER runs migrations (that is `npm run migrate` with
// MIGRATION_DATABASE_URL as migration_admin). The app only verifies it is
// connected as app_runtime, then listens. RBAC tables are created by migrate.
async function assertAppRuntimeAndListen(): Promise<void> {
  const { rows } = await databasePool.raw.query("SELECT current_user AS db_user");
  const dbUser = rows[0].db_user as string;
  if (dbUser !== "app_runtime") {
    console.error(
      `FATAL: connected to Postgres as "${dbUser}". npm start must run ONLY as ` +
        `"app_runtime" (DATABASE_URL). Migrations use "migration_admin" via ` +
        "`npm run migrate`. Server exiting."
    );
    process.exit(1);
  }
  console.log(`Connected to Postgres as "${dbUser}".`);
  const PORT = process.env.PORT || 5000;
  server.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

assertAppRuntimeAndListen().catch((error) => {
  console.error("Startup database check failed:", error.message || error);
  process.exit(1);
});

registerGracefulShutdown(server, io, databasePool);

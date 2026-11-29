// The "toolbox" server.js hands to every route module: the express app, the database, auth middleware,
// shared helpers and limiters. Each route module lists the pieces it uses with
// `Pick<ServerDependencies, "app" | "pool" | ...>`, so the compiler shows what it really depends on.
//
// The object itself is assembled in server.ts; the pieces live in config/, middleware/, db/, auth/ and templates/.
import type { Express, RequestHandler } from "express";
import type { Server as SocketIoServer } from "socket.io";
import type { Multer } from "multer";
import type { Transporter } from "nodemailer";
import type bcrypt from "bcrypt";
import type jwt from "jsonwebtoken";
import type CryptoJS from "crypto-js";
import type fs from "fs";
import type path from "path";
import type { GoogleGenerativeAI } from "@google/generative-ai";
import type { DatabasePool } from "./databasePool";
import type { logAuditEvent } from "../config/auditEventLogger";
import type { dbOps } from "../db/sharedDatabaseOperations";
import type { safeJsonStringify } from "../db/safeJsonStringify";
import type { generateInvitationToken } from "../auth/invitationToken";
import type {
  buildFolderPath, calculateFolderPath, checkCircularReference, getCategoryAncestors, updateChildrenPaths,
} from "../templates/templateCategoryPaths";

export interface ServerDependencies {
  app: Express;
  pool: DatabasePool;
  io: SocketIoServer;

  // Auth
  authenticateToken: RequestHandler;
  bcrypt: typeof bcrypt;
  jwt: typeof jwt;
  CryptoJS: typeof CryptoJS;
  ENCRYPTION_KEY: string;
  ACCESS_TOKEN_EXPIRY: string;
  REFRESH_TOKEN_EXPIRY_DAYS: number;
  JWT_ISSUER: string;
  JWT_AUDIENCE: string;
  DUMMY_BCRYPT_HASH: string;
  generateInvitationToken: typeof generateInvitationToken;

  // Rate limiters (config/requestRateLimiters.ts)
  authLimiter: RequestHandler;
  passwordVerifyLimiter: RequestHandler;
  refreshLimiter: RequestHandler;
  inviteLimiter: RequestHandler;
  aiLimiter: RequestHandler;
  uploadLimiter: RequestHandler;
  exportLimiter: RequestHandler;

  // Shared helpers
  /** User / invitation / document / task / organization queries shared by several routes (db/sharedDatabaseOperations.ts). */
  dbOps: typeof dbOps;
  transporter: Transporter;
  safeJsonStringify: typeof safeJsonStringify;
  logAuditEvent: typeof logAuditEvent;

  // Folder (template category) path helpers (templates/templateCategoryPaths.ts)
  calculateFolderPath: typeof calculateFolderPath;
  buildFolderPath: typeof buildFolderPath;
  checkCircularReference: typeof checkCircularReference;
  getCategoryAncestors: typeof getCategoryAncestors;
  updateChildrenPaths: typeof updateChildrenPaths;

  // Files
  upload: Multer;
  uploadsDir: string;
  fs: typeof fs;
  path: typeof path;
  uuidv4: () => string;

  // AI
  GoogleGenerativeAI: typeof GoogleGenerativeAI;
}

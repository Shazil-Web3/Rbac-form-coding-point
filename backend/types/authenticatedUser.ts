// What the auth middleware (authenticateToken in server.js) knows about the logged-in user,
// and the JWT payload it reads. Importing this file also teaches Express that `req.user` exists.
import type { UserRow } from "./databaseRows";

export type UserRole = NonNullable<UserRow["role"]>;

/** Claims inside the access token created at login (auth/userRoutes.js). */
export interface AccessTokenPayload {
  userId: number;
  sub: string;
  email: string;
  name: string;
  first_name: string;
  last_name: string;
  organization_id: number;
  role: UserRole;
  token_version?: number;
  iat?: number;
  exp?: number;
}

/**
 * Set on `req.user` once the token is verified and the user row is re-checked in the database.
 * `id`/`userId` and `organization_id`/`orgId` hold the same value; routes use both spellings.
 */
export interface AuthenticatedUser {
  userId: number;
  id: number;
  email: string;
  organization_id: number;
  orgId: number;
  role: UserRole;
  token_version: number;
  // RBAC (access/accessControl.ts getEffectiveAccess): what this user may do, filled in by authenticateToken.
  /** The role stored on the user row. `role` above may be rewritten from the RBAC role (getEffectiveRole). */
  legacyRole?: UserRole;
  accessLevel?: { key: string | null; name: string } | null;
  /** Permission keys such as "documents.view". Super admins hold every permission. */
  permissions?: string[];
  accessExpiresAt?: Date | null;
  isSuperAdmin?: boolean;
  /** Active non-expired RBAC role keys loaded during authenticateToken (undefined when dev mock overrides user/role). */
  activeRoleKeys?: string[];
  // Not set by authenticateToken today; the audit logger uses them when a route adds them.
  name?: string;
  first_name?: string;
  last_name?: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      /** Set by the training routes' role guard (training/trainingRoutes.ts). */
      trainingRole?: "administrator" | "manager" | "employee";
    }
  }
}

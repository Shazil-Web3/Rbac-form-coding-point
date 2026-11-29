// Login check for HTTP routes. Reads "Authorization: Bearer <access token>", verifies it, re-checks the user in the
// database (must exist, be active, and carry the current token_version) and sets `req.user`.
//
// In development only, the headers `x-mock-role`, `x-mock-user-id` and `x-mock-email` let you act as another role / user.
import jwt from "jsonwebtoken";
import type { NextFunction, Request, Response } from "express";
import databasePool from "../config/databasePool";
import type { UserRow } from "../types/databaseRows";
import type { AccessTokenPayload, AuthenticatedUser, UserRole } from "../types/authenticatedUser";
import {
  canAccess, classifyRequest, getEffectiveAccessCached, getEffectiveRole, isOrganizationMismatch, toMatrixPermission,
} from "../access/accessControl";

export const authenticateToken = async (req: Request, res: Response, next: NextFunction) => {
  const authHeader = req.headers["authorization"];
  const token = authHeader && authHeader.split(" ")[1];

  if (!token) {
    return res.status(401).json({ error: "Access token required" });
  }

  try {
    const decoded = jwt.verify(token, process.env.ACCESS_SECRET, {
      algorithms: ["HS256"],
    }) as AccessTokenPayload;

    const targetUserId = decoded.userId || decoded.sub;
    if (!targetUserId) {
      return res.status(401).json({ error: "Invalid token claims" });
    }

    // Server-side account state and token_version enforcement
    const [users] = await databasePool.execute<(Pick<UserRow, "id" | "email" | "organization_id" | "role" | "status" | "token_version"> & { access_expires_at?: Date | null })[]>(
      "SELECT id, email, organization_id, role, status, token_version, access_expires_at FROM users WHERE id = ?",
      [targetUserId]
    );

    if (!users || users.length === 0) {
      return res.status(401).json({ error: "User not found or session revoked", code: "USER_NOT_FOUND" });
    }

    const user = users[0];

    if (user.status !== "active") {
      return res.status(401).json({ error: "Account is deactivated or inactive", code: "ACCOUNT_INACTIVE" });
    }

    // Check token_version if present in token
    if (decoded.token_version !== undefined && Number(decoded.token_version) !== Number(user.token_version)) {
      return res.status(401).json({ error: "Session invalidated, please log in again", code: "TOKEN_VERSION_STALE" });
    }

    let effectiveRole: UserRole = user.role as UserRole; // users.role is nullable in the table, but every real account has one
    let effectiveUserId = user.id;
    let effectiveEmail = user.email; // follows the mocked user, so checks that match people by email agree with the id
    if (process.env.NODE_ENV !== "production") {
      if (req.headers["x-mock-role"]) {
        effectiveRole = String(req.headers["x-mock-role"]).trim().toLowerCase() as UserRole;
      }
      if (req.headers["x-mock-user-id"]) {
        effectiveUserId = Number(req.headers["x-mock-user-id"]) || user.id;
      }
      if (req.headers["x-mock-email"]) {
        effectiveEmail = String(req.headers["x-mock-email"]).trim().toLowerCase();
      }
    }

    // RBAC: load this user's roles and permissions. In development a mocked role ignores the stored RBAC assignment.
    const hasDevMockHeaders = process.env.NODE_ENV !== "production" &&
      Boolean(req.headers["x-mock-role"] || req.headers["x-mock-user-id"] || req.headers["x-mock-email"]);
    const access = await getEffectiveAccessCached(databasePool.raw, {
      ...user,
      role: effectiveRole,
      ignoreAccessLevelAssignment: process.env.NODE_ENV !== "production" && Boolean(req.headers["x-mock-role"]),
      _preloadedAccessRow: user,
    });
    if (access.expired) {
      return res.status(403).json({
        error: "Access has expired. Contact a super admin for a new assignment.",
        code: "ACCESS_EXPIRED",
      });
    }

    const authenticatedUser: AuthenticatedUser = {
      userId: effectiveUserId,
      id: effectiveUserId,
      email: effectiveEmail,
      organization_id: user.organization_id,
      orgId: user.organization_id,
      role: getEffectiveRole(effectiveRole, access.accessLevel?.key, access.isSuperAdmin) as UserRole,
      legacyRole: effectiveRole,
      token_version: user.token_version,
      accessLevel: access.accessLevel,
      permissions: access.permissions,
      accessExpiresAt: access.expiresAt,
      isSuperAdmin: access.isSuperAdmin,
      ...(!hasDevMockHeaders && Array.isArray(access.roleKeys) ? { activeRoleKeys: access.roleKeys } : {}),
    };

    if (isOrganizationMismatch(req, authenticatedUser)) {
      return res.status(403).json({ error: "Access denied: organization mismatch" });
    }

    // Every request is mapped to a feature + action (for example PUT /api/documents/5 -> documents.edit) and must be
    // granted. The user's own RBAC profile (/api/rbac/me, /api/rbac/check) only needs a valid session.
    const isRbacSelfRead = req.method === "GET" && (req.path === "/api/rbac/me" || req.path === "/api/rbac/check");
    // Mapped to a permission that the RBAC dashboard matrix can actually switch on / off (see toMatrixPermission).
    const requiredPermission = toMatrixPermission(classifyRequest(req, { id: authenticatedUser.id, email: authenticatedUser.email }));
    // Consultants (external reviewers) hold no documents.edit, yet their inline comments are saved through the same
    // document-content route as an author's edits. That one route is opened to them with documents.comment only; the
    // route handler then keeps just their comments and ignores everything else in the payload (content, suggestions,
    // header / footer, layout), so a Consultant still can never edit.
    const isConsultantCommentSave =
      req.method === "PUT" &&
      /^\/api\/update_document_content\/[^/]+\/?$/.test(req.path) &&
      authenticatedUser.accessLevel?.key === "consultant" &&
      canAccess(authenticatedUser.permissions, "documents", "comment");
    if (
      !isRbacSelfRead &&
      !requiredPermission.openToAnyUser &&
      !authenticatedUser.isSuperAdmin &&
      !isConsultantCommentSave &&
      !canAccess(authenticatedUser.permissions, requiredPermission.feature, requiredPermission.action)
    ) {
      return res.status(403).json({
        error: "Access denied: permission required",
        code: "PERMISSION_REQUIRED",
        requiredPermission: `${requiredPermission.feature}.${requiredPermission.action}`,
      });
    }

    req.user = authenticatedUser;
    next();
  } catch (error) {
    if ((error as Error).name === "TokenExpiredError") {
      return res.status(401).json({ error: "Access token expired", code: "TOKEN_EXPIRED" });
    }
    return res.status(401).json({ error: "Invalid token" });
  }
};

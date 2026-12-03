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

const hasMatrixOrDirectPerm = (
  perms: AuthenticatedUser["permissions"],
  feature: string,
  action: string
): boolean => {
  if (canAccess(perms, feature as any, action as any)) return true;
  const mapped = toMatrixPermission({ feature: feature as any, action: action as any });
  return canAccess(perms, mapped.feature, mapped.action);
};

const SCOPED_DOC_READ_PATTERNS = [
  /^\/api\/all-docs\/?$/,
  /^\/api\/my-docs\/[^/]+\/?$/,
  /^\/api\/documents\/approved\/?$/,
  /^\/api\/published-documents\/?$/,
  /^\/api\/published-docs\/?$/,
  /^\/api\/documents\/[^/]+\/?$/,
  /^\/api\/get_document\/[^/]+\/?$/,
  /^\/api\/documents\/[^/]+\/(notes|impact-comments|related)\/?$/,
  /^\/api\/document-update-notice\/[^/]+\/?$/,
];

export const evaluateDynamicRoutePermission = (
  req: Request,
  perms: AuthenticatedUser["permissions"],
  activeRoleKeys?: string[]
): boolean | null => {
  const path = req.path;
  if (req.method === "GET" && SCOPED_DOC_READ_PATTERNS.some((p) => p.test(path))) {
    if (hasMatrixOrDirectPerm(perms, "documents", "file_access")) return true;
    if (Array.isArray(activeRoleKeys)) {
      const isAuditor = activeRoleKeys.includes("temporary_view");
      const isConsultantReviewer =
        activeRoleKeys.includes("consultant") &&
        (hasMatrixOrDirectPerm(perms, "documents", "view") ||
          hasMatrixOrDirectPerm(perms, "documents", "review") ||
          hasMatrixOrDirectPerm(perms, "documents", "comment") ||
          hasMatrixOrDirectPerm(perms, "documents", "approve"));
      if (isAuditor || isConsultantReviewer) return true;
    }
  }
  if (req.method === "GET" && /^\/api\/reassign-candidates\/?$/.test(path)) {
    return (
      hasMatrixOrDirectPerm(perms, "tasks", "reassign_own") ||
      hasMatrixOrDirectPerm(perms, "tasks", "reassign_others")
    );
  }
  if (req.method === "GET" && /^\/api\/(departments|sites)\/[^/]+\/?$/.test(path)) {
    return (
      hasMatrixOrDirectPerm(perms, "documents", "view") ||
      hasMatrixOrDirectPerm(perms, "documents", "file_access") ||
      hasMatrixOrDirectPerm(perms, "templates", "view")
    );
  }
  if (req.method === "PUT" && /^\/api\/update_document_content\/[^/]+\/?$/.test(path)) {
    return hasMatrixOrDirectPerm(perms, "documents", "edit") || hasMatrixOrDirectPerm(perms, "documents", "comment");
  }
  if (req.method === "PUT" && /^\/api\/(?:update_template_content|update_content)\/[^/]+\/?$/.test(path)) {
    return (
      hasMatrixOrDirectPerm(perms, "templates", "edit") ||
      hasMatrixOrDirectPerm(perms, "templates", "comment") ||
      hasMatrixOrDirectPerm(perms, "templates", "review")
    );
  }
  if (req.method === "PUT" && /^\/api\/update_template_metadata\/[^/]+\/?$/.test(path)) {
    const body = req.body && typeof req.body === "object" ? req.body : null;
    if (body) {
      const definedKeys = Object.keys(body).filter((k) => body[k] !== undefined);
      if (definedKeys.length === 1 && definedKeys[0] === "notes") {
        return hasMatrixOrDirectPerm(perms, "templates", "comment") || hasMatrixOrDirectPerm(perms, "templates", "review");
      }
    }
  }
  const isTemplateUpdate = req.method === "PUT" && /^\/api\/update_template\/[^/]+\/?$/.test(path);
  const isDocumentUpdate = req.method === "PUT" && /^\/api\/update_document\/[^/]+\/?$/.test(path);
  if (isDocumentUpdate) {
    const body = req.body && typeof req.body === "object" ? req.body : null;
    if (body) {
      const definedKeys = Object.keys(body).filter((k) => body[k] !== undefined);
      if (definedKeys.length === 1 && definedKeys[0] === "notes") {
        return hasMatrixOrDirectPerm(perms, "documents", "comment");
      }
    }
  }

  const isTemplateStatus = req.method === "PUT" && /^\/api\/templates\/[^/]+\/status\/?$/.test(path);
  const isDocStatus =
    req.method === "PUT" &&
    (/^\/api\/documents\/[^/]+\/(?:status|workflow-status)\/?$/.test(path) ||
      /^\/api\/update-document-status\/[^/]+\/?$/.test(path));
  const isSingleStatusOnlyBody = (() => {
    if (!isTemplateUpdate && !isDocumentUpdate) return false;
    const body = req.body && typeof req.body === "object" ? req.body : null;
    if (!body) return false;
    const definedKeys = Object.keys(body).filter((k) => body[k] !== undefined);
    return definedKeys.length === 1 && definedKeys[0] === "status";
  })();
  const isDocRestorative = req.method === "PUT" && /^\/api\/restore_document\/[^/]+\/?$/.test(path);

  if (isDocRestorative) {
    return (
      hasMatrixOrDirectPerm(perms, "documents", "edit") ||
      hasMatrixOrDirectPerm(perms, "documents", "delete") ||
      hasMatrixOrDirectPerm(perms, "documents", "obsolete")
    );
  }

  const isArchiveWorkflowStatus = (value: string): boolean =>
    value === "archive_draft" ||
    value === "pending_archive_review" ||
    value === "archive_reviewed" ||
    value === "pending_archive_approval" ||
    value === "archived";

  const requestedStatusLower = typeof req.body?.status === "string" ? req.body.status.trim().toLowerCase() : "";

  if (isTemplateStatus || isDocStatus || isSingleStatusOnlyBody || ((isTemplateUpdate || isDocumentUpdate) && isArchiveWorkflowStatus(requestedStatusLower))) {
    const feature = isTemplateStatus || isTemplateUpdate ? "templates" : "documents";
    const deleteAction = feature === "templates" ? "delete_draft" : "delete";
    const targetStatus = requestedStatusLower;
    if (!targetStatus) return null;
    if (targetStatus === "published") {
      return hasMatrixOrDirectPerm(perms, feature, "approve");
    }
    if (targetStatus === "draft") {
      return hasMatrixOrDirectPerm(perms, feature, deleteAction) || hasMatrixOrDirectPerm(perms, feature, "edit");
    }
    if (targetStatus === "archive_draft") {
      return hasMatrixOrDirectPerm(perms, feature, "obsolete") || hasMatrixOrDirectPerm(perms, feature, deleteAction);
    }
    if (
      targetStatus === "pending_archive_review" ||
      targetStatus === "archive_reviewed" ||
      targetStatus === "pending_archive_approval" ||
      targetStatus === "archived"
    ) {
      return (
        hasMatrixOrDirectPerm(perms, feature, "obsolete") ||
        hasMatrixOrDirectPerm(perms, feature, targetStatus === "archived" ? "approve" : "review")
      );
    }
  }

  return null;
};

const isOrderedDeleteOrWithdrawHttpRequest = (req: Request, activeRoleKeys?: string[]): boolean => {
  // Never defer for scoped external roles or students: they may never delete or withdraw.
  if (Array.isArray(activeRoleKeys) && activeRoleKeys.some((k) => ["temporary_view", "consultant", "student"].includes(k))) {
    return false;
  }
  const path = req.path;
  if (req.method === "DELETE" && /^\/api\/(?:remove_document|remove_template)\/[^/]+\/?$/i.test(path)) {
    return true;
  }
  if (req.method !== "PUT") return false;
  const targetStatus = typeof req.body?.status === "string" ? req.body.status.trim().toLowerCase() : "";
  if (targetStatus !== "draft" && targetStatus !== "archive_draft") return false;
  if (
    /^\/api\/documents\/[^/]+\/(?:status|workflow-status)\/?$/i.test(path) ||
    /^\/api\/update-document-status\/[^/]+\/?$/i.test(path) ||
    /^\/api\/templates\/[^/]+\/status\/?$/i.test(path)
  ) {
    return true;
  }
  if (/^\/api\/(?:update_document|update_template)\/[^/]+\/?$/i.test(path)) {
    const body = req.body && typeof req.body === "object" ? req.body : null;
    if (!body) return false;
    const definedKeys = Object.keys(body).filter((k) => body[k] !== undefined);
    return definedKeys.length === 1 && definedKeys[0] === "status";
  }
  return false;
};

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

    // RBAC: load this user's roles and permissions. In development a role-only mock ignores the stored RBAC assignment;
    // when impersonating a specific user ID via Permissions Actor, load that target user's real RBAC assignments.
    const hasDevMockHeaders = process.env.NODE_ENV !== "production" &&
      Boolean(req.headers["x-mock-role"] || req.headers["x-mock-user-id"] || req.headers["x-mock-email"]);
    const mockActorById = process.env.NODE_ENV !== "production" && Boolean(req.headers["x-mock-user-id"]);
    const access = await getEffectiveAccessCached(databasePool.raw, {
      ...user,
      id: effectiveUserId,
      email: effectiveEmail,
      role: effectiveRole,
      ignoreAccessLevelAssignment: process.env.NODE_ENV !== "production" && Boolean(req.headers["x-mock-role"]) && !mockActorById,
      ...(!mockActorById ? { _preloadedAccessRow: user } : {}),
    });
    if (access.expired && !mockActorById) {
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
      ...((!hasDevMockHeaders || mockActorById) && Array.isArray(access.roleKeys) ? { activeRoleKeys: access.roleKeys } : {}),
    };

    if (isOrganizationMismatch(req, authenticatedUser)) {
      return res.status(403).json({ error: "Access denied: organization mismatch" });
    }

    // Every request is mapped to a feature + action (for example PUT /api/documents/5 -> documents.edit) and must be
    // granted. The user's own RBAC profile (/api/rbac/me, /api/rbac/check) only needs a valid session.
    const isRbacSelfRead = req.method === "GET" && (req.path === "/api/rbac/me" || req.path === "/api/rbac/check");
    // Mapped to a permission that the RBAC dashboard matrix can actually switch on / off (see toMatrixPermission).
    const requiredPermission = toMatrixPermission(classifyRequest(req, { id: authenticatedUser.id, email: authenticatedUser.email }));
    const dynamicDecision = evaluateDynamicRoutePermission(req, authenticatedUser.permissions, authenticatedUser.activeRoleKeys);
    const hasRoutePermission =
      dynamicDecision !== null
        ? dynamicDecision
        : canAccess(authenticatedUser.permissions, requiredPermission.feature, requiredPermission.action);
    if (
      !isRbacSelfRead &&
      !requiredPermission.openToAnyUser &&
      !authenticatedUser.isSuperAdmin &&
      !hasRoutePermission &&
      !isOrderedDeleteOrWithdrawHttpRequest(req, authenticatedUser.activeRoleKeys)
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

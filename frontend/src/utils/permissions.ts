// Frontend permission check. `user.permissions` holds keys like "documents.view" (sent by login and /api/users/me from
// the RBAC tables). Super admins hold everything, and "<feature>.manage" grants every action of that feature.
import type { AuthUser } from "../types";
import { getActiveRbacKey } from "../components/shared/scopedRoles";

export const hasPermission = (user: AuthUser | null | undefined, permission: string): boolean => {
  if (user?.isSuperAdmin) return true;
  if (!user || typeof permission !== "string") return false;

  const permissions = new Set(Array.isArray(user.permissions) ? user.permissions : []);
  if (permissions.has(permission)) return true;

  const [feature] = permission.split(".");
  return permissions.has(`${feature}.manage`);
};

export type LifecycleEntity = "template" | "document";

export const getEntityFeature = (entityType: LifecycleEntity | boolean): "templates" | "documents" =>
  entityType === true || entityType === "template" ? "templates" : "documents";

export const isSuperAdminUser = (user: AuthUser | null | undefined): boolean => {
  if (!user) return false;
  const key = String((user as any)?.accessLevel?.key || user.role || "").toLowerCase();
  return user.isSuperAdmin === true || key === "super_admin";
};

export const isAdminActor = (user: AuthUser | null | undefined): boolean => {
  if (!user) return false;
  if (isSuperAdminUser(user)) return true;
  const key = String((user as any)?.accessLevel?.key || user.role || "").toLowerCase();
  return key === "org_admin" || key === "admin" || key === "super_admin";
};

export const canViewEntity = (user: AuthUser | null | undefined, entityType: LifecycleEntity | boolean): boolean =>
  hasPermission(user, `${getEntityFeature(entityType)}.view`);

export const canCreateEntity = (user: AuthUser | null | undefined, entityType: LifecycleEntity | boolean): boolean =>
  hasPermission(user, `${getEntityFeature(entityType)}.create`);

export const canEditEntity = (user: AuthUser | null | undefined, entityType: LifecycleEntity | boolean): boolean =>
  hasPermission(user, `${getEntityFeature(entityType)}.edit`);

export const canReviewEntity = (user: AuthUser | null | undefined, entityType: LifecycleEntity | boolean): boolean =>
  hasPermission(user, `${getEntityFeature(entityType)}.review`);

export const canApproveEntity = (user: AuthUser | null | undefined, entityType: LifecycleEntity | boolean): boolean =>
  hasPermission(user, `${getEntityFeature(entityType)}.approve`);

export const canCommentEntity = (user: AuthUser | null | undefined, entityType: LifecycleEntity | boolean): boolean => {
  const feature = getEntityFeature(entityType);
  return (
    hasPermission(user, `${feature}.comment`) ||
    (feature === "templates" && hasPermission(user, "templates.review"))
  );
};

export const canDeleteOrPullBackEntity = (
  user: AuthUser | null | undefined,
  entityType: LifecycleEntity | boolean
): boolean => {
  const isTpl = entityType === true || entityType === "template";
  return hasPermission(user, isTpl ? "templates.delete_draft" : "documents.delete");
};

export const canObsoleteEntity = (user: AuthUser | null | undefined, entityType: LifecycleEntity | boolean): boolean =>
  hasPermission(user, `${getEntityFeature(entityType)}.obsolete`);

export const canAccessDocumentFiles = (user: AuthUser | null | undefined): boolean =>
  hasPermission(user, "documents.file_access");

/** Whether the user can load the Documents Hub and open `/document/:docId` (View In Progress, View Published, or active Auditor/Consultant scope). */
export const canViewHubDocuments = (user: AuthUser | null | undefined): boolean => {
  if (canViewEntity(user, "document") || canAccessDocumentFiles(user)) return true;
  const roleKey = getActiveRbacKey(user);
  if (roleKey === "temporary_view") return true;
  if (roleKey === "consultant") {
    return (
      canReviewEntity(user, "document") ||
      canCommentEntity(user, "document") ||
      canApproveEntity(user, "document")
    );
  }
  return false;
};

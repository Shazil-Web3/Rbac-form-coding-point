// Frontend permission check. `user.permissions` holds keys like "documents.view" (sent by login and /api/users/me from
// the RBAC tables). Super admins hold everything, and "<feature>.manage" grants every action of that feature.
import type { AuthUser } from "../types";

export const hasPermission = (user: AuthUser | null | undefined, permission: string): boolean => {
  if (user?.isSuperAdmin) return true;
  if (!user || typeof permission !== "string") return false;

  const permissions = new Set(Array.isArray(user.permissions) ? user.permissions : []);
  if (permissions.has(permission)) return true;

  const [feature] = permission.split(".");
  return permissions.has(`${feature}.manage`);
};

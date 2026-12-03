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

export interface ItemAccessSubject {
  created_by?: number | string | null;
  department?: string | null;
  status?: string | null;
  template_approvers?: unknown;
  approvers?: unknown;
  permission_type?: string | null;
}

const isTemplateEntityType = (entityType: LifecycleEntity | boolean): boolean =>
  entityType === true || entityType === "template";

const extractWorkflowPeople = (raw: unknown): any[] => {
  if (!raw) return [];
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (Array.isArray(parsed)) return parsed;
    const reviewers = Array.isArray(parsed?.reviewers) ? parsed.reviewers : [];
    const approvers = Array.isArray(parsed?.approvers) ? parsed.approvers : [];
    return [...reviewers, ...approvers];
  } catch {
    return [];
  }
};

/** Per-ID invitation check: admin, creator, active non-viewer grant, or listed in workflow reviewers/approvers. */
export const isUserInvitedToItem = (
  user: AuthUser | null | undefined,
  item: ItemAccessSubject | null | undefined,
  entityType: LifecycleEntity | boolean
): boolean => {
  if (!user || !item) return false;
  if (isAdminActor(user)) return true;
  if (item.created_by !== undefined && item.created_by !== null && String(item.created_by) === String(user.id)) {
    return true;
  }
  if (item.permission_type && String(item.permission_type).toLowerCase() !== "viewer") {
    return true;
  }
  const primaryRaw = isTemplateEntityType(entityType) ? item.template_approvers : item.approvers;
  const fallbackRaw = isTemplateEntityType(entityType) ? item.approvers : item.template_approvers;
  const people = [...extractWorkflowPeople(primaryRaw), ...extractWorkflowPeople(fallbackRaw)];
  const userEmail = String(user.email || "").trim().toLowerCase();
  return people.some((person) => {
    if (!person || typeof person !== "object") return false;
    const personId = person.userId ?? person.id;
    const byId = personId !== undefined && personId !== null && String(personId) === String(user.id);
    const byEmail = Boolean(userEmail) && String(person.email || "").trim().toLowerCase() === userEmail;
    return byId || byEmail;
  });
};

/** Non-admin, non-creator document edit requires matching department when the document specifies one. */
export const hasSameDepartmentForDocumentEdit = (
  user: AuthUser | null | undefined,
  item: ItemAccessSubject | null | undefined
): boolean => {
  if (!user || !item) return false;
  if (isAdminActor(user)) return true;
  if (item.created_by !== undefined && item.created_by !== null && String(item.created_by) === String(user.id)) {
    return true;
  }
  const docDept = String(item.department || "").trim().toLowerCase();
  if (!docDept) return true;
  const userDept = String((user as { department?: string | null }).department || "").trim().toLowerCase();
  return Boolean(userDept) && userDept === docDept;
};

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

export const canEditEntity = (
  user: AuthUser | null | undefined,
  entityType: LifecycleEntity | boolean,
  item?: ItemAccessSubject | null
): boolean => {
  if (!hasPermission(user, `${getEntityFeature(entityType)}.edit`)) return false;
  if (!item) return true;
  if (!isUserInvitedToItem(user, item, entityType)) return false;
  if (!isTemplateEntityType(entityType) && !hasSameDepartmentForDocumentEdit(user, item)) return false;
  return true;
};

export const canReviewEntity = (
  user: AuthUser | null | undefined,
  entityType: LifecycleEntity | boolean,
  item?: ItemAccessSubject | null
): boolean => {
  if (!hasPermission(user, `${getEntityFeature(entityType)}.review`)) return false;
  return item ? isUserInvitedToItem(user, item, entityType) : true;
};

export const canApproveEntity = (
  user: AuthUser | null | undefined,
  entityType: LifecycleEntity | boolean,
  item?: ItemAccessSubject | null
): boolean => {
  if (!hasPermission(user, `${getEntityFeature(entityType)}.approve`)) return false;
  return item ? isUserInvitedToItem(user, item, entityType) : true;
};

export const SOLE_AUTHOR_APPROVAL_BLOCKED_MSG = "Requires approval by a different person.";

export interface WorkflowCandidateLike {
  id?: number | string;
  userId?: number | string;
  role?: string | null;
  rbac_role_key?: string | null;
  status?: string | null;
  is_auditor?: boolean;
  is_consultant?: boolean;
  consultant_document_id?: string | null;
  consultant_bound_doc_ids?: Array<string | number> | null;
  accessLevel?: { key?: string | null } | null;
}

/**
 * Filters Author's "Select Reviewers / Approvers" dropdown:
 * - Auditors (temporary_view) NEVER appear in review/approve invitation lists.
 * - Consultants appear ONLY for Documents AND ONLY when Admin bound them to this specific documentId.
 */
export const isEligibleWorkflowCandidate = (
  candidate: WorkflowCandidateLike | null | undefined,
  entityType: LifecycleEntity | boolean,
  documentId?: string | number | null
): boolean => {
  if (!candidate || candidate.status === "inactive") return false;
  const roleKey = String(
    candidate.rbac_role_key || candidate.accessLevel?.key || candidate.role || ""
  )
    .trim()
    .toLowerCase();

  if (candidate.is_auditor || roleKey === "temporary_view") return false;

  const isConsultant = Boolean(candidate.is_consultant) || roleKey === "consultant";
  if (isConsultant) {
    if (isTemplateEntityType(entityType)) return false;
    const targetDocId =
      documentId !== undefined && documentId !== null && String(documentId).trim() !== ""
        ? String(documentId).trim()
        : "";
    if (!targetDocId) return false;
    const primaryBound = String(candidate.consultant_document_id || "").trim();
    const extraBounds = Array.isArray(candidate.consultant_bound_doc_ids)
      ? candidate.consultant_bound_doc_ids.map((d) => String(d).trim())
      : [];
    return primaryBound === targetDocId || extraBounds.includes(targetDocId);
  }

  return true;
};

/**
 * True when the user is the item's creator and there is no other distinct approver assigned.
 * Used to disable Approve in the UI for this specific item without hiding Approve globally.
 */
export const isSoleAuthorApprover = (
  user: AuthUser | null | undefined,
  item: ItemAccessSubject | null | undefined,
  entityType: LifecycleEntity | boolean
): boolean => {
  if (!user || !item) return false;
  if (item.created_by === undefined || item.created_by === null) return false;
  if (String(item.created_by) !== String(user.id)) return false;

  const primaryRaw = isTemplateEntityType(entityType) ? item.template_approvers : item.approvers;
  const fallbackRaw = isTemplateEntityType(entityType) ? item.approvers : item.template_approvers;
  const extractApprovers = (raw: unknown): any[] => {
    if (!raw) return [];
    let parsed: any = raw;
    if (typeof raw === "string") {
      try {
        parsed = JSON.parse(raw);
      } catch {
        return [];
      }
    }
    if (Array.isArray(parsed)) {
      return parsed.filter((e) => e && typeof e === "object" && (e.userId !== undefined || e.id !== undefined || e.email));
    }
    return Array.isArray(parsed?.approvers) ? parsed.approvers : [];
  };
  const approvers = [...extractApprovers(primaryRaw), ...extractApprovers(fallbackRaw)];
  if (!primaryRaw && !fallbackRaw) return true;
  const userEmail = String(user.email || "").trim().toLowerCase();
  const hasOtherApprover = approvers.some((entry) => {
    if (!entry || typeof entry !== "object") return false;
    const entryId = entry.userId ?? entry.id;
    const entryEmail = typeof entry.email === "string" ? entry.email.trim().toLowerCase() : "";
    const matchesId = entryId !== undefined && entryId !== null && String(entryId) === String(user.id);
    const matchesEmail = Boolean(userEmail) && entryEmail === userEmail;
    const hasIdentity = (entryId !== undefined && entryId !== null && String(entryId) !== "") || entryEmail.length > 0;
    return hasIdentity && !matchesId && !matchesEmail;
  });
  return !hasOtherApprover;
};

export const canCommentEntity = (
  user: AuthUser | null | undefined,
  entityType: LifecycleEntity | boolean,
  item?: ItemAccessSubject | null
): boolean => {
  const feature = getEntityFeature(entityType);
  const hasGlobal =
    hasPermission(user, `${feature}.comment`) ||
    (feature === "templates" && hasPermission(user, "templates.review"));
  if (!hasGlobal) return false;
  return item ? isUserInvitedToItem(user, item, entityType) : true;
};

export const canDeleteOrPullBackEntity = (
  user: AuthUser | null | undefined,
  entityType: LifecycleEntity | boolean,
  item?: ItemAccessSubject | null
): boolean => {
  if (!user) return false;
  const isTpl = entityType === true || entityType === "template";
  const perm = isTpl ? "templates.delete_draft" : "documents.delete";
  if (!item) return hasPermission(user, perm);
  // Check order: 1) Non-published -> 2) Ownership -> 3) Permission (Admin + Author for Doc, Admin only for Template).
  const statusLower = String(item.status || "").trim().toLowerCase();
  if (statusLower === "published" || statusLower === "active") return false;
  const isOwner = item.created_by !== undefined && item.created_by !== null && String(item.created_by) === String(user.id);
  if (!isOwner) return false;
  return hasPermission(user, perm);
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

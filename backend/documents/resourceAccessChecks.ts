// "Is this user allowed to touch this document / template / attachment?" checks used by many routes.
// All of them take an optional db argument so they can run inside a transaction.
import databasePool from "../config/databasePool";
import type { DatabaseExecutor } from "../types/databasePool";
import type { AccessAction, ApprovalWorkflow, WorkflowPerson } from "../types/approvalWorkflow";
import type { AttachmentRow, DocumentRow, DocumentPermissionRow, TemplateRow, UserRow } from "../types/databaseRows";
import { getEffectiveAccessCached } from "../access/accessControl";

// Is this user listed (by id or email) as a reviewer or approver in a stored workflow?
// Used as a fallback for older rows that have the workflow JSON but no permission rows.
function isListedInWorkflow(workflowJson: string | ApprovalWorkflow, userId: number, userEmail: string | null | undefined): boolean {
  const workflow: ApprovalWorkflow = typeof workflowJson === "string" ? JSON.parse(workflowJson) : workflowJson;
  const reviewers = Array.isArray(workflow?.reviewers) ? workflow.reviewers : [];
  const approvers = Array.isArray(workflow?.approvers) ? workflow.approvers : [];
  const people: WorkflowPerson[] = [...reviewers, ...approvers];
  const email = String(userEmail || "").toLowerCase();
  return people.some((person) => {
    const byId = String(person?.userId ?? person?.id ?? "") === String(userId);
    const byEmail = email && String(person?.email || "").toLowerCase() === email;
    return Boolean(byId || byEmail);
  });
}

type DocumentAccessRow = Pick<DocumentRow, "document_id" | "created_by" | "organization_id" | "approvers"> & {
  permission_type: DocumentPermissionRow["permission_type"] | null;
  perm_status: DocumentPermissionRow["status"];
  status: DocumentRow["status"] | null;
  department?: string | null;
};

/** Document edit by a non-admin, non-creator requires the user's department to match the document's department when set. */
export function isSameDepartmentForDocumentEdit(
  docDepartment: string | null | undefined,
  userDepartment: string | null | undefined
): boolean {
  const docDept = String(docDepartment || "").trim().toLowerCase();
  if (!docDept) return true;
  const userDept = String(userDepartment || "").trim().toLowerCase();
  return Boolean(userDept) && userDept === docDept;
}

/** Document statuses a Consultant may still see/work on: in-review only, never draft, approved, published or archived. */
export const CONSULTANT_VISIBLE_DOC_STATUSES = [
  "pending_review",
  "reviewed",
  "pending_approval",
  "pending_revision",
];

/** True when the document status still counts as in-review for a Consultant binding. */
export function isConsultantVisibleStatus(status: unknown): boolean {
  return CONSULTANT_VISIBLE_DOC_STATUSES.includes(String(status || "").toLowerCase());
}

/** Loads the active RBAC role keys of a user (union of every non-expired grant). */
async function loadActiveRoleKeys(userId: number | null | undefined, dbPool?: DatabaseExecutor | null): Promise<string[]> {
  if (!userId) return [];
  const rawPool = (dbPool as { raw?: { query: typeof databasePool.raw.query } } | null | undefined)?.raw || databasePool.raw;
  const { rows: activeGrants } = await rawPool.query(
    `SELECT DISTINCT r.role_key FROM user_roles ur
     JOIN roles r ON r.id = ur.role_id
     WHERE ur.user_id = $1 AND (ur.expires_at IS NULL OR ur.expires_at > NOW())`,
    [userId]
  );
  return activeGrants.map((row) => row.role_key);
}

export async function assertUserDocumentAccess(
  documentId: string,
  userId: number | null | undefined,
  dbPool?: DatabaseExecutor | null,
  requiredAction: AccessAction = "read"
): Promise<boolean> {
  if (!documentId || !userId) return false;
  const db = dbPool || databasePool;
  const isPool = !dbPool || dbPool === databasePool;

  const docSql = `SELECT d.document_id, d.created_by, d.organization_id, d.approvers, d.status, d.department,
            dp.permission_type, dp.status as perm_status
     FROM documents d
     LEFT JOIN documentpermissions dp ON d.document_id = dp.document_id AND dp.user_id = ? AND dp.status = 'active'
     WHERE d.document_id = ?`;
  const userSql = `SELECT id, role, email, organization_id, status, token_version, access_expires_at,
            temp_view_document_id, temp_view_expires_at, consultant_document_id, department
     FROM users WHERE id = ?`;

  type AccessUserRow = Pick<UserRow, "id" | "role" | "email" | "organization_id" | "status" | "token_version"> & {
    access_expires_at?: Date | null;
    temp_view_document_id?: string | null;
    temp_view_expires_at?: Date | string | null;
    consultant_document_id?: string | null;
    department?: string | null;
  };

  let docRows: DocumentAccessRow[];
  let userRows: AccessUserRow[];
  if (isPool) {
    [[docRows], [userRows]] = await Promise.all([
      db.execute<DocumentAccessRow[]>(docSql, [userId, documentId]),
      db.execute<AccessUserRow[]>(userSql, [userId]),
    ]);
  } else {
    [docRows] = await db.execute<DocumentAccessRow[]>(docSql, [userId, documentId]);
    if (docRows.length === 0) return false;
    [userRows] = await db.execute<AccessUserRow[]>(userSql, [userId]);
  }

  if (docRows.length === 0) return false;

  const user: Partial<AccessUserRow> = userRows[0] || {};
  // RBAC reads use the caller's raw pg pool if provided, otherwise the shared pool.
  const rawPool = (db as { raw?: typeof databasePool.raw } | null | undefined)?.raw || databasePool.raw;
  const access = await getEffectiveAccessCached(rawPool, {
    ...user,
    _preloadedAccessRow: userRows[0] ? user : undefined,
  });
  if (access.isSuperAdmin && requiredAction !== "delete") return true;
  // NOTE: the legacy admin bypass lives AFTER the scoped-role branches below, so a
  // Temporary View / Consultant user with legacy users.role = 'admin' is still restricted.

  // Scoped roles are checked before the legacy admin bypass below, so a scoped user
  // with legacy users.role = 'admin' is still restricted (role-union bypass).
  const activeRoleKeys = Array.isArray(access.roleKeys) ? access.roleKeys : await loadActiveRoleKeys(userId, db);

  // Never cross organizations. Tech Support is the deliberate exception: it is a
  // cross-org read-only support role, so its holders skip only this org gate
  // (every other rule below still applies to them).
  if (!activeRoleKeys.includes("tech_support") && user.organization_id && docRows[0].organization_id &&
      String(user.organization_id) !== String(docRows[0].organization_id)) {
    return false;
  }

  // Stale scoped bindings never grant access: a leftover document binding without
  // its active role denies that document outright, so an expired role cannot fall
  // through to document-permission rows below.
  if (!activeRoleKeys.includes("temporary_view") && user.temp_view_document_id &&
      String(user.temp_view_document_id) === String(documentId)) {
    return false;
  }
  if (!activeRoleKeys.includes("consultant") && user.consultant_document_id &&
      String(user.consultant_document_id) === String(documentId)) {
    return false;
  }

  // Temporary View (Auditor) users may READ ONLY published documents they were assigned
  // (primary binding or an extra admin-bound document), and only inside their access
  // window. Any other document, and any non-read action, is denied here.
  if (activeRoleKeys.includes("temporary_view")) {
    if (requiredAction !== "read") return false;
    if (String(docRows[0]?.status || "").toLowerCase() !== "published") return false;
    const expiresAt = user.temp_view_expires_at ? new Date(user.temp_view_expires_at).getTime() : NaN;
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return false;
    const primaryMatch = Boolean(user.temp_view_document_id) &&
      String(user.temp_view_document_id) === String(documentId);
    const extraMatch = docRows.some((row) => row.perm_status === "active");
    return primaryMatch || extraMatch;
  }

  // Consultant (external) users may view / comment / review / approve ONLY in-review
  // documents they were assigned (primary binding or an extra admin-bound document),
  // and only when ALSO invited through the document workflow by the Author: the admin
  // binding alone never grants access. They never edit, never touch other documents,
  // and lose view once the document leaves in-review.
  if (activeRoleKeys.includes("consultant")) {
    if (requiredAction !== "read" && requiredAction !== "comment" &&
        requiredAction !== "review" && requiredAction !== "approve") {
      return false;
    }
    if (!isConsultantVisibleStatus(docRows[0]?.status)) return false;
    const boundMatch = Boolean(user.consultant_document_id) &&
      String(user.consultant_document_id) === String(documentId);
    const invitedMatch = docRows.some((row) => row.perm_status === "active");
    if (!boundMatch && !invitedMatch) return false;
    return isListedInWorkflow(docRows[0]?.approvers ?? "{}", userId, user.email ?? null);
  }

  const isCreator = String(docRows[0].created_by) === String(userId);
  // Deleting / withdrawing requires strict ownership (no admin role bypass).
  if (requiredAction === "delete") {
    return isCreator;
  }

  // Legacy admin bypass: only reached when the user holds no scoped role above.
  if (user.role === "admin") return true;

  const hasActivePerm = docRows.some((row) => row.perm_status === "active");
  const userPerms = docRows.filter((row) => row.perm_status === "active").map((row) => row.permission_type);

  // Obsoleting honors creator, org_admin, and active non-tech-support roles.
  if (requiredAction === "obsolete") {
    if (activeRoleKeys.includes("super_admin") || activeRoleKeys.includes("org_admin") || isCreator) return true;
    return !activeRoleKeys.includes("tech_support");
  }

  if (requiredAction === "author_only") {
    if (isCreator || userPerms.includes("author")) return true;
    if (activeRoleKeys.includes("org_admin") || activeRoleKeys.includes("super_admin")) return true;
    return false;
  }

  const isAdmin =
    activeRoleKeys.includes("org_admin") ||
    activeRoleKeys.includes("super_admin") ||
    String(user.role || "").toLowerCase() === "admin";
  if (requiredAction === "edit" && !isCreator && !isAdmin) {
    if (!isSameDepartmentForDocumentEdit(docRows[0]?.department, user.department)) {
      return false;
    }
  }

  // A "viewer" grant only lets someone look: no editing, commenting, reviewing or any other action.
  const viewerOnly = hasActivePerm && userPerms.every((permission) => permission === "viewer")
    && !activeRoleKeys.includes("org_admin") && !activeRoleKeys.includes("super_admin");
  if (isCreator || (hasActivePerm && !(requiredAction !== "read" && viewerOnly))) return true;

  // Backward-compatibility fallback:
  // older workflow documents may have approvers JSON but missing permission rows.
  try {
    const approversRaw = docRows[0]?.approvers;
    if (!approversRaw) return false;
    return isListedInWorkflow(approversRaw, userId, user.email);
  } catch (e) {
    console.warn("assertUserDocumentAccess fallback parse error:", e);
    return false;
  }
}

export async function assertUserTemplateAccess(
  templateId: number | string,
  userId: number | null | undefined,
  dbPool?: DatabaseExecutor | null,
  requiredAction: AccessAction = "read"
): Promise<boolean> {
  if (!templateId || !userId) return false;
  const db = dbPool || databasePool;
  const isPool = !dbPool || dbPool === databasePool;

  type TplUserRow = Pick<UserRow, "id" | "organization_id" | "role" | "email" | "template_approver">;
  type TplRow = Pick<TemplateRow, "id" | "organization_id" | "created_by" | "template_approvers">;

  const userSql = "SELECT id, organization_id, role, email, template_approver FROM users WHERE id = ?";
  const tplSql = "SELECT id, organization_id, created_by, template_approvers FROM templates WHERE id = ?";

  let userRows: TplUserRow[];
  let templateRows: TplRow[];
  let templateRoleKeys: string[];

  if (isPool) {
    [[userRows], [templateRows], templateRoleKeys] = await Promise.all([
      db.execute<TplUserRow[]>(userSql, [userId]),
      db.execute<TplRow[]>(tplSql, [templateId]),
      loadActiveRoleKeys(userId, db),
    ]);
  } else {
    [userRows] = await db.execute<TplUserRow[]>(userSql, [userId]);
    if (userRows.length === 0) return false;
    [[templateRows], templateRoleKeys] = await Promise.all([
      db.execute<TplRow[]>(tplSql, [templateId]),
      loadActiveRoleKeys(userId, db),
    ]);
  }

  if (userRows.length === 0) return false;
  const user = userRows[0];

  if (templateRows.length === 0) return false;
  const template = templateRows[0];

  // Must belong to the same organization
  if (String(user.organization_id) !== String(template.organization_id)) {
    return false;
  }

  // Temporary View (Auditor) and Consultant users never see Templates (for example 'sss'): deny every template
  // action here, before the creator / workflow fallbacks below. A platform super admin holding such a role keeps
  // access through the explicit bypass.
  if (!templateRoleKeys.includes("super_admin") &&
      (templateRoleKeys.includes("temporary_view") || templateRoleKeys.includes("consultant"))) {
    return false;
  }

  const isCreator = String(template.created_by) === String(userId);
  const isAdmin = user.role === "admin";

  if (requiredAction === "obsolete") {
    return !templateRoleKeys.includes("tech_support") || templateRoleKeys.includes("super_admin");
  }

  if (requiredAction === "delete") {
    return isCreator;
  }

  if (requiredAction === "write" || requiredAction === "edit" || requiredAction === "comment") {
    if (isCreator || isAdmin) return true;
    if (requiredAction === "edit" || requiredAction === "comment") {
      // Editing the template itself (task 3): admins, the creator and people listed in its workflow only.
      // The template-approver privilege alone no longer opens every template for editing.
      if (templateRoleKeys.includes("super_admin") || templateRoleKeys.includes("org_admin")) return true;
    } else if (user.template_approver === "yes") {
      // Other write actions (status changes, approvals ...) keep the template-approver privilege.
      return true;
    }
    // ... and so may anyone listed in the template's workflow.
    try {
      if (template.template_approvers) {
        return isListedInWorkflow(template.template_approvers, userId, user.email);
      }
    } catch (e) {
      console.warn("assertUserTemplateAccess workflow parse error:", e);
    }
    return false;
  }

  // Default 'read' access is permitted for any user in the same organization
  return true;
}

/** Result of an attachment check. `notFound` lets the route answer 404 instead of 403. */
export interface AttachmentAccessResult {
  notFound: boolean;
  allowed: boolean;
  attachment: AttachmentRow | null;
}

export async function assertUserAttachmentAccess(
  attachmentId: number | string,
  userId: number | null | undefined,
  dbPool?: DatabaseExecutor | null,
  requiredAction: AccessAction = "read"
): Promise<AttachmentAccessResult> {
  if (!attachmentId || !userId) return { notFound: false, allowed: false, attachment: null };
  const db = dbPool || databasePool;

  const [rows] = await db.execute<AttachmentRow[]>("SELECT * FROM attachments WHERE id = ?", [attachmentId]);
  if (rows.length === 0) return { notFound: true, allowed: false, attachment: null };
  const attachment = rows[0];

  const [userRows] = await db.execute<Pick<UserRow, "id" | "organization_id" | "role">[]>(
    "SELECT id, organization_id, role FROM users WHERE id = ?",
    [userId]
  );
  if (userRows.length === 0) return { notFound: false, allowed: false, attachment: null };
  const user = userRows[0];

  const isAdmin = user.role === "admin";
  const isUploader = String(attachment.uploaded_by) === String(userId);

  if (isAdmin) {
    return { notFound: false, allowed: true, attachment };
  }

  // Temporary uploads (not yet attached to anything) belong to the uploader only.
  if (attachment.association_type === "temp") {
    return { notFound: false, allowed: isUploader, attachment };
  }

  if (attachment.association_type === "document") {
    if (requiredAction === "delete") {
      // Allow uploader, or anyone with write/delete access to the document
      const canManageDocument = (await assertUserDocumentAccess(attachment.association_id, userId, db, "write")) ||
                                (await assertUserDocumentAccess(attachment.association_id, userId, db, "delete"));
      return { notFound: false, allowed: isUploader || canManageDocument, attachment };
    }
    const hasDocumentAccess = await assertUserDocumentAccess(attachment.association_id, userId, db, "read");
    return { notFound: false, allowed: hasDocumentAccess, attachment };
  }

  if (attachment.association_type === "template") {
    if (requiredAction === "delete") {
      // Allow uploader, or anyone with write/delete access to the template
      const canManageTemplate = (await assertUserTemplateAccess(attachment.association_id, userId, db, "write")) ||
                                (await assertUserTemplateAccess(attachment.association_id, userId, db, "delete"));
      return { notFound: false, allowed: isUploader || canManageTemplate, attachment };
    }
    const hasTemplateAccess = await assertUserTemplateAccess(attachment.association_id, userId, db, "read");
    return { notFound: false, allowed: hasTemplateAccess, attachment };
  }

  return { notFound: false, allowed: false, attachment };
}

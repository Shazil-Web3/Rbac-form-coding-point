// RBAC part of "add / edit team member" (auth/organizationRoutes.ts): the roles table is the source of truth for what a
// member may do, while users.role keeps a legacy display role. This file holds the helpers both routes share:
//   - which legacy role an RBAC role maps to,
//   - validation of the Temporary View fields (approved document + 1h/4h window + any number of extra hours),
//   - validation of the Consultant binding (one in-review document of the same organization),
//   - replacing a user's user_roles row.
// These queries are plain Postgres, so they use the raw pg pool (`pool.raw`), which returns `{ rows }`.
import { clearEffectiveAccessCache } from "../access/accessControl";
import type { DatabasePool } from "../types/databasePool";

/** Legacy users.role value kept for display when a member is given an RBAC role. Custom roles fall back to "viewer". */
export const LEGACY_ROLE_BY_RBAC_ROLE_KEY: Record<string, string> = {
  org_admin: "admin",
  author: "author",
  review_approval: "reviewer",
  project_manager: "project_manager",
  people_manager: "viewer",
  view_only: "viewer",
  temporary_view: "viewer",
  consultant: "viewer",
  trainer: "viewer",
  student: "viewer",
  tech_support: "viewer",
};

/** A validation failure that the route turns into an HTTP error response. */
export class MemberAssignmentError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/** Sanity limit only (one year in hours); admins pick the access time themselves. */
export const MAX_TEMP_VIEW_HOURS = 24 * 365;

export interface TempViewAssignment {
  /** Whole access window in hours (1h or 4h plus the extra hours). */
  totalHours: number;
  extraHours: number;
  approvedDocumentId: string;
  /** Extra published documents bound through document-permission rows (the UI multi-doc picker). */
  extraDocumentIds: string[];
}

/** Published-document check shared by the primary binding and every extra bound document. */
async function assertPublishedOrgDoc(
  pool: DatabasePool,
  documentId: string,
  orgId: number | string
): Promise<void> {
  const { rows } = await pool.raw.query(
    `SELECT document_id FROM documents WHERE document_id = $1 AND status = 'published' AND organization_id = $2`,
    [documentId, orgId]
  );
  if (rows.length !== 1) {
    throw new MemberAssignmentError("The selected document is not a published document in this organization");
  }
}

/**
 * Checks the Temporary View fields. Returns null for every other role. Throws MemberAssignmentError when a field
 * is missing or wrong (and when Temporary View fields are sent for a role that is not Temporary View).
 * Accepts one primary document plus extra published documents from the UI multi-doc picker.
 */
export async function resolveTempViewAssignment(
  pool: DatabasePool,
  input: { roleKey?: string; expiresIn?: string; extraHours?: unknown; approvedDocumentId?: string; approvedDocumentIds?: unknown; orgId: number | string }
): Promise<TempViewAssignment | null> {
  const { roleKey, expiresIn, extraHours, approvedDocumentId, approvedDocumentIds, orgId } = input;

  if (roleKey !== "temporary_view") {
    if (expiresIn || (extraHours !== undefined && extraHours !== null && extraHours !== "") || approvedDocumentId ||
        (approvedDocumentIds !== undefined && approvedDocumentIds !== null && (!Array.isArray(approvedDocumentIds) || approvedDocumentIds.length > 0))) {
      throw new MemberAssignmentError("Temporary view fields are only valid for temporary view access");
    }
    return null;
  }
  if (expiresIn !== "1h" && expiresIn !== "4h") {
    throw new MemberAssignmentError("Temporary view access must expire after 1h or 4h");
  }
  const extra = extraHours === undefined || extraHours === null || extraHours === "" ? 0 : Number(extraHours);
  // The admin chooses the access time freely (client, meeting of 2026-11-17: "admin gives the time as he wishes").
  // No 8h cap any more. Only sanity limits remain: a whole number of hours, and at most one year so that the
  // value stays a sensible interval.
  if (!Number.isInteger(extra) || extra < 0) {
    throw new MemberAssignmentError("Additional view hours must be a whole number of hours (0 or more)");
  }
  const base = expiresIn === "1h" ? 1 : 4;
  if (base + extra > MAX_TEMP_VIEW_HOURS) {
    throw new MemberAssignmentError(`Temporary view access cannot be longer than ${MAX_TEMP_VIEW_HOURS} hours (one year)`);
  }
  const picked = [approvedDocumentId, ...(Array.isArray(approvedDocumentIds) ? approvedDocumentIds : [])]
    .filter((id): id is string => typeof id === "string" && id !== "");
  const [primary, ...rest] = [...new Set(picked)];
  if (!primary) {
    throw new MemberAssignmentError("Select the published document this temporary user may view");
  }
  await assertPublishedOrgDoc(pool, primary, orgId);
  for (const docId of rest) {
    await assertPublishedOrgDoc(pool, docId, orgId);
  }
  return { totalHours: base + extra, extraHours: extra, approvedDocumentId: primary, extraDocumentIds: rest };
}

/**
 * Gives a user exactly one RBAC role: removes the old user_roles rows and inserts the new one. For Temporary View the
 * access expires after `tempAssignment.totalHours` (chosen by the admin); the primary document and hours are stored on
 * the user row while extra documents sync as permission rows. For Consultant the primary bound in-review document is
 * stored on the user row with extras synced the same way. Any other role clears both bindings.
 */
export async function replaceUserRbacRole(
  pool: DatabasePool,
  userId: number | string,
  roleId: number,
  tempAssignment: TempViewAssignment | null,
  consultantAssignment?: ConsultantAssignment | null,
  assignedBy?: number | string | null
): Promise<void> {
  // totalHours is a validated integer (1-8), so it is safe to put into the SQL text.
  const expiresExpression = tempAssignment ? `NOW() + make_interval(hours => ${Number(tempAssignment.totalHours)})` : "NULL";

  await pool.raw.query("DELETE FROM user_roles WHERE user_id = $1", [userId]);
  await pool.raw.query(`INSERT INTO user_roles (user_id, role_id, expires_at) VALUES ($1, $2, ${expiresExpression})`, [userId, roleId]);
  clearEffectiveAccessCache(); // the new role must apply on the user's next request, not after the cache expires

  if (tempAssignment) {
    await pool.raw.query(
      `UPDATE users
       SET access_expires_at = ${expiresExpression},
           temp_view_document_id = $1,
           temp_view_extra_hours = $2,
           temp_view_expires_at = ${expiresExpression},
           consultant_document_id = NULL
       WHERE id = $3`,
      [tempAssignment.approvedDocumentId, tempAssignment.extraHours, userId]
    );
    await syncExtraDocBindings(pool, userId,
      [tempAssignment.approvedDocumentId, ...tempAssignment.extraDocumentIds],
      tempAssignment.extraDocumentIds, assignedBy ?? null);
  } else if (consultantAssignment !== undefined && consultantAssignment !== null) {
    // A Consultant ends on approval only: clear any Temporary View expiry window left
    // over from a conversion, so a stale access_expires_at can never cut the binding short.
    await pool.raw.query(
      `UPDATE users
       SET consultant_document_id = $1, access_expires_at = NULL
       WHERE id = $2`,
      [consultantAssignment.consultantDocumentId, userId]
    );
    await clearTempViewFields(pool, userId);
    await syncExtraDocBindings(pool, userId,
      [consultantAssignment.consultantDocumentId, ...consultantAssignment.extraDocumentIds],
      consultantAssignment.extraDocumentIds, assignedBy ?? null);
  } else {
    await clearTempViewFields(pool, userId);
    await clearConsultantFields(pool, userId);
    // Leaving a scoped role revokes its admin-bound extra documents. Only
    // 'viewer' rows are removed here: that type is created exclusively by the
    // scoped binding sync, while reviewer/approver rows belong to Authors.
    await pool.raw.query(
      "DELETE FROM documentpermissions WHERE user_id = $1 AND permission_type = 'viewer'",
      [userId]
    );
  }
}

/** Removes the Temporary View window from a user row. */
export async function clearTempViewFields(
  pool: DatabasePool,
  userId: number | string,
  keepAccessExpiry = false
): Promise<void> {
  await pool.raw.query(
    keepAccessExpiry
      ? `UPDATE users
         SET temp_view_document_id = NULL, temp_view_extra_hours = NULL, temp_view_expires_at = NULL
         WHERE id = $1`
      : `UPDATE users
         SET access_expires_at = NULL, temp_view_document_id = NULL, temp_view_extra_hours = NULL, temp_view_expires_at = NULL
         WHERE id = $1`,
    [userId]
  );
}

/** Removes the Consultant document binding from a user row. */
export async function clearConsultantFields(pool: DatabasePool, userId: number | string): Promise<void> {
  await pool.raw.query(
    `UPDATE users
     SET consultant_document_id = NULL
     WHERE id = $1`,
    [userId]
  );
}

/** Statuses in which a document counts as in-review for a Consultant binding: never draft, approved, published or archived. */
export const CONSULTANT_VISIBLE_STATUSES = [
  "pending_review",
  "reviewed",
  "pending_approval",
  "pending_revision",
];

export interface ConsultantAssignment {
  consultantDocumentId: string;
  /** Extra in-review documents bound through document-permission rows (the UI multi-doc picker). */
  extraDocumentIds: string[];
}

/**
 * Checks the Consultant binding: the role needs at least one in-review document
 * of the same organization. Returns the primary binding plus extras, or null for
 * any other role (and throws when Consultant fields are sent for another role).
 */
export async function resolveConsultantAssignment(
  pool: DatabasePool,
  input: { roleKey?: string; consultantDocumentId?: unknown; consultantDocumentIds?: unknown; orgId: number | string }
): Promise<ConsultantAssignment | null> {
  const { roleKey, consultantDocumentId, consultantDocumentIds, orgId } = input;

  if (roleKey !== "consultant") {
    if (consultantDocumentId !== undefined && consultantDocumentId !== null && consultantDocumentId !== "") {
      throw new MemberAssignmentError("Consultant document binding is only valid for consultant access");
    }
    if (consultantDocumentIds !== undefined && consultantDocumentIds !== null &&
        (!Array.isArray(consultantDocumentIds) || consultantDocumentIds.length > 0)) {
      throw new MemberAssignmentError("Consultant document binding is only valid for consultant access");
    }
    return null;
  }
  const picked = [consultantDocumentId, ...(Array.isArray(consultantDocumentIds) ? consultantDocumentIds : [])]
    .filter((id): id is string => typeof id === "string" && id !== "");
  const [primary, ...rest] = [...new Set(picked)];
  if (!primary) {
    throw new MemberAssignmentError("Select the in-review document this consultant may work on");
  }
  for (const docId of [primary, ...rest]) {
    const { rows } = await pool.raw.query(
      `SELECT document_id, status FROM documents WHERE document_id = $1 AND organization_id = $2`,
      [docId, orgId]
    );
    if (rows.length !== 1) {
      throw new MemberAssignmentError("The selected document is not a document in this organization");
    }
    const status = String(rows[0]?.status || "").toLowerCase();
    if (!CONSULTANT_VISIBLE_STATUSES.includes(status)) {
      throw new MemberAssignmentError("A consultant can only be bound to an in-review document");
    }
  }
  return { consultantDocumentId: primary, extraDocumentIds: rest };
}

/**
 * Syncs the admin-bound documents of a Temporary View / Consultant user.
 * `keepDocIds` is the full new set (primary binding plus UI-picked extras):
 * every other non-author permission row of the user is deactivated, so a
 * removed admin binding stops granting access even when the Author workflow
 * still lists the user (re-listing later reactivates through the workflow
 * sync). 'viewer' rows are only ever created here; other types are the
 * Author's data and are only toggled by status, never deleted.
 */
export async function syncExtraDocBindings(
  pool: DatabasePool,
  userId: number | string,
  keepDocIds: string[],
  extraDocIds: string[],
  assignedBy: number | string | null
): Promise<void> {
  const keep = [...new Set(keepDocIds.filter((id) => typeof id === "string" && id !== ""))];
  const extras = [...new Set(extraDocIds.filter((id) => typeof id === "string" && id !== ""))];
  if (keep.length === 0) {
    await pool.raw.query(
      "UPDATE documentpermissions SET status = 'inactive' WHERE user_id = $1 AND permission_type != 'author'",
      [userId]
    );
  } else {
    const placeholders = keep.map((_, index) => `$${index + 2}`).join(", ");
    await pool.raw.query(
      `UPDATE documentpermissions SET status = 'inactive'
       WHERE user_id = $1 AND permission_type != 'author' AND document_id NOT IN (${placeholders})`,
      [userId, ...keep]
    );
  }
  for (const docId of extras) {
    await pool.raw.query(
      `INSERT INTO documentpermissions (document_id, user_id, permission_type, assigned_by, status)
       VALUES ($1, $2, 'viewer', $3, 'active')
       ON CONFLICT (document_id, user_id)
       DO UPDATE SET assigned_by = EXCLUDED.assigned_by, status = 'active'`,
      [docId, userId, assignedBy]
    );
  }
}

/**
 * Guards the POST /api/rbac/users/:userId/roles assign path. The system role can
 * never be assigned; Super Admin and Tech Support can only be assigned by a Super Admin.
 */
export function assertRbacAssignmentAllowed(
  role: { role_key: string; name?: string },
  actor: { isSuperAdmin?: boolean } | undefined
): void {
  if (role.role_key === "system") {
    throw new MemberAssignmentError("The system role cannot be assigned to any user", 403);
  }
  if (role.role_key === "super_admin" && !actor?.isSuperAdmin) {
    throw new MemberAssignmentError(`Only a Super Admin can assign the ${role.name || role.role_key} role`, 403);
  }
  if (role.role_key === "tech_support" && !actor?.isSuperAdmin) {
    throw new MemberAssignmentError("Only a Super Admin can assign the Tech Support role", 403);
  }
}

/**
 * Org isolation for member administration: an Admin only ever touches members of
 * their own organization (a Honda admin never sees or edits Volvo members).
 * Super Admins operate across orgs.
 */
export function assertSameOrgOrSuperAdmin(
  callerOrgId: unknown,
  targetOrgId: unknown,
  isSuperAdmin?: boolean
): void {
  if (isSuperAdmin) return;
  if (callerOrgId === null || callerOrgId === undefined) return;
  if (String(targetOrgId) !== String(callerOrgId)) {
    throw new MemberAssignmentError("Access denied: organization mismatch", 403);
  }
}

/**
 * Validates the RBAC role an inviter picked for an invitation. Returns the role key and the legacy `users.role` value
 * to store next to it, or null when no `roleKey` was sent (the invitation then works exactly as before, legacy role only).
 * Throws MemberAssignmentError when the role is unknown or the inviter may not hand it out.
 */
export async function resolveInviteRbacRole(
  pool: DatabasePool,
  inviter: { isSuperAdmin?: boolean } | undefined,
  roleKey: unknown
): Promise<{ roleKey: string; legacyRole: string } | null> {
  if (roleKey === undefined || roleKey === null || roleKey === "") return null;
  if (typeof roleKey !== "string") throw new MemberAssignmentError("Invalid RBAC role");
  // The system role can never be assigned to any user through any path.
  if (roleKey === "system") throw new MemberAssignmentError("The system role cannot be assigned to any user", 403);
  if (roleKey === "super_admin") throw new MemberAssignmentError("Super Admin cannot be assigned from Account Management", 403);
  if (roleKey === "org_admin" && !inviter?.isSuperAdmin) {
    throw new MemberAssignmentError("Only a platform super admin can invite an organization admin", 403);
  }
  // Temporary View needs an approved document and a time window, which an invitation cannot carry.
  if (roleKey === "temporary_view") {
    throw new MemberAssignmentError("Temporary View cannot be given through an invitation; add the member directly instead");
  }
  // A Consultant needs a bound in-review document, which an invitation cannot carry.
  if (roleKey === "consultant") {
    throw new MemberAssignmentError("Consultant cannot be given through an invitation; add the member directly instead");
  }
  // Tech Support is assigned with a time-boxed grant through the RBAC Dashboard, not through invitations.
  if (roleKey === "tech_support") {
    throw new MemberAssignmentError("Tech Support is assigned with a time-boxed grant through the RBAC Dashboard, not through invitations", 403);
  }
  const { rows } = await pool.raw.query("SELECT role_key FROM roles WHERE role_key = $1", [roleKey]);
  if (rows.length !== 1) throw new MemberAssignmentError("The selected RBAC role is unavailable");
  return { roleKey, legacyRole: LEGACY_ROLE_BY_RBAC_ROLE_KEY[roleKey] || "viewer" };
}

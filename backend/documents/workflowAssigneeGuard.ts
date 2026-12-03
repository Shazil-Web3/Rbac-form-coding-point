import type { DatabasePool } from "../types/databasePool";

export interface WorkflowAssigneeRecord {
  id: number | string;
  email?: string | null;
  consultant_document_id?: string | null;
  is_auditor?: boolean;
  is_consultant?: boolean;
  bound_document_ids?: string[];
}

export interface AssigneeValidationResult {
  allowed: boolean;
  error?: string;
}

export function extractWorkflowAssigneeRefs(workflowData: unknown): Array<{ id?: string; email?: string }> {
  if (!workflowData) return [];
  let parsed: any = workflowData;
  if (typeof workflowData === "string") {
    try {
      parsed = JSON.parse(workflowData);
    } catch {
      return [];
    }
  }
  const list: any[] = Array.isArray(parsed)
    ? parsed
    : [
        ...(Array.isArray(parsed?.reviewers) ? parsed.reviewers : []),
        ...(Array.isArray(parsed?.approvers) ? parsed.approvers : []),
      ];

  const refs: Array<{ id?: string; email?: string }> = [];
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const rawId = entry.userId ?? entry.id;
    const id = rawId !== undefined && rawId !== null && String(rawId).trim() !== "" ? String(rawId).trim() : undefined;
    const email = typeof entry.email === "string" && entry.email.trim() !== "" ? entry.email.trim().toLowerCase() : undefined;
    if (id || email) refs.push({ id, email });
  }
  return refs;
}

export function validateWorkflowAssigneeRecords(
  refs: Array<{ id?: string; email?: string }>,
  documentId: string | number | null | undefined,
  recordsById: Map<string, WorkflowAssigneeRecord>,
  recordsByEmail: Map<string, WorkflowAssigneeRecord>
): AssigneeValidationResult {
  const targetDocId = documentId !== undefined && documentId !== null && String(documentId).trim() !== ""
    ? String(documentId).trim()
    : null;

  for (const ref of refs) {
    const user = (ref.id ? recordsById.get(ref.id) : undefined) || (ref.email ? recordsByEmail.get(ref.email) : undefined);
    if (!user) continue;

    if (user.is_auditor) {
      return {
        allowed: false,
        error: "Auditors cannot be assigned as document reviewers or approvers.",
      };
    }

    if (user.is_consultant) {
      const boundPrimary = user.consultant_document_id ? String(user.consultant_document_id).trim() : "";
      const boundExtras = Array.isArray(user.bound_document_ids)
        ? user.bound_document_ids.map((d) => String(d).trim())
        : [];
      const isBoundToThisDoc =
        targetDocId !== null && (boundPrimary === targetDocId || boundExtras.includes(targetDocId));
      if (!isBoundToThisDoc) {
        return {
          allowed: false,
          error: "Consultant is not invited to this document by an Admin.",
        };
      }
    }
  }

  return { allowed: true };
}

export async function validateDocumentWorkflowAssignees(
  pool: DatabasePool,
  workflowData: unknown,
  documentId: string | number | null | undefined
): Promise<AssigneeValidationResult> {
  const refs = extractWorkflowAssigneeRefs(workflowData);
  if (refs.length === 0) return { allowed: true };

  const ids = Array.from(new Set(refs.map((r) => r.id).filter((id): id is string => Boolean(id && /^\d+$/.test(id))))).map(
    (id) => Number(id)
  );
  const emails = Array.from(new Set(refs.map((r) => r.email).filter((e): e is string => Boolean(e))));
  if (ids.length === 0 && emails.length === 0) return { allowed: true };

  const conditions: string[] = [];
  const params: any[] = [];
  if (ids.length > 0) {
    params.push(ids);
    conditions.push(`u.id = ANY($${params.length}::int[])`);
  }
  if (emails.length > 0) {
    params.push(emails);
    conditions.push(`LOWER(u.email) = ANY($${params.length}::text[])`);
  }

  const { rows } = await pool.raw.query(
    `SELECT u.id, u.email, u.consultant_document_id,
            EXISTS (
              SELECT 1 FROM user_roles ur
              JOIN roles r ON r.id = ur.role_id
              WHERE ur.user_id = u.id AND r.role_key = 'temporary_view'
                AND (ur.expires_at IS NULL OR ur.expires_at > NOW())
            ) AS is_auditor,
            EXISTS (
              SELECT 1 FROM user_roles ur
              JOIN roles r ON r.id = ur.role_id
              WHERE ur.user_id = u.id AND r.role_key = 'consultant'
                AND (ur.expires_at IS NULL OR ur.expires_at > NOW())
            ) AS is_consultant,
            ARRAY(
              SELECT DISTINCT dp.document_id
              FROM documentpermissions dp
              WHERE dp.user_id = u.id AND dp.status = 'active'
            ) AS bound_document_ids
     FROM users u
     WHERE ${conditions.join(" OR ")}`,
    params
  );

  const byId = new Map<string, WorkflowAssigneeRecord>();
  const byEmail = new Map<string, WorkflowAssigneeRecord>();
  for (const row of rows as WorkflowAssigneeRecord[]) {
    byId.set(String(row.id), row);
    if (row.email) byEmail.set(String(row.email).trim().toLowerCase(), row);
  }

  return validateWorkflowAssigneeRecords(refs, documentId, byId, byEmail);
}

/**
 * Writes one DOCUMENT_STATUS_CHANGED audit row (old and new status, title) when a document's status really changed.
 * Every route that changes a document's status calls this, so Approval / Approved / Published / Archived /
 * Obsolete show up in the Audit Trail whichever route the change came through.
 * Throws on audit failure so a failed audit fails the action (callers run it before responding).
 */
import type { Request } from "express";
import type { DatabaseExecutor } from "../types/databasePool";
import type { AuditEvent } from "../config/auditEventLogger";

type LogFn = (db: DatabaseExecutor, event: AuditEvent, throwOnError?: boolean) => Promise<void>;

export async function logDocumentStatusChange(
  logAuditEvent: LogFn | undefined,
  db: DatabaseExecutor,
  req: Request,
  documentId: string,
  oldStatus: string | null | undefined,
  newStatus: string | null | undefined
): Promise<void> {
  if (!logAuditEvent || !newStatus) return;
  if (String(oldStatus || "").toLowerCase() === String(newStatus).toLowerCase()) return;
  const [rows] = await db.execute<{ organization_id: number; title: string; document_number: string | null; version: number | string | null }[]>(
    "SELECT organization_id, title, document_number, version FROM documents WHERE document_id = ?",
    [documentId]
  );
  // Distinct audit actions per transition; unlisted transitions keep the generic
  // status action with the same columns and details shape as before.
  const lowerOld = String(oldStatus || "").toLowerCase();
  const lowerNew = String(newStatus).toLowerCase();
  let actionType = "DOCUMENT_STATUS_CHANGED";
  if (lowerNew === "published") {
    actionType = "DOCUMENT_PUBLISHED";
  } else if (lowerNew === "pending_approval" && lowerOld !== "pending_approval") {
    actionType = "DOCUMENT_SENT_FOR_APPROVAL";
  } else if (lowerNew === "draft" && (lowerOld === "approved" || lowerOld === "pending_approval")) {
    actionType = "DOCUMENT_UNSUBMITTED";
  } else if (lowerOld === "published" && ["archive_draft", "pending_archive_review", "pending_archive_approval", "archived"].includes(lowerNew)) {
    actionType = "DOCUMENT_ARCHIVING";
  }
  const title = rows?.[0]?.title ?? null;
  const version = rows?.[0]?.version ?? null;
  const documentNumber = rows?.[0]?.document_number;
  // Intentionally NOT swallowed: a failed audit must fail the action.
  await logAuditEvent(db, {
    orgId: rows?.[0]?.organization_id || req.user?.organization_id || req.user?.orgId || 1,
    actionType,
    resourceType: "document",
    resourceId: documentId,
    documentId,
    beforeStatus: oldStatus || null,
    afterStatus: newStatus,
    recordTitle: title,
    recordVersion: version,
    details: actionType === "DOCUMENT_STATUS_CHANGED"
      ? { oldStatus: oldStatus || null, newStatus, title, version, ...(documentNumber ? { documentNumber } : {}) }
      : { title, version, ...(documentNumber ? { documentNumber } : {}) },
    req,
  });
}

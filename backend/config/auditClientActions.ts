/**
 * The Audit Trail only shows the actions the client asked for (video 3). This file holds that locked list and the
 * rule that maps a stored audit row (action_type + details) to one of them. Rows that map to nothing (number rule
 * updates, site created, ...) are still stored but are not shown.
 */

export const CLIENT_AUDIT_ACTIONS = [
  { key: "APPROVAL", label: "Approval" },
  { key: "APPROVED", label: "Approved" },
  { key: "PUBLISHED", label: "Published" },
  { key: "ARCHIVED", label: "Archived" },
  { key: "OBSOLETE", label: "Obsolete" },
  { key: "ACCESS", label: "Access" },
  { key: "LOGIN_SUCCESS", label: "Login Success" },
  { key: "LOGIN_FAILED", label: "Login Failed" },
  { key: "PERMISSION_DENIED", label: "Permission Denied" },
  { key: "ROLE_CHANGED", label: "Role Changed" },
  { key: "COPY", label: "Copy" },
  { key: "PRINTED", label: "Printed" },
  { key: "DOWNLOADED_PDF", label: "Downloaded PDF" },
  { key: "FILE_DOWNLOADED", label: "Downloaded" },
  { key: "FILE_VIEWED", label: "Viewed" },
  { key: "FILE_UPLOADED", label: "Uploaded" },
] as const;

export type ClientAuditAction = (typeof CLIENT_AUDIT_ACTIONS)[number]["key"];

/** Actions the browser may report itself (printing, copying, PDF download, opening a document). */
export const CLIENT_REPORTED_ACTIONS: ClientAuditAction[] = ["COPY", "PRINTED", "DOWNLOADED_PDF", "ACCESS"];

function parseDetails(details: unknown): Record<string, unknown> {
  if (!details) return {};
  if (typeof details === "object") return details as Record<string, unknown>;
  try {
    const parsed = JSON.parse(String(details));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function actionFromStatus(status: unknown): ClientAuditAction | null {
  switch (String(status || "").toLowerCase()) {
    case "pending_approval":
    case "pending_archive_approval":
      return "APPROVAL";
    case "approved":
      return "APPROVED";
    case "published":
    case "active":
      return "PUBLISHED";
    case "archived":
      return "ARCHIVED";
    // Starting the archive flow is the client's "Obsoleting Document" step.
    case "archive_draft":
      return "OBSOLETE";
    default:
      return null;
  }
}

/** Returns the client's action for a stored audit row, or null when the row must not be shown. */
export function clientActionOf(actionType: string | null | undefined, details?: unknown): ClientAuditAction | null {
  const type = String(actionType || "").toUpperCase();
  switch (type) {
    case "DOCUMENT_STATUS_CHANGED":
    case "TEMPLATE_STATUS_CHANGED":
      {
        // Documents log newStatus; the template status route logs plain status.
        const d = parseDetails(details);
        return actionFromStatus(d.newStatus ?? d.status);
      }
    case "DOCUMENT_APPROVED":
    case "TEMPLATE_APPROVED":
      return "APPROVED";
    // Template lifecycle: sent-for-approval, unsubmit and reject wear the existing Approval badge.
    case "TEMPLATE_SENT_FOR_APPROVAL":
    case "TEMPLATE_UNSUBMITTED":
    case "TEMPLATE_REJECTED":
    case "DOCUMENT_SENT_FOR_APPROVAL":
    case "DOCUMENT_UNSUBMITTED":
    case "DOCUMENT_REJECTED":
      return "APPROVAL";
    // Archiving rows wear the existing Archived badge.
    case "TEMPLATE_ARCHIVING":
    case "DOCUMENT_ARCHIVING":
      return "ARCHIVED";
    case "DOCUMENT_PUBLISHED":
    case "TEMPLATE_PUBLISHED":
    case "DOCUMENT_GROUP_PUBLISHED":
      return "PUBLISHED";
    // Delete in the Hub is an archive (the item moves to the Archived tab).
    case "DOCUMENT_DELETED":
    case "TEMPLATE_DELETED":
      return "ARCHIVED";
    case "USER_LOGIN":
    case "LOGIN_SUCCESS":
      return "LOGIN_SUCCESS";
    case "LOGIN_FAILED":
      return "LOGIN_FAILED";
    case "PERMISSION_DENIED":
      return "PERMISSION_DENIED";
    case "RBAC_ROLE_ASSIGNED":
    case "USER_ROLE_CHANGED":
      return "ROLE_CHANGED";
    case "COPY":
    case "COPIED":
      return "COPY";
    case "PRINTED":
    case "PRINT":
      return "PRINTED";
    case "DOWNLOADED_PDF":
    case "FILE_DOWNLOADED":
    case "FILE_VIEWED":
    case "FILE_UPLOADED":
    case "ACCESS":
      return type;
    default:
      return null;
  }
}

/** The steps of a document's life, in the order the client wants to walk them backwards. */
export const LIFECYCLE_STEPS = ["Created", "Sent for Review", "Reviewed", "Sent for Approval", "Approved", "Published"] as const;
export type LifecycleStep = (typeof LIFECYCLE_STEPS)[number] | "Rejected" | "Archived" | "Obsolete";

/** Maps a stored audit row to a lifecycle step, or null when the row is not part of the document's life. */
export function lifecycleStepOf(actionType: string | null | undefined, details?: unknown): LifecycleStep | null {
  const type = String(actionType || "").toUpperCase();
  const d = parseDetails(details);
  switch (type) {
    case "DOCUMENT_CREATED":
      return "Created";
    case "DOCUMENT_REVIEWED":
      return "Reviewed";
    case "DOCUMENT_APPROVED":
      return "Approved";
    case "DOCUMENT_REJECTED":
      return "Rejected";
    case "DOCUMENT_GROUP_PUBLISHED":
    case "DOCUMENT_PUBLISHED":
      return "Published";
    case "DOCUMENT_SENT_FOR_APPROVAL":
      return "Sent for Approval";
    // The archive flow keeps the step the old generic row showed.
    case "DOCUMENT_ARCHIVING":
      return "Obsolete";
    case "DOCUMENT_STATUS_CHANGED":
      switch (String(d.newStatus ?? d.status ?? "").toLowerCase()) {
        case "pending_review":
          return "Sent for Review";
        case "reviewed":
          return "Reviewed";
        case "pending_approval":
          return "Sent for Approval";
        case "approved":
          return "Approved";
        case "published":
        case "active":
          return "Published";
        case "archived":
          return "Archived";
        case "archive_draft":
          return "Obsolete";
        default:
          return null;
      }
    default:
      return null;
  }
}

/**
 * Walks a document's history backwards: Published needs Approved, Approved needs Sent for Approval, and so on.
 * A document that is published with no approval at all is a FAIL (the client's "Gap Draft -> Published" rule).
 */
export function checkLifecycleSequence(steps: string[]): { ok: boolean; missing: string[] } {
  const seen = new Set(steps);
  const last = [...LIFECYCLE_STEPS].reverse().find((step) => seen.has(step));
  if (!last) return { ok: true, missing: [] };
  const upTo = LIFECYCLE_STEPS.indexOf(last);
  const missing = LIFECYCLE_STEPS.slice(0, upTo).filter((step) => !seen.has(step));
  return { ok: missing.length === 0, missing: [...missing] };
}

/**
 * Server-side lock for finished items (client: "locked in the front AND in the back").
 *
 * Published and archived documents / templates cannot have their content or comments changed, even with a direct
 * API or socket call. A request that moves the item to another status is a workflow action (Archive, Revise ...) and
 * is left to the status transition guard. The archive flow itself (archive_draft ... pending_archive_approval) is not
 * locked: its screen saves content and reviewers comment there.
 */

export const CONTENT_LOCKED_STATUSES = ["published", "active", "revised", "archived", "old"];
/** Notes and impact comments stay open on published items and close once the item is archived. */
export const ARCHIVED_STATUSES = ["archived", "old"];

// Once archived, nothing about the item changes any more: not its notes, people or tasks either.
const ARCHIVED_ONLY_FIELDS = ["notes", "approvers", "template_approvers", "required_approvers", "department", "tasks", "description", "tempAttachments"];
const CONTENT_FIELDS = ["title", "name", "content", "elements", "comments", "suggestedEdits", "headerHTML", "footerHTML", "impact", "template_id", "pagesState"];

const normalize = (status: unknown) => String(status || "").toLowerCase();

export const isContentLocked = (status: unknown): boolean => CONTENT_LOCKED_STATUSES.includes(normalize(status));
export const isArchivedStatus = (status: unknown): boolean => ARCHIVED_STATUSES.includes(normalize(status));

export const lockedMessage = (status: unknown) => `This item is ${normalize(status).replace(/_/g, " ")} and locked: it cannot be changed.`;

/** A request that saves notes and nothing else: notes stay open to everybody who may see the item (client). */
export const isNotesOnly = (body: Record<string, unknown> | null | undefined): boolean => {
  const keys = Object.keys(body || {});
  return keys.length === 1 && keys[0] === "notes";
};

/** Returns why an update request must be refused, or null when it is allowed. */
export function lockViolation(currentStatus: unknown, body: Record<string, unknown> | null | undefined): string | null {
  const data = body || {};
  if (data.status !== undefined && normalize(data.status) !== normalize(currentStatus)) return null;
  const has = (field: string) => data[field] !== undefined;
  if (isContentLocked(currentStatus) && CONTENT_FIELDS.some(has)) return lockedMessage(currentStatus);
  if (isArchivedStatus(currentStatus) && ARCHIVED_ONLY_FIELDS.some(has)) return lockedMessage(currentStatus);
  return null;
}

type StatusReader = { execute: (sql: string, params: unknown[]) => Promise<any> };

/** Route guard: refuses every call on an archived document / template (review, reject, reassign ...). */
export function refuseWhenArchived(pool: StatusReader, kind: "document" | "template", param: string) {
  const sql = kind === "document" ? "SELECT status FROM documents WHERE document_id = ?" : "SELECT status FROM templates WHERE id = ?";
  return async (req: { params: Record<string, any> }, res: any, next: (error?: unknown) => void) => {
    try {
      const [rows] = await pool.execute(sql, [req.params[param]]);
      if (isArchivedStatus(rows?.[0]?.status)) return res.status(403).json({ success: false, error: lockedMessage(rows[0].status), message: lockedMessage(rows[0].status) });
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

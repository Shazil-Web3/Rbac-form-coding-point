// Shared helpers of the Related Documents feature: the publishing group of a document and the publish gate.
// (Used by relatedDocumentsRoutes.ts and by the routes that publish a document.)
import type { DatabaseExecutor } from "../types/databasePool";

/** Statuses that count as "not ready to publish". */
export const BLOCKING_STATUSES = [
  "draft",
  "pending_review",
  "reviewed",
  "pending_approval",
  "pending_revision",
  "archive_draft",
  "pending_archive_review",
  "pending_archive_approval",
  "archive_reviewed"
];

/** Statuses a document can have to be picked as a related document: published ones cannot be. */
export const NOT_SELECTABLE_STATUSES = ["published", "revised", "archived", "disabled"];

/**
 * Collects the whole publishing group of a document: every document linked to it, in both directions, and the ones
 * linked to those, and so on. The seed document is part of the group. A visited set stops circular links.
 */
export async function collectPublishingGroup(db: DatabaseExecutor, seedDocumentId: string, maxDepth = 20): Promise<Set<string>> {
  const group = new Set<string>();
  const queue: string[] = [String(seedDocumentId)];
  let depth = 0;

  while (queue.length > 0 && depth < maxDepth) {
    depth += 1;
    const current = queue.shift() as string;
    if (group.has(current)) continue;
    group.add(current);

    // outbound: documents that `current` depends on
    const [outbound] = await db.execute<{ related_document_id: string }[]>(
      "SELECT related_document_id FROM document_related WHERE document_id = ? AND is_sync_required = 1",
      [current]
    );
    for (const row of outbound) {
      if (!group.has(String(row.related_document_id))) queue.push(String(row.related_document_id));
    }

    // inbound: documents that depend on `current`
    const [inbound] = await db.execute<{ document_id: string }[]>(
      "SELECT document_id FROM document_related WHERE related_document_id = ? AND is_sync_required = 1",
      [current]
    );
    for (const row of inbound) {
      if (!group.has(String(row.document_id))) queue.push(String(row.document_id));
    }
  }
  return group;
}

export interface PublishGateBlocker {
  related_id: string;
  title: string;
  status: string;
}

/**
 * Publish gate: a single document may only be published when every related document (is_sync_required = 1) is already
 * published. Returns null when it is safe to publish, or the documents that block it.
 * A missing table (fresh install before the migration ran) never blocks a publish.
 */
export async function checkRelatedDocumentsPublishGate(db: DatabaseExecutor, documentId: string): Promise<{ blockedBy: PublishGateBlocker[] } | null> {
  try {
    const [relatedRows] = await db.execute<PublishGateBlocker[]>(
      `SELECT
         CASE WHEN dr.document_id = ? THEN dr.related_document_id ELSE dr.document_id END AS related_id,
         d.title,
         d.status
       FROM document_related dr
       JOIN documents d ON (
         CASE WHEN dr.document_id = ? THEN dr.related_document_id ELSE dr.document_id END = d.document_id
       )
       WHERE (dr.document_id = ? OR dr.related_document_id = ?)
         AND dr.is_sync_required = 1`,
      [documentId, documentId, documentId, documentId]
    );
    const blockedBy = relatedRows.filter((row) => row.status !== "published" && row.status !== "revised");
    return blockedBy.length === 0 ? null : { blockedBy };
  } catch (error) {
    console.warn("[checkRelatedDocumentsPublishGate] Notice:", (error as Error).message);
    return null;
  }
}

/** The message sent back when the gate blocks a publish. */
export function publishGateMessage(blockedBy: PublishGateBlocker[]): string {
  return `Cannot publish: the following related document(s) in the publishing group are not yet published: ${blockedBy
    .map((b) => `"${b.title}" (${b.status})`)
    .join(", ")}. All related documents must complete review and approval first.`;
}

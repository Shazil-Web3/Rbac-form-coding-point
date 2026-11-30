/**
 * STATE TRANSITION RULES (client task 2 and 5-8): the UI hides buttons, the API must enforce the same rules.
 *
 * Only the transitions the client named are restricted; every other status change keeps its existing behaviour.
 *   - published        : only from approved (or when an archive request is cancelled and the item goes back to published)
 *   - archive_draft    : only from published / active (or inside the archive flow, e.g. an unsubmit back to archive draft)
 *   - archive review / approval steps and archived : only inside the archive flow
 *   - approved         : only from pending_approval
 *   - approve action   : only while pending_approval / pending_archive_approval
 *   - revise           : only from published / active
 *   - delete (discard) : only draft-like statuses (and already archived items)
 * Documents and templates use the same status names, so they share this table.
 */

const ARCHIVE_FLOW = ['archive_draft', 'pending_archive_review', 'archive_reviewed', 'pending_archive_approval'];

const ALLOWED_FROM: Record<string, string[]> = {
  published: ['approved', 'published', 'active', ...ARCHIVE_FLOW],
  archive_draft: ['published', 'active', ...ARCHIVE_FLOW],
  pending_archive_review: ['published', 'active', ...ARCHIVE_FLOW],
  archive_reviewed: [...ARCHIVE_FLOW],
  pending_archive_approval: ['published', 'active', ...ARCHIVE_FLOW],
  archived: [...ARCHIVE_FLOW, 'archived', 'old'],
  approved: ['pending_approval', 'approved'],
};

const norm = (s: unknown) => String(s ?? '').trim().toLowerCase();

/** May an item that is now in `from` be moved to `to` through a generic status change? Unknown current status: no opinion (true). */
export function isStatusTransitionAllowed(from: unknown, to: unknown): boolean {
  const target = norm(to);
  const current = norm(from);
  const allowedFrom = ALLOWED_FROM[target];
  if (!allowedFrom || !current) return true;
  return allowedFrom.includes(current);
}

export function transitionDeniedMessage(from: unknown, to: unknown): string {
  return `Not allowed: a document in "${norm(from) || 'unknown'}" status cannot be moved to "${norm(to)}".`;
}

/** The Approve action is valid only while the item waits for approval. */
export function canApproveInStatus(status: unknown): boolean {
  return ['pending_approval', 'pending_archive_approval'].includes(norm(status));
}

/** A revision can only be started from a published item. */
export function canReviseInStatus(status: unknown): boolean {
  return ['published', 'active'].includes(norm(status));
}

/** Delete (old Discard) is for draft-like items; archived ones are already out of the lists. */
export function canDeleteInStatus(status: unknown): boolean {
  return ['draft', 'pending_revision', 'rejected', 'archive_draft', 'archived', 'old'].includes(norm(status));
}

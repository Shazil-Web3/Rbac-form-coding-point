/**
 * Who may type in the editor while a document / template is in review (client sheet row 28, meeting of 2026-11-08):
 * a reviewer who is assigned to THIS item, and the author of the item (as in the client's code, where the author keeps
 * editing during review and reviewers cannot accept / reject the author's changes). Everybody else is locked out.
 * Outside the review stage ("pending_review" / "reviewed") this file changes nothing: the page's own lock rules apply.
 *
 * The backend enforces the same rule on save (documents/reviewStageGuards.ts); this keeps the editor from offering it.
 */

/** Statuses in which a listed reviewer may still change the content. */
export const REVIEWER_EDITABLE_STATUSES = ['pending_review', 'reviewed'];

/** A reviewer / approver entry as stored on the item (documents and templates use the same shape). */
interface WorkflowPerson {
  email?: string | null;
  userId?: number | string | null;
  id?: number | string | null;
  status?: string | null;
}

/** The part of the logged-in user this check needs. */
interface CurrentUserIdentity {
  id?: number | string | null;
  email?: string | null;
}

/** The part of the previewed document / template this check needs. */
interface ReviewedItem {
  status?: string | null;
  created_by?: number | string | null;
  /** Stored as an object, or as a JSON string when it comes straight from the database. */
  template_approvers?: unknown;
}

const sameEmail = (a?: string | null, b?: string | null) =>
  Boolean(a && b && String(a).trim().toLowerCase() === String(b).trim().toLowerCase());

const sameId = (a?: number | string | null, b?: number | string | null) =>
  a != null && b != null && a !== '' && b !== '' && Number(a) === Number(b);

const readWorkflow = (raw: unknown): { reviewers: WorkflowPerson[]; approvers: WorkflowPerson[] } => {
  let value: unknown = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch (error) {
      return { reviewers: [], approvers: [] };
    }
  }
  const workflow = (value || {}) as { reviewers?: unknown; approvers?: unknown };
  return {
    reviewers: Array.isArray(workflow.reviewers) ? (workflow.reviewers as WorkflowPerson[]) : [],
    approvers: Array.isArray(workflow.approvers) ? (workflow.approvers as WorkflowPerson[]) : []
  };
};

/** True when the logged-in user is a listed reviewer of this item. */
export const isListedReviewer = (item: ReviewedItem | null | undefined, currentUser: CurrentUserIdentity | null | undefined): boolean => {
  if (!item || !currentUser) return false;
  return readWorkflow(item.template_approvers).reviewers.some(
    (reviewer) =>
      sameEmail(reviewer.email, currentUser.email) ||
      sameId(reviewer.userId, currentUser.id) ||
      sameId(reviewer.id, currentUser.id)
  );
};

/**
 * True when the content has to be locked for this user because the item is in review and the user is not allowed to
 * edit it there. (False outside the review stage, and always false in a reference view, which has its own lock.)
 */
export const isLockedByReviewStage = (
  item: ReviewedItem | null | undefined,
  currentUser: CurrentUserIdentity | null | undefined,
  isReferenceView = false
): boolean => {
  if (!item || isReferenceView) return false;
  const status = String(item.status || '').toLowerCase();
  if (!REVIEWER_EDITABLE_STATUSES.includes(status)) return false;
  if (isListedReviewer(item, currentUser)) return false;
  return !(Boolean(currentUser) && sameId(item.created_by, currentUser?.id));
};

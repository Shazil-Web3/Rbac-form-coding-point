/**
 * REVIEW STAGE RULES for documents and templates (client sheet rows 27 and 28, meeting of 2026-11-08)
 *
 *  - Row 28: while an item is in review ("pending_review" / "reviewed") only two kinds of people may change its content:
 *    a reviewer who is assigned to THIS item, and the author of the item (as in the client's code, where the author
 *    keeps editing during review and a reviewer cannot accept / reject the author's changes). Everybody else cannot.
 *  - Row 27: when an assigned reviewer changes the item again after it was "reviewed" (content, or a comment /
 *    suggestion: new, reply, resolve, accept, reject), the review has to be done again: the "Mark as Reviewed" button
 *    must come back. Only looking at the item changes nothing.
 *
 * Used by documents/documentRoutes.ts (update_document_content) and templates/templateRoutes.ts (update_template_content).
 */

/** Statuses in which the review rules apply. */
export const REVIEW_STAGE_STATUSES = ["pending_review", "reviewed"];

/** A reviewer / approver entry as stored on the item (documents and templates use the same shape). */
interface WorkflowPerson {
  email?: string | null;
  userId?: number | string | null;
  id?: number | string | null;
  status?: string | null;
}

interface StoredWorkflowLike {
  reviewers?: WorkflowPerson[];
  approvers?: WorkflowPerson[];
}

/** The workflow column can arrive as a JSON string (straight from the database) or as an object. */
export function parseWorkflow(raw: unknown): StoredWorkflowLike {
  let value: unknown = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return {};
    }
  }
  return value && typeof value === "object" ? (value as StoredWorkflowLike) : {};
}

const sameEmail = (a?: string | null, b?: string | null) =>
  Boolean(a && b && String(a).trim().toLowerCase() === String(b).trim().toLowerCase());

const sameId = (a?: number | string | null, b?: number | string | null) =>
  a != null && b != null && a !== "" && b !== "" && Number(a) === Number(b);

/** True when this user is one of the reviewers assigned to the item. */
export function isAssignedReviewer(workflowRaw: unknown, userId: number | string | null | undefined, email: string | null | undefined): boolean {
  const reviewers = parseWorkflow(workflowRaw).reviewers;
  if (!Array.isArray(reviewers)) return false;
  return reviewers.some((reviewer) => sameEmail(reviewer.email, email) || sameId(reviewer.userId, userId) || sameId(reviewer.id, userId));
}

/**
 * May this user change the CONTENT of the item right now? Only the review stage is restricted here; every other status
 * keeps its existing rules.
 */
export function canChangeContentInReview(params: {
  status: string | null | undefined;
  workflowRaw: unknown;
  userId: number | string | null | undefined;
  email: string | null | undefined;
  isAuthor: boolean;
}): boolean {
  const status = String(params.status || "").toLowerCase();
  if (!REVIEW_STAGE_STATUSES.includes(status)) return true;
  if (params.isAuthor) return true;
  return isAssignedReviewer(params.workflowRaw, params.userId, params.email);
}

interface CommentLike {
  id?: string | number | null;
  status?: string | null;
  text?: string | null;
  replies?: unknown[] | null;
}

/**
 * A short fingerprint of the comments and suggestions: id, status, text and number of replies of every item.
 * Two lists with the same fingerprint have nothing new in them (no new item, reply, resolve, accept or reject).
 */
export function commentActivitySignature(comments: unknown, suggestions: unknown): string {
  const describe = (list: unknown) =>
    (Array.isArray(list) ? (list as CommentLike[]) : [])
      .map((item) => `${item?.id ?? ""}|${String(item?.status ?? "").toLowerCase()}|${item?.text ?? ""}|${Array.isArray(item?.replies) ? item.replies.length : 0}`)
      .sort()
      .join(";");
  return `${describe(comments)}#${describe(suggestions)}`;
}

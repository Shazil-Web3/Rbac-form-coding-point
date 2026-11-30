import { userHasPermission } from "./accessControl";
import type { AccessAction } from "../types/approvalWorkflow";

export type WorkflowEntityKind = "document" | "template";

const PULL_BACK_TO_DRAFT_FROM = new Set([
  "pending_review",
  "reviewed",
  "pending_approval",
  "approved",
  "rejected",
]);

const ARCHIVE_FLOW_STATUSES = new Set([
  "archive_draft",
  "pending_archive_review",
  "archive_reviewed",
  "pending_archive_approval",
]);

const ARCHIVE_PULL_BACK_FROM = new Set([
  "pending_archive_review",
  "archive_reviewed",
  "pending_archive_approval",
]);

export function requiredResourceActionForTransition(
  currentStatus: unknown,
  nextStatus: unknown,
  defaultWriteAction: AccessAction = "write"
): AccessAction {
  const cur = String(currentStatus || "").trim().toLowerCase();
  const next = String(nextStatus || "").trim().toLowerCase();

  const isPullBack =
    (next === "draft" && PULL_BACK_TO_DRAFT_FROM.has(cur)) ||
    (next === "archive_draft" && ARCHIVE_PULL_BACK_FROM.has(cur));
  if (isPullBack) return "delete";

  const isCancelArchive = next === "published" && ARCHIVE_FLOW_STATUSES.has(cur);
  if (isCancelArchive || next === "archive_draft" || next === "pending_archive_review" ||
      next === "archive_reviewed" || next === "pending_archive_approval" || next === "archived") {
    return "obsolete";
  }

  if (next === "published") return "approve";
  return defaultWriteAction;
}

export function checkStatusTransitionPermission(
  user: Parameters<typeof userHasPermission>[0],
  entityKind: WorkflowEntityKind,
  currentStatus: unknown,
  nextStatus: unknown
): { allowed: boolean; message: string } {
  const cur = String(currentStatus || "").trim().toLowerCase();
  const next = String(nextStatus || "").trim().toLowerCase();
  const prefix = entityKind === "template" ? "templates" : "documents";
  const deletePerm = entityKind === "template" ? "templates.delete_draft" : "documents.delete";

  // Pull back submitted/reviewed/approved item to draft, or pending archive back to archive_draft.
  if (
    (next === "draft" && PULL_BACK_TO_DRAFT_FROM.has(cur)) ||
    (next === "archive_draft" && ARCHIVE_PULL_BACK_FROM.has(cur))
  ) {
    return userHasPermission(user, deletePerm)
      ? { allowed: true, message: "" }
      : { allowed: false, message: `Forbidden: Missing ${deletePerm} permission to pull back` };
  }

  // Cancelling an archive request back to published requires obsolete or delete/pull-back permission.
  if (next === "published" && ARCHIVE_FLOW_STATUSES.has(cur)) {
    return userHasPermission(user, `${prefix}.obsolete`) || userHasPermission(user, deletePerm)
      ? { allowed: true, message: "" }
      : { allowed: false, message: `Forbidden: Missing ${prefix}.obsolete permission` };
  }

  // Publishing requires approve permission (no hardcoded role override).
  if (next === "published") {
    return userHasPermission(user, `${prefix}.approve`)
      ? { allowed: true, message: "" }
      : { allowed: false, message: `Forbidden: Missing ${prefix}.approve permission to publish` };
  }

  // Initiating archive (to archive_draft or directly to pending_archive_*) requires obsolete permission.
  if (next === "archive_draft") {
    return userHasPermission(user, `${prefix}.obsolete`)
      ? { allowed: true, message: "" }
      : { allowed: false, message: `Forbidden: Missing ${prefix}.obsolete permission` };
  }

  if (next === "pending_archive_review" || next === "pending_archive_approval") {
    const initiatingFromNonArchiveOrDraft = !ARCHIVE_FLOW_STATUSES.has(cur) || cur === "archive_draft";
    const ok = initiatingFromNonArchiveOrDraft
      ? userHasPermission(user, `${prefix}.obsolete`)
      : userHasPermission(user, `${prefix}.obsolete`) || userHasPermission(user, `${prefix}.review`);
    return ok
      ? { allowed: true, message: "" }
      : { allowed: false, message: `Forbidden: Missing ${prefix}.obsolete permission` };
  }

  if (next === "archive_reviewed") {
    const ok = userHasPermission(user, `${prefix}.obsolete`) || userHasPermission(user, `${prefix}.review`);
    return ok
      ? { allowed: true, message: "" }
      : { allowed: false, message: `Forbidden: Missing ${prefix}.review permission` };
  }

  if (next === "archived") {
    const ok =
      cur === "pending_archive_approval"
        ? userHasPermission(user, `${prefix}.obsolete`) || userHasPermission(user, `${prefix}.approve`)
        : userHasPermission(user, `${prefix}.obsolete`);
    return ok
      ? { allowed: true, message: "" }
      : { allowed: false, message: `Forbidden: Missing ${prefix}.obsolete permission` };
  }

  if (next === "reviewed" || next === "pending_approval") {
    const ok = userHasPermission(user, `${prefix}.review`) || userHasPermission(user, `${prefix}.edit`);
    return ok
      ? { allowed: true, message: "" }
      : { allowed: false, message: `Forbidden: Missing ${prefix}.review permission` };
  }

  if (!userHasPermission(user, `${prefix}.edit`)) {
    return { allowed: false, message: `Forbidden: Missing ${prefix}.edit permission` };
  }
  return { allowed: true, message: "" };
}

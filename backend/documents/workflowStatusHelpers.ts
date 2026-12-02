// Helpers for moving documents and templates through their approval workflow:
// clearing old approvals when a new cycle starts, and archiving older versions when a new one is published.
import type { DatabaseExecutor } from "../types/databasePool";
import type { ApprovalWorkflow, WorkflowPerson } from "../types/approvalWorkflow";

/**
 * Sanitizes workflow approver/reviewer data when transitioning status.
 * Ensures previous approvals, rejections, comments, and signatures are completely cleared
 * when a template or document reverts to draft or begins a fresh approval cycle.
 *
 * @param workflowData - Raw JSON string or parsed object/array
 * @param targetStatus - The status being transitioned to ('draft', 'pending_revision', 'pending_review', 'pending_approval')
 * @returns Cleaned workflow data
 */
export function resetWorkflowState(
  workflowData: string | ApprovalWorkflow | WorkflowPerson[] | null | undefined,
  targetStatus: string
): any {
  if (!workflowData) return workflowData;

  let parsed: any = workflowData;
  if (typeof workflowData === "string") {
    try {
      parsed = JSON.parse(workflowData);
    } catch (_) {
      return workflowData;
    }
  }

  // Removes every sign-off detail from one reviewer/approver and puts them back to "pending".
  const cleanEntry = (entry: any): any => {
    if (!entry || typeof entry !== "object") return entry;
    const {
      reviewedAt,
      approvedAt,
      rejectedAt,
      reviewedBy,
      approvedBy,
      rejectedBy,
      signature,
      signatureData,
      comment,
      rejection_reason,
      ...rest
    } = entry;

    return {
      ...rest,
      status: "pending",
      received_at: rest.received_at || rest.assigned_at || new Date().toISOString(),
    };
  };

  const isRevertingToDraft = targetStatus === "draft" || targetStatus === "pending_revision" || targetStatus === "archive_draft";
  const isPendingReview = targetStatus === "pending_review" || targetStatus === "pending_archive_review";
  const isPendingApproval = targetStatus === "pending_approval" || targetStatus === "pending_archive_approval";

  // Structure 1: { reviewers: [...], approvers: [...] }
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    const updated = { ...parsed };

    if (isRevertingToDraft || isPendingReview) {
      // A fresh cycle: both reviewers and approvers start over.
      if (Array.isArray(updated.reviewers)) {
        updated.reviewers = updated.reviewers.map(cleanEntry);
      }
      if (Array.isArray(updated.approvers)) {
        updated.approvers = updated.approvers.map(cleanEntry);
      }
    } else if (isPendingApproval) {
      // Reviewers already finished; only approvers start over.
      if (Array.isArray(updated.approvers)) {
        updated.approvers = updated.approvers.map(cleanEntry);
      }
    }

    return updated;
  }

  // Structure 2: Array of approvers [ ... ]
  if (Array.isArray(parsed)) {
    if (isRevertingToDraft || isPendingReview || isPendingApproval) {
      return parsed.map(cleanEntry);
    }
  }

  return parsed;
}

// Statuses of an older version that are retired once its newer version is published.
const RETIRABLE_STATUSES = "'published', 'pending_revision', 'revised'";

/** After a document is published, archives every older version in its revision chain. */
export async function retireParentDocumentsToArchived(dbPool: DatabaseExecutor | null | undefined, documentId: string): Promise<void> {
  if (!dbPool || !documentId) return;
  try {
    const [documentRows] = await dbPool.execute<{ revision_parent_id: string | null; version: number | string | null; organization_id: number }[]>(
      "SELECT revision_parent_id, version, organization_id FROM documents WHERE document_id = ?",
      [documentId]
    );
    if (documentRows && documentRows.length > 0) {
      let currentParentId: string | null = documentRows[0].revision_parent_id;
      const publishedDocVersion = parseInt(String(documentRows[0].version), 10) || 1;

      // A document that points to itself as parent would archive itself below: clear that bad link and stop.
      if (currentParentId && String(currentParentId) === String(documentId)) {
        console.warn(`[retireParentDocumentsToArchived] Self-referencing revision_parent_id on document ${documentId}. Clearing it.`);
        await dbPool.execute("UPDATE documents SET revision_parent_id = NULL WHERE document_id = ?", [documentId]);
        return;
      }
      if (!currentParentId) return;

      // Find the highest version among all older versions of this document.
      let highestAncestorVersion = 0;
      let ancestorId: string | null = currentParentId;
      const seenWhileWalking = new Set<string>([String(documentId)]);
      while (ancestorId && !seenWhileWalking.has(String(ancestorId))) {
        seenWhileWalking.add(String(ancestorId));
        const [ancestorRows]: [{ version: number | string | null; revision_parent_id: string | null }[], unknown] = await dbPool.execute<{ version: number | string | null; revision_parent_id: string | null }[]>(
          "SELECT version, revision_parent_id FROM documents WHERE document_id = ?",
          [ancestorId]
        );
        if (!ancestorRows || ancestorRows.length === 0) break;
        const ancestorVersion = parseInt(String(ancestorRows[0].version), 10) || 1;
        if (ancestorVersion > highestAncestorVersion) highestAncestorVersion = ancestorVersion;
        ancestorId = ancestorRows[0].revision_parent_id;
      }

      // If the published version is not higher than its ancestors, the version was not incremented when the
      // revision was created: fix it now so version numbers stay in order.
      if (highestAncestorVersion > 0 && publishedDocVersion <= highestAncestorVersion) {
        const correctedVersion = highestAncestorVersion + 1;
        await dbPool.execute(
          "UPDATE documents SET version = ?, updated_at = CURRENT_TIMESTAMP WHERE document_id = ?",
          [correctedVersion, documentId]
        );
        console.log(`[retireParentDocumentsToArchived] Corrected version of published doc ${documentId} from ${publishedDocVersion} to ${correctedVersion}`);
      }

      const visited = new Set<string>([String(documentId)]); // guards against a loop in the chain
      while (currentParentId && !visited.has(String(currentParentId))) {
        visited.add(String(currentParentId));
        await dbPool.execute(
          `UPDATE documents SET status = 'archived', updated_at = CURRENT_TIMESTAMP
           WHERE document_id = ? AND status IN (${RETIRABLE_STATUSES})`,
          [currentParentId]
        );
        const [nextParent]: [{ revision_parent_id: string | null }[], unknown] = await dbPool.execute<{ revision_parent_id: string | null }[]>(
          "SELECT revision_parent_id FROM documents WHERE document_id = ?",
          [currentParentId]
        );
        currentParentId = nextParent && nextParent.length > 0 ? nextParent[0].revision_parent_id : null;
      }
    }
  } catch (retireErr) {
    console.error("Error auto-archiving parent document versions on publish:", retireErr);
  }
}

export async function retireParentTemplatesToArchived(dbPool: DatabaseExecutor | null | undefined, templateId: number | string): Promise<void> {
  if (!dbPool || !templateId) return;
  try {
    const [templateRows] = await dbPool.execute<{ revision_parent_id: string | null }[]>(
      "SELECT revision_parent_id FROM templates WHERE id = ?",
      [templateId]
    );
    if (templateRows && templateRows.length > 0) {
      let currentParentId = templateRows[0].revision_parent_id;

      // A template that points to itself as parent would archive itself below: clear that bad link and stop.
      if (currentParentId && String(currentParentId) === String(templateId)) {
        console.warn(`[retireParentTemplatesToArchived] Self-referencing revision_parent_id on template ${templateId}. Clearing it.`);
        await dbPool.execute("UPDATE templates SET revision_parent_id = NULL WHERE id = ?", [templateId]);
        return;
      }

      const visited = new Set<string>([String(templateId)]);
      while (currentParentId && !visited.has(String(currentParentId))) {
        visited.add(String(currentParentId));
        await dbPool.execute(
          `UPDATE templates SET status = 'archived', updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND status IN (${RETIRABLE_STATUSES})`,
          [currentParentId]
        );
        const [nextParent] = await dbPool.execute<{ revision_parent_id: string | null }[]>(
          "SELECT revision_parent_id FROM templates WHERE id = ?",
          [currentParentId]
        );
        currentParentId = nextParent && nextParent.length > 0 ? nextParent[0].revision_parent_id : null;
      }
    }
  } catch (retireErr) {
    console.error("Error auto-archiving parent template versions on publish:", retireErr);
  }
}

/**
 * Returns true if the workflow has at least one distinct approver other than the creator.
 * Used to enforce that an Author can never approve their own Template or Document alone.
 */
export function hasOtherApproverBesidesAuthor(
  workflowData: string | ApprovalWorkflow | WorkflowPerson[] | null | undefined,
  creatorId: number | string | null | undefined,
  creatorEmail?: string | null
): boolean {
  if (!workflowData) return false;

  let parsed: any = workflowData;
  if (typeof workflowData === "string") {
    try {
      parsed = JSON.parse(workflowData);
    } catch {
      return false;
    }
  }

  const approvers: any[] = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.approvers)
      ? parsed.approvers
      : [];

  const normalizedCreatorId = creatorId !== null && creatorId !== undefined ? String(creatorId).trim() : "";
  const normalizedCreatorEmail = creatorEmail ? creatorEmail.trim().toLowerCase() : "";

  return approvers.some((entry) => {
    if (!entry || typeof entry !== "object") return false;
    const entryId = entry.userId ?? entry.id;
    const entryEmail = typeof entry.email === "string" ? entry.email.trim().toLowerCase() : "";

    const matchesId =
      normalizedCreatorId.length > 0 &&
      entryId !== null &&
      entryId !== undefined &&
      String(entryId).trim() === normalizedCreatorId;
    const matchesEmail = normalizedCreatorEmail.length > 0 && entryEmail === normalizedCreatorEmail;

    const hasIdentity =
      (entryId !== null && entryId !== undefined && String(entryId).trim() !== "") || entryEmail.length > 0;
    return hasIdentity && !matchesId && !matchesEmail;
  });
}

/**
 * Returns true only when every assigned approver has approved AND (when creatorId is set)
 * at least one distinct non-author approver has approved.
 */
export function isWorkflowApprovalComplete(
  workflowData: string | ApprovalWorkflow | WorkflowPerson[] | null | undefined,
  creatorId: number | string | null | undefined,
  creatorEmail?: string | null
): boolean {
  if (!workflowData) return false;

  let parsed: any = workflowData;
  if (typeof workflowData === "string") {
    try {
      parsed = JSON.parse(workflowData);
    } catch {
      return false;
    }
  }

  const approvers: any[] = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.approvers)
      ? parsed.approvers
      : [];

  if (approvers.length === 0) return false;
  if (!approvers.every((a) => a?.status === "Approved")) return false;

  if (creatorId === null || creatorId === undefined || String(creatorId).trim() === "") {
    return true;
  }

  const normalizedCreatorId = String(creatorId).trim();
  const normalizedCreatorEmail = creatorEmail ? creatorEmail.trim().toLowerCase() : "";

  return approvers.some((entry) => {
    if (!entry || typeof entry !== "object" || entry.status !== "Approved") return false;
    const entryId = entry.userId ?? entry.id;
    const entryEmail = typeof entry.email === "string" ? entry.email.trim().toLowerCase() : "";
    const matchesId =
      entryId !== null && entryId !== undefined && String(entryId).trim() === normalizedCreatorId;
    const matchesEmail = normalizedCreatorEmail.length > 0 && entryEmail === normalizedCreatorEmail;
    const hasIdentity =
      (entryId !== null && entryId !== undefined && String(entryId).trim() !== "") || entryEmail.length > 0;
    return hasIdentity && !matchesId && !matchesEmail;
  });
}

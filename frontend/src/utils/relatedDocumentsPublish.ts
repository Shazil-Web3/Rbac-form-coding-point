// Related Documents: what happens when someone presses "Publish" on a document (client's feature).
//  - the document is linked to documents that are still in progress  -> publishing is blocked, the user is told which ones
//  - the document is in a linked group and ALL of it is approved       -> the user may publish the whole group at once
//  - the document has no links (the usual case)                        -> nothing changes, the normal single publish runs
// The three places that publish a document (dashboard menu, document page, file hub) share this, so they all behave the same.
import { getPublishReadiness, publishDocumentGroup } from '../api/documents';
import type { PublishReadiness } from '../api/documents';
import { confirmAlert, errorAlert, successAlert, warningAlert } from './alerts';
import { asApiError } from './apiError';

/** Plain-text name of a document stage, for lists and messages. */
export const getStageBadgeText = (status?: string | null): string => {
  const s = String(status || '').toLowerCase().trim();
  switch (s) {
    case 'pending_review':
    case 'in_review':
    case 'review':
      return 'In Review Stage';
    case 'reviewed':
      return 'Reviewed Stage';
    case 'pending_approval':
    case 'in_approval':
    case 'approval':
      return 'In Approval Stage';
    case 'approved':
      return 'Approved Stage';
    case 'draft':
      return 'Draft Stage';
    case 'pending_revision':
      return 'Pending Revision Stage';
    case 'published':
      return 'Published';
    default:
      return status || 'Draft Stage';
  }
};

const escapeHtml = (value: unknown) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

/**
 * What the caller has to do next:
 *  - 'single'  : the document has no group; run the normal publish
 *  - 'blocked' : a related document is still in progress; the user has been told, nothing more to do
 *  - 'group'   : the whole group was published; the caller only refreshes its screen
 *  - 'cancelled': the user did not want to publish the group
 */
export type PublishDecision = 'single' | 'blocked' | 'group' | 'cancelled';

export async function decideRelatedPublish(documentId: string | number): Promise<{ decision: PublishDecision; readiness: PublishReadiness | null }> {
  let readiness: PublishReadiness | null = null;
  try {
    readiness = await getPublishReadiness(documentId);
  } catch (error) {
    // The check itself failed: fall back to the normal publish (the server enforces the same gate on its own).
    console.warn('[relatedDocumentsPublish] Publish readiness notice:', error);
    return { decision: 'single', readiness: null };
  }

  if (readiness && readiness.canPublish === false && Array.isArray(readiness.blockedBy) && readiness.blockedBy.length > 0) {
    const blockedItemsHtml = readiness.blockedBy
      .map(
        (b) =>
          `<li style="margin-bottom: 8px;"><strong>"${escapeHtml(b.title || 'Untitled')}"</strong> is currently in <span style="font-weight: 600; color: #2563eb;">${escapeHtml(getStageBadgeText(b.status))}</span></li>`
      )
      .join('');

    await warningAlert('Cannot Publish Document', '', {
      html: `
        <div style="text-align: left; font-size: 14px; color: #334155; line-height: 1.6;">
          <p style="margin-bottom: 12px;">This document cannot be published individually because it is linked to related document(s) that are still in progress:</p>
          <ul style="margin: 0 0 14px 18px; padding: 0; list-style-type: disc;">
            ${blockedItemsHtml}
          </ul>
          <p style="margin: 0; color: #64748b; font-size: 13px;">
            All related documents must complete review and approval before they can be published together.
          </p>
        </div>
      `,
      confirmButtonText: 'Understood',
      confirmButtonColor: '#2563eb'
    });
    return { decision: 'blocked', readiness };
  }

  if (readiness && readiness.groupSize > 1 && Array.isArray(readiness.groupDetails)) {
    const groupListHtml = readiness.groupDetails
      .map(
        (d) =>
          `<li style="margin-bottom: 6px;"><strong>"${escapeHtml(d.title || 'Untitled')}"</strong> (<span style="color: #16a34a; font-weight: 600;">Approved</span>)</li>`
      )
      .join('');

    const confirmResult = await confirmAlert('Publish Related Documents', '', `Publish All (${readiness.groupSize})`, 'Cancel', {
      html: `
        <div style="text-align: left; font-size: 14px; color: #334155; line-height: 1.6;">
          <p style="margin-bottom: 10px;">All <strong>${readiness.groupSize}</strong> documents in this related group have completed approval:</p>
          <ul style="margin: 0 0 14px 18px; padding: 0; list-style-type: disc;">
            ${groupListHtml}
          </ul>
          <p style="margin: 0; font-size: 13px; color: #0284c7; font-weight: 500;">
            Publishing will atomically publish all ${readiness.groupSize} documents together.
          </p>
        </div>
      `,
      confirmButtonColor: '#2563eb'
    });

    if (!confirmResult.isConfirmed) return { decision: 'cancelled', readiness };

    try {
      const documentIds = readiness.groupDetails.map((d) => d.document_id);
      await publishDocumentGroup(documentIds);
      successAlert('Published', `Successfully published ${documentIds.length} related document(s).`);
      return { decision: 'group', readiness };
    } catch (publishError) {
      errorAlert('Publish Failed', asApiError(publishError).response?.data?.message || 'Failed to publish document group.');
      return { decision: 'cancelled', readiness };
    }
  }

  return { decision: 'single', readiness };
}

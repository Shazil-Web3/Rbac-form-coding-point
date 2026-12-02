/**
 * @file ActionMenu.jsx
 * @description Premium action dropdown menu for table list rows and card items
 * @dependencies react, useAuth
 * @author Codegen
 */

import React, { useState } from 'react';
import { useAuth } from '../../../../utils/authService';
import type { DashboardItem, DashboardTab, HubOrgMember } from '../hubTypes';
import {
  canViewEntity,
  canAccessDocumentFiles,
  canCreateEntity,
  canEditEntity,
  canReviewEntity,
  canApproveEntity,
  canDeleteOrPullBackEntity,
  canObsoleteEntity,
  isAdminActor,
} from '../../../../utils/permissions';
import { getActiveRbacKey } from '../../../../components/shared/scopedRoles';
import { isUserAssignedToItem } from '../utils/dashboardUtils';

interface ActionMenuProps {
  item: DashboardItem;
  activeTab: DashboardTab;
  /** Called with the chosen action ('edit', 'submit', 'archive', ...) and the item id. */
  onAction: (action: string, itemId: string | number, itemType?: string) => void;
  /** "View all" toggle state: when on, rows the user is not involved in render view-only. */
  viewAllReadOnly?: boolean;
}

export default function ActionMenu({ item, activeTab, onAction, viewAllReadOnly = false }: ActionMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const isTemplate = item.itemType === 'template';
  const { user } = useAuth();

  const roleKey = getActiveRbacKey(user);
  const isAuditor = roleKey === 'temporary_view';
  const isConsultant = roleKey === 'consultant';
  const isOwner = user ? Number(item.created_by) === Number(user.id) : false;
  const isSuper = user?.isSuperAdmin === true;
  const isAdminRole = isAdminActor(user);
  const isAuthor = user ? (isOwner || isAdminRole) : false;

  const canViewRow = canViewEntity(user, isTemplate);
  const canEditRow = canEditEntity(user, isTemplate, item);
  const canCreateRow = canCreateEntity(user, isTemplate);
  const canCreateDocumentRow = canCreateEntity(user, 'document');
  const canReviewRow = canReviewEntity(user, isTemplate, item);
  const canApproveRow = canApproveEntity(user, isTemplate, item);
  const canDeleteRow = canDeleteOrPullBackEntity(user, isTemplate);
  const canObsoleteRow = canObsoleteEntity(user, isTemplate);
  const statusLower = String(item.status || '').toLowerCase();

  const isAssignedApprover = (() => {
    if (!user?.id) return false;
    const raw = isTemplate ? item.template_approvers : item.approvers;
    if (!raw) return false;
    try {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      const approvers = Array.isArray(parsed?.approvers) ? parsed.approvers : (Array.isArray(parsed) ? parsed : []);
      return approvers.some((a: HubOrgMember) => Number(a.userId || a.id) === Number(user.id) || (a.email && user.email && a.email.toLowerCase() === user.email.toLowerCase()));
    } catch (_) {}
    return false;
  })();

  const isAssignedReviewer = (() => {
    if (!user?.id) return false;
    const raw = isTemplate ? item.template_approvers : item.approvers;
    if (!raw) return false;
    try {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      const reviewers = Array.isArray(parsed?.reviewers) ? parsed.reviewers : [];
      return reviewers.some((r: HubOrgMember) => Number(r.userId || r.id) === Number(user.id) || (r.email && user.email && r.email.toLowerCase() === user.email.toLowerCase()));
    } catch (_) {}
    return false;
  })();

  const toggle = () => setIsOpen(!isOpen);

  const handleSelect = (action: string) => {
    setIsOpen(false);
    onAction(action, (item.id || item.document_id)!, item.itemType);
  };

  const isDraftItem = statusLower === 'draft' || statusLower === 'archive_draft';
  const isInvolved = isOwner || isUserAssignedToItem(item, user);
  const viewAllLocked = viewAllReadOnly && !isInvolved;

  const canResume = !isAuditor && !isConsultant && !viewAllLocked && (
    item.status === 'archive_draft' ? canObsoleteRow : canEditRow
  ) && (isOwner || isAdminRole || isInvolved);
  const canSeeDelete = !isAuditor && !isConsultant && !viewAllLocked && canDeleteRow && (isOwner || isAdminRole);
  const canPullBack = !isAuditor && !isConsultant && !viewAllLocked && canDeleteRow && (isOwner || isAdminRole);

  const inDraftView = activeTab === 'Draft' || (activeTab === 'In Progress' && isDraftItem);
  const hasDraftActions = inDraftView && (canResume || canSeeDelete || canViewRow);

  const isInProgressAuthorBase = activeTab === 'In Progress' && isAuthor && !isDraftItem;
  const canPublishApproved = canApproveRow && (isAdminRole || isSuper);
  const hasInProgressActions = isInProgressAuthorBase && (
    statusLower === 'archive_reviewed'
      ? (canObsoleteRow || canPullBack)
      : statusLower === 'approved'
        ? (canPublishApproved || canPullBack)
        : canPullBack
  );

  const isReviewStage = statusLower === 'pending_review' || statusLower === 'reviewed' || statusLower === 'pending_archive_review';
  const isApprovalStage = statusLower === 'pending_approval' || statusLower === 'pending_archive_approval';
  const canAssignedReviewAct = !isAuditor && !viewAllLocked && (isApprovalStage ? canApproveRow : canReviewRow);
  const hasAssignedActions =
    activeTab === 'In Progress' &&
    !isDraftItem &&
    !isAuthor &&
    isUserAssignedToItem(item, user) &&
    (canAssignedReviewAct || canViewRow);

  const showUseOnPublished = canCreateDocumentRow && !isAuditor && !isConsultant;
  const showReviseOnPublished = canCreateRow && !isAuditor && !isConsultant;
  const showViewOnPublished = canViewRow || (!isTemplate && canAccessDocumentFiles(user)) || isAuditor;
  const showArchiveOnPublished = canObsoleteRow && !isAuditor && !isConsultant;
  const hasPublishedActions =
    activeTab === 'Published' &&
    (showUseOnPublished || showReviseOnPublished || showViewOnPublished || showArchiveOnPublished);

  const showArchiveEditDraft = activeTab === 'Archived' && statusLower === 'archive_draft' && canResume;
  const showArchiveSubmitForApproval =
    activeTab === 'Archived' &&
    statusLower === 'archive_reviewed' &&
    canObsoleteRow &&
    (isOwner || isAdminRole || isInvolved);
  const showArchiveRevertToDraft =
    activeTab === 'Archived' &&
    statusLower === 'archive_reviewed' &&
    canPullBack;
  const showArchiveReview = activeTab === 'Archived' && statusLower === 'pending_archive_review' && isAssignedReviewer && canReviewRow;
  const showArchiveApprove = activeTab === 'Archived' && statusLower === 'pending_archive_approval' && isAssignedApprover && canApproveRow;
  const showCancelArchive =
    activeTab === 'Archived' &&
    (statusLower === 'archive_draft' || statusLower === 'archive_reviewed' || statusLower === 'pending_archive_approval' || statusLower === 'pending_archive_review') &&
    isAuthor &&
    (canObsoleteRow || canDeleteRow);
  const hasArchivedActions =
    activeTab === 'Archived' &&
    (showArchiveEditDraft || showArchiveSubmitForApproval || showArchiveRevertToDraft || showArchiveReview || showArchiveApprove || showCancelArchive || canViewRow);

  if (!hasDraftActions && !hasInProgressActions && !hasAssignedActions && !hasPublishedActions && !hasArchivedActions) {
    return null; // Don't render dropdown trigger if no options exist
  }

  return (
    <div className="relative inline-block text-left overflow-visible select-none action-menu-trigger">
      <button
        onClick={toggle}
        className="p-1 hover:bg-surface-container-high rounded text-on-surface-variant transition-colors flex items-center justify-center"
        title="More Actions"
      >
        <span className="material-symbols-outlined text-[18px]">more_vert</span>
      </button>

      {isOpen && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setIsOpen(false)} />
          <div className="absolute right-0 mt-1 w-44 bg-surface-container-lowest border border-outline-variant rounded-xl shadow-xl z-50 py-1 text-left overflow-hidden">
            
            {hasDraftActions && (
              (canResume || canSeeDelete) ? (
                <>
                  {canResume && (
                  <button
                    onClick={() => handleSelect(item.status === 'archive_draft' ? 'archive_edit' : 'edit')}
                    className="w-full px-3 py-1.5 text-xs text-on-surface hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center gap-2 border-b border-outline-variant/30 font-semibold"
                  >
                    <span className="material-symbols-outlined text-xs">{item.status === 'archive_draft' ? 'inventory_2' : 'edit'}</span>
                    {item.status === 'archive_draft' ? 'Edit Archive Draft' : (isTemplate ? 'Resume' : 'Edit')}
                  </button>
                  )}
                  {canSeeDelete && (
                  <button
                    onClick={() => handleSelect('delete')}
                    className="w-full px-3 py-1.5 text-xs text-error hover:bg-error/10 transition-colors flex items-center gap-2 font-semibold"
                  >
                    <span className="material-symbols-outlined text-xs text-error">delete</span>
                    Discard
                  </button>
                  )}
                </>
              ) : (
                canViewRow && (
                <button
                  onClick={() => handleSelect('preview')}
                  className="w-full px-3 py-1.5 text-xs text-on-surface hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center gap-2 font-semibold"
                >
                  <span className="material-symbols-outlined text-xs">visibility</span>
                  View Draft
                </button>
                )
              )
            )}

            {hasInProgressActions && (
              <>
                {statusLower === 'archive_reviewed' ? (
                  <>
                    {canObsoleteRow && (
                    <button
                      onClick={() => handleSelect('archive_edit')}
                      className="w-full px-3 py-1.5 text-xs text-amber-800 hover:bg-amber-50 transition-colors flex items-center gap-2 border-b border-outline-variant/30 font-semibold"
                    >
                      <span className="material-symbols-outlined text-xs text-amber-700">inventory_2</span>
                      Submit for Archive Approval
                    </button>
                    )}
                    {canPullBack && (
                    <button
                      onClick={() => handleSelect('revert')}
                      className="w-full px-3 py-1.5 text-xs text-on-surface hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center gap-2 font-semibold"
                    >
                      <span className="material-symbols-outlined text-xs">undo</span>
                      Revert to Archive Draft
                    </button>
                    )}
                  </>
                ) : statusLower === 'approved' ? (
                  <>
                    {canPublishApproved && (
                      <button
                        onClick={() => handleSelect('publish')}
                        className="w-full px-3 py-1.5 text-xs text-on-surface hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center gap-2 border-b border-outline-variant/30 font-semibold"
                      >
                        <span className="material-symbols-outlined text-xs">publish</span>
                        Publish
                      </button>
                    )}
                    {canPullBack && (
                    <button
                      onClick={() => handleSelect('revert')}
                      className="w-full px-3 py-1.5 text-xs text-on-surface hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center gap-2 font-semibold"
                    >
                      <span className="material-symbols-outlined text-xs">undo</span>
                      Revert to Draft
                    </button>
                    )}
                  </>
                ) : (
                  canPullBack && (
                  <button
                    onClick={() => handleSelect('unsubmit')}
                    className="w-full px-3 py-1.5 text-xs text-on-surface hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center gap-2 font-semibold"
                  >
                    <span className="material-symbols-outlined text-xs">cancel</span>
                    Unsubmit
                  </button>
                  )
                )}
              </>
            )}

            {hasAssignedActions && (
              <>
                {canAssignedReviewAct && (
                <button
                  onClick={() => handleSelect('review')}
                  className={`w-full px-3 py-1.5 text-xs text-on-surface hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center gap-2 ${canViewRow ? 'border-b border-outline-variant/30 ' : ''}font-semibold`}
                >
                  <span className="material-symbols-outlined text-xs">rate_review</span>
                  Review
                </button>
                )}
                {canViewRow && (
                <button
                  onClick={() => handleSelect('preview')}
                  className="w-full px-3 py-1.5 text-xs text-on-surface hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center gap-2 font-semibold"
                >
                  <span className="material-symbols-outlined text-xs">visibility</span>
                  View
                </button>
                )}
              </>
            )}

            {hasPublishedActions && (
              <>
                {showUseOnPublished && (
                <button
                  onClick={() => handleSelect('use')}
                  className="w-full px-3 py-1.5 text-xs text-on-surface hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center gap-2 border-b border-outline-variant/30 font-semibold"
                >
                  <span className="material-symbols-outlined text-xs">note_add</span>
                  {isTemplate ? 'Use Template' : 'Use Document'}
                </button>
                )}
                {showReviseOnPublished && (
                <button
                  onClick={() => handleSelect('revise')}
                  className="w-full px-3 py-1.5 text-xs text-on-surface hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center gap-2 border-b border-outline-variant/30 font-semibold"
                >
                  <span className="material-symbols-outlined text-xs">build</span>
                  Revise
                </button>
                )}
                {showViewOnPublished && (
                <button
                  onClick={() => handleSelect('preview')}
                  className="w-full px-3 py-1.5 text-xs text-on-surface hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center gap-2 border-b border-outline-variant/30 font-semibold"
                >
                  <span className="material-symbols-outlined text-xs">visibility</span>
                  {isTemplate ? 'View Template' : 'View Document'}
                </button>
                )}
                {showArchiveOnPublished && (
                  <button
                    onClick={() => handleSelect('archive')}
                    className="w-full px-3 py-1.5 text-xs text-error hover:bg-error/10 transition-colors flex items-center gap-2 font-semibold"
                  >
                    <span className="material-symbols-outlined text-xs text-error">archive</span>
                    Archive
                  </button>
                )}
              </>
            )}

            {hasArchivedActions && (
              <>
                {showArchiveEditDraft && (
                  <button
                    onClick={() => handleSelect('archive_edit')}
                    className="w-full px-3 py-1.5 text-xs text-amber-800 hover:bg-amber-50 transition-colors flex items-center gap-2 border-b border-outline-variant/30 font-semibold"
                  >
                    <span className="material-symbols-outlined text-xs text-amber-700">inventory_2</span>
                    Edit Archive Draft
                  </button>
                )}
                {showArchiveSubmitForApproval && (
                  <button
                    onClick={() => handleSelect('archive_edit')}
                    className="w-full px-3 py-1.5 text-xs text-amber-800 hover:bg-amber-50 transition-colors flex items-center gap-2 border-b border-outline-variant/30 font-semibold"
                  >
                    <span className="material-symbols-outlined text-xs text-amber-700">inventory_2</span>
                    Submit for Archive Approval
                  </button>
                )}
                {showArchiveRevertToDraft && (
                  <button
                    onClick={() => handleSelect('revert')}
                    className="w-full px-3 py-1.5 text-xs text-on-surface hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center gap-2 border-b border-outline-variant/30 font-semibold"
                  >
                    <span className="material-symbols-outlined text-xs">undo</span>
                    Revert to Archive Draft
                  </button>
                )}
                {showArchiveReview && (
                  <>
                    <button
                      onClick={() => handleSelect('review')}
                      className="w-full px-3 py-1.5 text-xs text-emerald-700 hover:bg-emerald-50 transition-colors flex items-center gap-2 border-b border-outline-variant/30 font-semibold"
                    >
                      <span className="material-symbols-outlined text-xs text-emerald-700">check_circle</span>
                      Review Archive
                    </button>
                    <button
                      onClick={() => handleSelect('reject')}
                      className="w-full px-3 py-1.5 text-xs text-error hover:bg-error/10 transition-colors flex items-center gap-2 border-b border-outline-variant/30 font-semibold"
                    >
                      <span className="material-symbols-outlined text-xs text-error">cancel</span>
                      Decline Archive
                    </button>
                  </>
                )}
                {showArchiveApprove && (
                  <>
                    <button
                      onClick={() => handleSelect('approve')}
                      className="w-full px-3 py-1.5 text-xs text-emerald-700 hover:bg-emerald-50 transition-colors flex items-center gap-2 border-b border-outline-variant/30 font-semibold"
                    >
                      <span className="material-symbols-outlined text-xs text-emerald-700">check_circle</span>
                      Approve Archive
                    </button>
                    <button
                      onClick={() => handleSelect('reject')}
                      className="w-full px-3 py-1.5 text-xs text-error hover:bg-error/10 transition-colors flex items-center gap-2 border-b border-outline-variant/30 font-semibold"
                    >
                      <span className="material-symbols-outlined text-xs text-error">cancel</span>
                      Decline Archive
                    </button>
                  </>
                )}
                {showCancelArchive && (
                  <button
                    onClick={() => handleSelect('cancel_archive_request')}
                    className="w-full px-3 py-1.5 text-xs text-on-surface hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center gap-2 border-b border-outline-variant/30 font-semibold"
                  >
                    <span className="material-symbols-outlined text-xs">undo</span>
                    Cancel Archive Request
                  </button>
                )}
                {canViewRow && (
                <button
                  onClick={() => handleSelect('preview')}
                  className="w-full px-3 py-1.5 text-xs text-on-surface hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center gap-2 font-semibold"
                >
                  <span className="material-symbols-outlined text-xs">visibility</span>
                  View
                </button>
                )}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}


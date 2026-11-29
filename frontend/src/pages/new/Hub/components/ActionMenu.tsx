/**
 * @file ActionMenu.jsx
 * @description Premium action dropdown menu for table list rows and card items
 * @dependencies react, useAuth
 * @author Codegen
 */

import React, { useState } from 'react';
import { useAuth } from '../../../../utils/authService';
import type { DashboardItem, DashboardTab, HubOrgMember } from '../hubTypes';
import { hasPermission } from '../../../../utils/permissions';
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

  // Old: const isAuthor = user ? (Number(item.created_by) === Number(user.id) || user.role === 'admin') : false;
  // Now every action follows a row of the RBAC dashboard matrix. "Owner or admin" stays as the ownership rule: the owner,
  // or someone with org-wide user management (what role 'admin' used to mean), may act on the item.
  const kind = isTemplate ? 'templates' : 'documents';
  const isAdminLike = hasPermission(user, 'users.manage');
  const isAuthor = user ? (Number(item.created_by) === Number(user.id) || isAdminLike) : false;
  // Document ownership for Resume/Discard: the creator, or a super admin.
  // users.manage (org-wide user management) must NOT grant document actions.
  const isOwner = user ? Number(item.created_by) === Number(user.id) : false;
  const isSuper = user?.isSuperAdmin === true;
  const canEditRow = hasPermission(user, `${kind}.edit`);
  const canApproveRow = hasPermission(user, `${kind}.approve`);
  const canObsoleteRow = hasPermission(user, `${kind}.obsolete`);
  const canCreateDocumentRow = hasPermission(user, 'documents.create');
  // Old: user?.role !== 'viewer'. A read-only user holds none of the create / edit rows.
  const canWorkOnPublished = canCreateDocumentRow || canEditRow;
  const statusLower = String(item.status || '').toLowerCase();

  (() => {
    if (!user?.id) return false;
    if (user.role === 'admin' || (user.role as string) === 'superadmin') return true;
    const raw = isTemplate ? item.template_approvers : item.approvers;
    if (!raw) return false;
    try {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      const approvers = Array.isArray(parsed?.approvers) ? parsed.approvers : (Array.isArray(parsed) ? parsed : []);
      return approvers.some((a: HubOrgMember) => Number(a.userId || a.id) === Number(user.id) || (a.email && user.email && a.email.toLowerCase() === user.email.toLowerCase()));
    } catch (_) {}
    return false;
  })();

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

  // Determine if there are any options to display
  const isDraftItem = statusLower === 'draft' || statusLower === 'archive_draft';
  const hasDraftActions = (activeTab === 'Draft' || (activeTab === 'In Progress' && isDraftItem));
  const hasInProgressActions = activeTab === 'In Progress' && isAuthor && !isDraftItem;
  // Auditors are read-only: on Published they get a menu with only View Document.
  const isAuditor = getActiveRbacKey(user) === 'temporary_view';
  const roleKey = getActiveRbacKey(user);
  const isConsultant = roleKey === 'consultant';
  // Reviewer covers the legacy role and its RBAC key (legacy 'reviewer' maps to 'review_approval').
  // Admin is the RBAC role key, not merely users.manage (a leaked users.manage grant must not qualify).
  const isAdminRole = roleKey === 'org_admin' || roleKey === 'super_admin' || roleKey === 'admin';
  // Assigned non-authors (consultant/reviewer in the workflow) get View + Review on
  // non-draft In Progress items — but never Unsubmit or Reassign.
  const hasAssignedActions = activeTab === 'In Progress' && !isDraftItem && !isAuthor && isUserAssignedToItem(item, user);
  // Unsubmit stays for Admin/SuperAdmin + Author (own): never Auditor/Consultant/Reviewer.
  // Admin is the RBAC role, not merely users.manage (a leaked grant must not qualify).
  const canUnsubmit = (isOwner || isSuper || isAdminRole) && !isAuditor && !isConsultant; // reviewer is not blocked by role: follows ownership + matrix
  // Resume/Discard ride ownership, super-admin, or the document's own matrix rows —
  // never users.manage alone. A reviewer with no documents.edit/delete who did not
  // create the item gets View only.
  // "View all" never bypasses this: with the toggle on, rows the user is not
  // involved in (neither creator nor assigned) stay view-only.
  const isInvolved = isOwner || isUserAssignedToItem(item, user);
  const viewAllLocked = viewAllReadOnly && !isInvolved;
  const canResume = !isAuditor && !viewAllLocked && (isOwner || isSuper || isAdminRole || (isInvolved && hasPermission(user, `${kind}.edit`))); // Task 3: the edit permission alone is not enough, the user must be involved (owner / assigned)
  // Client rule: only the author (owner), an admin or a super admin sees Discard. A role permission alone (e.g. an author
        // holding templates.delete_draft) must not show it on someone else's draft: the backend rejects that.
        const canSeeDelete = !isAuditor && !viewAllLocked && (isSuper || (hasPermission(user, isTemplate ? 'templates.delete_draft' : 'documents.delete') && (isOwner || isAdminRole))); // follows the matrix row (Document / Template Delete)
  // Old: const hasPublishedActions = activeTab === 'Published' && user?.role !== 'viewer';
  // Client notes: on Published, anybody holding the view permission gets a read-only "View ..." menu (never edit / delete).
  const canViewRow = hasPermission(user, `${kind}.view`);
  const hasPublishedActions = activeTab === 'Published' && (canWorkOnPublished || isAuditor || canViewRow);
  const hasArchivedActions = activeTab === 'Archived';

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
            
            {(activeTab === 'Draft' || (activeTab === 'In Progress' && isDraftItem)) && (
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
                    Delete
                  </button>
                  )}
                </>
              ) : (
                <button
                  onClick={() => handleSelect('preview')}
                  className="w-full px-3 py-1.5 text-xs text-on-surface hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center gap-2 font-semibold"
                >
                  <span className="material-symbols-outlined text-xs">visibility</span>
                  View Draft
                </button>
              )
            )}

            {activeTab === 'In Progress' && isAuthor && !isDraftItem && (
              <>
                {statusLower === 'archive_reviewed' ? (
                  <>
                    <button
                      onClick={() => handleSelect('archive_edit')}
                      className="w-full px-3 py-1.5 text-xs text-amber-800 hover:bg-amber-50 transition-colors flex items-center gap-2 border-b border-outline-variant/30 font-semibold"
                    >
                      <span className="material-symbols-outlined text-xs text-amber-700">inventory_2</span>
                      Submit for Archive Approval
                    </button>
                    <button
                      onClick={() => handleSelect('revert')}
                      className="w-full px-3 py-1.5 text-xs text-on-surface hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center gap-2 font-semibold"
                    >
                      <span className="material-symbols-outlined text-xs">undo</span>
                      Revert to Archive Draft
                    </button>
                  </>
                ) : statusLower === 'approved' ? (
                  <>
                    {/* Client rule: only an Admin / Super Admin publishes (documents and templates); approvers do not. */}
                    {canApproveRow && (isAdminRole || isSuper) && (
                      <button
                        onClick={() => handleSelect('publish')}
                        className="w-full px-3 py-1.5 text-xs text-on-surface hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center gap-2 border-b border-outline-variant/30 font-semibold"
                      >
                        <span className="material-symbols-outlined text-xs">publish</span>
                        Publish
                      </button>
                    )}
                    <button
                      onClick={() => handleSelect('revert')}
                      className="w-full px-3 py-1.5 text-xs text-on-surface hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center gap-2 font-semibold"
                    >
                      <span className="material-symbols-outlined text-xs">undo</span>
                      Revert to Draft
                    </button>
                  </>
                ) : (
                  canUnsubmit && (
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
                <button
                  onClick={() => handleSelect('review')}
                  className="w-full px-3 py-1.5 text-xs text-on-surface hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center gap-2 border-b border-outline-variant/30 font-semibold"
                >
                  <span className="material-symbols-outlined text-xs">rate_review</span>
                  Review
                </button>
                <button
                  onClick={() => handleSelect('preview')}
                  className="w-full px-3 py-1.5 text-xs text-on-surface hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center gap-2 font-semibold"
                >
                  <span className="material-symbols-outlined text-xs">visibility</span>
                  View
                </button>
              </>
            )}

            {/* Old: user?.role !== 'viewer' */}
            {activeTab === 'Published' && (canWorkOnPublished || isAuditor || canViewRow) && (
              <>
                {canCreateDocumentRow && !isAuditor && (
                <button
                  onClick={() => handleSelect('use')}
                  className="w-full px-3 py-1.5 text-xs text-on-surface hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center gap-2 border-b border-outline-variant/30 font-semibold"
                >
                  <span className="material-symbols-outlined text-xs">note_add</span>
                  {isTemplate ? 'Use Template' : 'Use Document'}
                </button>
                )}
                {canEditRow && !isAuditor && (
                <button
                  onClick={() => handleSelect('revise')}
                  className="w-full px-3 py-1.5 text-xs text-on-surface hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center gap-2 border-b border-outline-variant/30 font-semibold"
                >
                  <span className="material-symbols-outlined text-xs">build</span>
                  Revise
                </button>
                )}
                <button
                  onClick={() => handleSelect('preview')}
                  className="w-full px-3 py-1.5 text-xs text-on-surface hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center gap-2 border-b border-outline-variant/30 font-semibold"
                >
                  <span className="material-symbols-outlined text-xs">visibility</span>
                  {isTemplate ? 'View Template' : 'View Document'}
                </button>
                {/* Old: user?.role === 'admin' */}
                {canObsoleteRow && !isAuditor && (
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

            {activeTab === 'Archived' && (
              <>
                {statusLower === 'pending_archive_review' && isAssignedReviewer && (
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
                {statusLower === 'pending_archive_approval' && isAssignedApprover && (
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
                {(statusLower === 'pending_archive_approval' || statusLower === 'pending_archive_review') && (isAuthor || isAdminLike) && (
                  <button
                    onClick={() => handleSelect('cancel_archive_request')}
                    className="w-full px-3 py-1.5 text-xs text-on-surface hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center gap-2 border-b border-outline-variant/30 font-semibold"
                  >
                    <span className="material-symbols-outlined text-xs">undo</span>
                    Cancel Archive Request
                  </button>
                )}                <button
                  onClick={() => handleSelect('preview')}
                  className="w-full px-3 py-1.5 text-xs text-on-surface hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center gap-2 font-semibold"
                >
                  <span className="material-symbols-outlined text-xs">visibility</span>
                  View
                </button>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}


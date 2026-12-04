import React, { useRef, useState, useEffect } from 'react';
import { hasPermission, canAccessDocumentFiles, canEditEntity, canCommentEntity, isAdminActor } from '../../utils/permissions';
import apiClient from '../../api/apiClient';
import { Tabs, Spin, Card, Row, Col, Button, Badge, Tooltip, Tag } from 'antd';
import moment from 'moment';

import '../Home/components/Dashboard/Templates/CommentsSuggestionsFixes.css';
import './TemplatePreview.css';

import { useDocumentWorkflowPreviewState } from './hooks/useDocumentWorkflowPreviewState';
import { useDocumentWorkflowActions } from './hooks/useDocumentWorkflowActions';
import { useDocumentWorkflowContent } from './hooks/useDocumentWorkflowContent';

import TemplatePreviewHeader from './components/TemplatePreviewHeader';
import TemplateOverviewTab from './tabs/TemplateOverviewTab';
import OverviewProgressTab from './tabs/OverviewProgressTab';
import TemplateContentTab from './tabs/TemplateContentTab';
import TemplateStructureTab from './tabs/TemplateStructureTab';
import TemplateApproversTab from './tabs/TemplateApproversTab';
import TemplateActivityTab from './tabs/TemplateActivityTab';
import TemplateNotesTab from './tabs/TemplateNotesTab';
import RejectionModal from './modals/RejectionModal';
import TemplateApproversModal from '../Home/components/Dashboard/Templates/CreateTemplate/components/TemplateApproversModal';
import UnaddressedCommentsWarningModal from './modals/UnaddressedCommentsWarningModal';
import { hasUnaddressedItems } from './utils/unaddressedCommentsHelper';
import { isLockedByReviewStage } from './utils/reviewerEditAccess';
import { decideRelatedPublish } from '../../utils/relatedDocumentsPublish';
import useWorkflowNavigationGuard from './hooks/useWorkflowNavigationGuard';
import ReviewPendingModal from './modals/ReviewPendingModal';
import { FileTextOutlined, FileSearchOutlined, InfoCircleOutlined, TeamOutlined, EditOutlined, MessageOutlined, HistoryOutlined, PaperClipOutlined, BookOutlined } from '@ant-design/icons';
import { successAlert, errorAlert, toastAlert, warningAlert } from '../../utils/alerts';
import { getMissingMandatoryDepartments } from '../../utils/mandatoryApprovers';
import { asApiError } from '../../utils/apiError';
import type { AuthUser } from '../../types';
import type { HubOrgMember } from '../../pages/new/Hub/hubTypes';
import type { PreviewItem } from '../new/tailwind/UnifiedPreviewModal/previewTypes';
import type { PreviewApprover, PreviewCategory } from './previewItemTypes';
import type { CleanViewMode } from './components/TemplatePreviewHeader';
import AttachmentsTab from './tabs/AttachmentsTab';
import ReferencesTab from './tabs/ReferencesTab';
import TemplateImpactTab from './tabs/TemplateImpactTab';
import DocumentRevisionHistoryTab from './tabs/DocumentRevisionHistoryTab';
import { useDirectApprovalWarning } from '../shared/DirectApprovalWarning';
import { defaultDueDatePickerValue } from '../../utils/defaultDueDate';

// Document statuses that stop editing. 'pending_review' and 'reviewed' are NOT here: reviewers can keep editing, and typing
// on a 'reviewed' document sends it back to 'pending_review' (the backend does that on save).
const LOCKED_DOCUMENT_STATUSES = ['pending_approval', 'approved', 'published', 'active', 'revised', 'archived', 'old'];

const { TabPane } = Tabs;

/** Reviewers and approvers chosen for the document in the approvers modal. */
interface ChosenApprovers {
  reviewers: PreviewApprover[];
  approvers: PreviewApprover[];
}

interface DocumentPreviewProps {
  /** The document row to preview. */
  document: PreviewItem | null;
  categories: PreviewCategory[];
  users: HubOrgMember[];
  departments: any[];
  currentUser?: AuthUser | null;
  /** Closes the preview (also called after a successful workflow action). */
  onCancel: () => void;
  onRevise?: () => void;
  onArchive?: () => void;
  readOnly?: boolean;
  /** Opened from a reference link: everything is read-only. */
  isReferenceView?: boolean;
}

/**
 * Same UI as TemplatePreview; loads/saves document workflow via /api/get_document and /api/update_document_content.
 */
const DocumentPreview = ({
  document: documentRow,
  categories = [],
  users = [],
  departments = [],
  currentUser,
  onCancel,
  onRevise,
  onArchive,
  readOnly = false,
  isReferenceView = false
}: DocumentPreviewProps) => {
  const pagesContainerRef = useRef<HTMLDivElement>(null);

  const {
    parsedTemplate,
    setParsedTemplate,
    initialData,
    loading
  } = useDocumentWorkflowPreviewState(documentRow, currentUser);

  const {
    isReviewing,
    isApproving,
    isRejecting,
    rejectionComment,
    setRejectionComment,
    showRejectionModal,
    setShowRejectionModal,
    handleReview,
    handleApprove,
    handleReject,
    updateMetadata,
    handleReassign,
    handleRevertReviewersStatus
  } = useDocumentWorkflowActions(parsedTemplate, setParsedTemplate, currentUser);

  // Review stage: the page is open, but only an assigned reviewer may type (see utils/reviewerEditAccess.ts).
  // The content (editor and its autosave) uses this; the header buttons keep using `readOnly`.
  const canEditDoc = canEditEntity(currentUser, 'document', parsedTemplate);
  const canCommentDoc = canCommentEntity(currentUser, 'document', parsedTemplate);
  const contentLocked = readOnly || isLockedByReviewStage(parsedTemplate, currentUser, isReferenceView) || !canEditDoc;

  const {
    contentLoaded,
    contentHtml,
    setContentHtml,
    comments,
    suggestions,
    logo,
    setLogo,
    headerHTML,
    footerHTML,
    setHeaderHTML,
    setFooterHTML,
    logoText,
    setLogoText,
    logoTextRight,
    setLogoTextRight,
    orientation,
    setOrientation,
    paperSize,
    setPaperSize,
    pagesState,
    setPagesState,
    isSaving,
    manualSaveContent,
    handleCommentsChange,
    handleSuggestionsChange,
    references,
    handleReferencesChange,
    manualReferences,
    handleManualReferencesChange,
    lastTypingTimeRef,
    emitCommentAdd,
    emitCommentUpdate,
    emitCommentDelete,
    emitSuggestionAdd,
    emitSuggestionUpdate,
    emitSuggestionDelete
  } = useDocumentWorkflowContent(parsedTemplate, initialData, currentUser, pagesContainerRef, setParsedTemplate, contentLocked);

  const isAuthor = currentUser && parsedTemplate ? String(currentUser.id) === String(parsedTemplate.created_by) : false;
  const isAdminUser = isAdminActor(currentUser);
  const isTemporaryView = Boolean(
    currentUser?.accessLevel?.key === 'temporary_view' ||
    (currentUser as { activeRoleKeys?: string[] } | null | undefined)?.activeRoleKeys?.includes('temporary_view')
  );
  // Attachments (files / videos): author or admin as before, plus any role holding "Document Create" in the matrix (the upload
  // route itself requires documents.create), also while the document is in review (client, 2026-11-21: reviewers / approvers
  // must be able to add them).
  const canEditAttachments = Boolean(
    !readOnly &&
    hasPermission(currentUser, 'documents.create') &&
    (isAuthor || isAdminUser || hasPermission(currentUser, 'documents.create')) &&
    ['draft', 'pending_revision', 'pending_review', 'in_review', 'reviewed', 'pending_approval'].includes(parsedTemplate?.status)
  );
  const canEditReferences = canEditAttachments; // Same logic as attachments

  const [documentApproversModalVisible, setDocumentApproversModalVisible] = useState(false);
  // Warns (one line) when the document is sent directly for approval, i.e. before its review is finished.
  const { guardDirectApproval, directApprovalWarning } = useDirectApprovalWarning('document');
  const [approverType, setApproverType] = useState('review');
  const [sharedDueDate, setSharedDueDate] = useState<any>(defaultDueDatePickerValue);
  const isApprovalStage = ['pending_approval', 'approved'].includes(String(parsedTemplate?.status || '').toLowerCase());
  const [cleanView, setCleanView] = useState<CleanViewMode>(() => isApprovalStage ? 'accepted' : false);

  // Navigation Guard for Reviewers / Approvers
  const {
    modalVisible: reviewGuardModalVisible,
    pendingInfo: reviewGuardPendingInfo,
    guardNavigation,
    handleStay: handleReviewGuardStay,
    handleLeaveAnyway: handleReviewGuardLeave
  } = useWorkflowNavigationGuard(parsedTemplate, currentUser);

  const handleGuardedCancel = React.useCallback(() => {
    guardNavigation(onCancel);
  }, [guardNavigation, onCancel]);
  const [documentWorkflowApprovers, setDocumentWorkflowApprovers] = useState<ChosenApprovers>({
    reviewers: [],
    approvers: []
  });

  // Warning modal — shown before approval modal when unaddressed items exist
  const [warningModalVisible, setWarningModalVisible] = useState(false);
  const [pendingApprovalFn, setPendingApprovalFn] = useState<(() => void) | null>(null);




  // Sync workflow approvers from parsedTemplate if they exist
  useEffect(() => {
    if (parsedTemplate?.template_approvers) {
      setDocumentWorkflowApprovers(parsedTemplate.template_approvers);
    }
  }, [parsedTemplate]);

  // Default clean view with accepted suggestions when in approval status
  useEffect(() => {
    const s = String(parsedTemplate?.status || '').toLowerCase();
    if (s === 'pending_approval' || s === 'approved') {
      setCleanView('accepted');
    }
  }, [parsedTemplate?.status]);

  // Same rule as the header's Circulate Document menu (author or admin, with the create permission, not a reference view).
  const canCirculateHere = !isReferenceView
    && !['archived', 'old'].includes(String(parsedTemplate?.status || '').toLowerCase())
    && !!currentUser && !!parsedTemplate
    && (String(currentUser.id) === String(parsedTemplate.created_by) || String(currentUser.id) === String(parsedTemplate.user_id) || hasPermission(currentUser, 'users.manage'))
    && hasPermission(currentUser, 'documents.create');

  const handleAddDocumentApprover = (userId: string | number) => {
    const u = users.find((x) => x.id === userId);
    if (!u) return;
    const newApprover = {
      userId,
      name: `${u.first_name} ${u.last_name}`,
      email: u.email,
      department: u.department || '',
      role: approverType === 'review' ? 'document_reviewer' : 'document_approver',
      status: 'pending',
      dueDate: sharedDueDate
    };
    const targetArray = approverType === 'review' ? 'reviewers' : 'approvers';
    if (!documentWorkflowApprovers[targetArray].some((a) => a.userId === userId)) {
      // Same path as the Approvers tab: updates the modal list, the tab list and the saved workflow together.
      void handleWorkflowApproversChange((prev) => ({
        ...prev,
        [targetArray]: [...prev[targetArray], newApprover]
      }));
    }
  };

  const handleRemoveDocumentApprover = (userId: string | number) => {
    const targetArray = approverType === 'review' ? 'reviewers' : 'approvers';
    // Same path as the Approvers tab (see handleAddDocumentApprover): the tab list must lose the person too.
    void handleWorkflowApproversChange((prev) => ({
      ...prev,
      [targetArray]: prev[targetArray].filter((a) => a.userId !== userId)
    }));
  };

  const handleWorkflowApproversChange = async (updater: ChosenApprovers | ((prev: ChosenApprovers) => ChosenApprovers)) => {
    let newWorkflow: ChosenApprovers | undefined;
    setDocumentWorkflowApprovers((prev) => {
      newWorkflow = typeof updater === 'function' ? updater(prev) : updater;
      return newWorkflow;
    });

    const docId = parsedTemplate?.document_id || parsedTemplate?.id;
    if (docId && newWorkflow) {
      try {
        await apiClient.put(`/api/update_document/${docId}`, {
          approvers: newWorkflow
        });
        setParsedTemplate(prev => ({
          ...prev,
          template_approvers: newWorkflow
        }));
      } catch (e) {
        console.error("Failed to save updated workflow approvers", e);
      }
    }
  };

  const persistDocumentWorkflow = async (status: string) => {
    const documentId = parsedTemplate?.document_id || parsedTemplate?.id;
    if (!documentId) return;

    let workflowForSubmit = { ...documentWorkflowApprovers };
    if (status !== 'published') {
      // Resubmission gives the people who must act now a clean slate (pending, no old decision).
      // Going to approval, the reviewers have already done their part: keep their "Reviewed" status,
      // only the approvers start over. (Resetting the reviewers here made finished reviews show "pending".)
      if (status !== 'pending_approval') {
        workflowForSubmit.reviewers = (workflowForSubmit.reviewers || []).map((a) => {
          const { rejectedAt, reviewedAt, approvedAt, comment: _comment, ...rest } = a;
          return {
            ...rest,
            status: 'pending',
            dueDate: sharedDueDate || a.dueDate
          };
        });
      }
      workflowForSubmit.approvers = (workflowForSubmit.approvers || []).map((a) => {
        const { rejectedAt, reviewedAt, approvedAt, comment: _comment, ...rest } = a;
        return {
          ...rest,
          status: 'pending',
          dueDate: sharedDueDate || a.dueDate
        };
      });
    }

    try {
      const body = {
        status: status,
        approvers: workflowForSubmit
      };
      
      const res = await apiClient.put(`/api/update_document/${documentId}`, body);
      if (res.data?.success || res.status === 200) {
        setParsedTemplate(prev => ({
          ...prev,
          status: status,
          template_approvers: workflowForSubmit
        }));
        return true;
      }
    } catch (error) {
      console.error('Error updating document workflow:', error);
      errorAlert('Update Failed', asApiError(error).response?.data?.message || 'Failed to update document workflow status.');
    }
    return false;
  };

  const handleSubmitWorkflow = async (status: string) => {
    // Save current content first
    await manualSaveContent();

    if (status === 'draft') {
      const ok = await persistDocumentWorkflow('draft');
      if (ok) {
        await toastAlert('Document saved as draft');
        return true;
      }
      return false;
    }

    if (status === 'published') {
      // Related documents (client's feature): a linked document waits for its group, an approved group publishes together.
      const documentIdToPublish = parsedTemplate?.document_id || parsedTemplate?.id;
      if (documentIdToPublish) {
        const { decision } = await decideRelatedPublish(documentIdToPublish);
        if (decision === 'group') {
          setParsedTemplate((prev) => ({ ...prev, status: 'published' }));
          return true;
        }
        if (decision === 'blocked' || decision === 'cancelled') return false;
      }

      const ok = await persistDocumentWorkflow('published');
      if (ok) {
        await successAlert('Document Published', 'The document has been published successfully.');
        return true;
      }
      return false;
    }

    const ok = await persistDocumentWorkflow(status);
    if (ok) {
      const actionText = status === 'pending_review' ? 'Review' : 'Approval';
      await successAlert('Document Submitted', `Document submitted for ${actionText} successfully`);
      return true;
    }
    return false;
  };

  const getCategoryDetails = (categoryId: string | number) => {
    return categories.find((c) => c.category_id === categoryId) || {};
  };

  const getCurrentUsersToShow = (): any[] => {
    if (!parsedTemplate?.template_approvers) return [];

    const status = parsedTemplate.status;
    const { reviewers = [], approvers = [] } = parsedTemplate.template_approvers;

    if (status === 'pending_review' || status === 'reviewed') {
      return reviewers;
    } else if (status === 'pending_approval' || status === 'approved' || status === 'rejected') {
      return approvers;
    } else if (status === 'draft' || status === 'pending_revision') {
      // For drafts: show all configured users (from template) so author can see the workflow
      return [...reviewers, ...approvers];
    }

    return [];
  };


  // Header menu and the Approvers tab button share this: review / approval open the approvers modal first.
  const handleHeaderSubmit = async (status: string) => {
      if (status === 'draft') {
        const ok = await handleSubmitWorkflow('draft');
        if (ok && onCancel) onCancel();
      } else if (status === 'published') {
        const ok = await handleSubmitWorkflow('published');
        if (ok && onCancel) onCancel();
      } else if (status === 'pending_approval') {
        const openModal = () => {
          setApproverType('approval');
          if (!sharedDueDate) {
            const list = documentWorkflowApprovers?.approvers || parsedTemplate?.template_approvers?.approvers || [];
            const existingDue = list.find((a: PreviewApprover) => a.dueDate)?.dueDate || parsedTemplate?.due_date || parsedTemplate?.dueDate;
            if (existingDue && moment(existingDue).isValid() && moment(existingDue).isSameOrAfter(moment().startOf('day'))) {
              setSharedDueDate(moment(existingDue));
            }
          }
          setDocumentApproversModalVisible(true);
        };
        if (hasUnaddressedItems({ comments, suggestions })) {
          setPendingApprovalFn(() => openModal);
          setWarningModalVisible(true);
        } else {
          openModal();
        }
      } else {
        const targetType = status === 'pending_review' ? 'review' : 'approval';
        setApproverType(targetType);
        if (!sharedDueDate) {
          const list = targetType === 'review'
            ? (documentWorkflowApprovers?.reviewers || parsedTemplate?.template_approvers?.reviewers || [])
            : (documentWorkflowApprovers?.approvers || parsedTemplate?.template_approvers?.approvers || []);
          const existingDue = list.find((a: PreviewApprover) => a.dueDate)?.dueDate || parsedTemplate?.due_date || parsedTemplate?.dueDate;
          if (existingDue && moment(existingDue).isValid() && moment(existingDue).isSameOrAfter(moment().startOf('day'))) {
            setSharedDueDate(moment(existingDue));
          }
        }
        setDocumentApproversModalVisible(true);
      }
  };

  // The "Submit for Approval" button at the end of the Approvers tab: it does what the modal's own Submit button does
  // (mandatory-department check, "directly for approval" popup, then submit with the people already chosen) without opening the modal.
  const submitApprovalFromTab = () => {
    const missing = getMissingMandatoryDepartments(parsedTemplate?.required_approvers, documentWorkflowApprovers.approvers);
    if (missing.length > 0) {
      warningAlert('Mandatory Approvers Missing', `You cannot send this document for approval. Please select an approver from each mandatory department: ${missing.join(', ')}.`);
      return;
    }
    if (documentWorkflowApprovers.approvers.length === 0) {
      errorAlert('Submission Failed', 'Please select at least one approver');
      return;
    }
    const run = () => guardDirectApproval(
      String(parsedTemplate?.status || '').toLowerCase() !== 'reviewed',
      async () => {
        // The due date is the one already on the approvers (or the one picked before); without any, the modal is the place to set it.
        const savedDue = documentWorkflowApprovers.approvers.find((a: PreviewApprover) => a.dueDate)?.dueDate as string | undefined;
        const existingDue = sharedDueDate || (savedDue ? moment(savedDue) : null);
        if (!existingDue || !moment(existingDue).isValid()) {
          errorAlert('Submission Failed', 'Please select a due date');
          setApproverType('approval');
          setDocumentApproversModalVisible(true);
          return;
        }
        setApproverType('approval');
        setSharedDueDate(moment(existingDue));
        const ok = await handleSubmitWorkflow('pending_approval');
        if (ok) onCancel();
      }
    );
    if (hasUnaddressedItems({ comments, suggestions })) {
      setPendingApprovalFn(() => run);
      setWarningModalVisible(true);
    } else {
      run();
    }
  };

  if (!documentRow) {
    return null;
  }

  return (
    <div className="create-template-tabs">
      <div className={`template-page ${cleanView ? `clean-view clean-view-${cleanView === 'rejected' ? 'rejected' : 'accepted'}` : ''}`}>
        <div className="template-page-content">
          {loading || !parsedTemplate ? (
            <div style={{ textAlign: 'center', padding: '40px 0' }}>
              <Spin size="large" />
              <div style={{ marginTop: 16 }}>Loading document...</div>
            </div>
          ) : (
            <div className="template-content">
              <Tabs 
                defaultActiveKey="content" 
                type="card"
                tabBarExtraContent={
                  <TemplatePreviewHeader
                    isDocument={true}
                    parsedTemplate={parsedTemplate}
                    currentUser={currentUser}
                    onCancel={handleGuardedCancel}
                    onRevise={onRevise}
                    onArchive={onArchive}
                    readOnly={readOnly}
                    isReferenceView={isReferenceView}
                    manualSaveContent={manualSaveContent}
                    isSaving={isSaving}
                    users={users}
                    handleReassign={handleReassign}
                    handleRevertReviewersStatus={() => { handleRevertReviewersStatus(null); }}
                    departments={departments}
                    handleReview={async () => {
                      await manualSaveContent();
                      await handleReview();
                    }}
                    handleApprove={async () => {
                      await manualSaveContent();
                      const ok = await handleApprove();
                      if (ok) onCancel();
                    }}
                    handleReject={async () => {
                      await manualSaveContent();
                      const ok = await handleReject();
                      if (ok) onCancel();
                    }}
                    setShowRejectionModal={setShowRejectionModal}
                    isReviewing={isReviewing}
                    isApproving={isApproving}
                    isRejecting={isRejecting}
                    handleSubmit={handleHeaderSubmit}
                    cleanView={cleanView}
                    setCleanView={setCleanView}
                  />
                }
              >
                {!isTemporaryView && (
                <TabPane 
                  tab={<span><FileTextOutlined /> Overview</span>} 
                  key="overview"
                >
                  <TemplateOverviewTab
                    parsedTemplate={parsedTemplate}
                    getCategoryDetails={getCategoryDetails}
                    categories={categories}
                    updateMetadata={updateMetadata}
                    isAuthor={isAuthor}
                    currentUser={currentUser}
                    users={users}
                    entityLabel="Document"
                  />
                </TabPane>
                )}

                {!isTemporaryView && (
                <TabPane 
                  tab={<span><HistoryOutlined /> Overview Progress</span>} 
                  key="overviewProgress"
                >
                  <OverviewProgressTab
                    parsedTemplate={parsedTemplate}
                    users={users}
                    departments={departments}
                    categories={categories}
                    entityLabel="Document"
                  />
                </TabPane>
                )}

                <TabPane 
                  tab={<span><EditOutlined /> Content</span>} 
                  key="content"
                >
                  {!contentLoaded ? (
                    <div style={{ textAlign: 'center', padding: '100px 0' }}>
                      <Spin size="large" />
                      <div style={{ marginTop: 16 }}>Loading editor content...</div>
                    </div>
                  ) : (
                    <TemplateContentTab
                      isDocument={true}
                      parsedTemplate={parsedTemplate}
                      contentHtml={contentHtml}
                      loading={loading}
                      comments={comments}
                      suggestions={suggestions}
                      logo={logo}
                      headerHTML={headerHTML}
                      footerHTML={footerHTML}
                      logoText={logoText}
                      logoTextRight={logoTextRight}
                      orientation={orientation}
                      paperSize={paperSize}
                      pagesState={pagesState}
                      setHeaderHTML={setHeaderHTML}
                      setFooterHTML={setFooterHTML}
                      setLogoText={setLogoText}
                      setLogoTextRight={setLogoTextRight}
                      setLogo={setLogo}
                      setOrientation={setOrientation}
                      setPaperSize={setPaperSize}
                      setPagesState={setPagesState}
                      currentUser={currentUser}
                      userRole={(() => {
                        const role =
                          currentUser && parsedTemplate
                            ? String(currentUser.id) === String(parsedTemplate.created_by)
                              ? 'author'
                              : 'viewer'
                            : 'viewer';
                        return role;
                      })()}
                      setContentHtml={setContentHtml}
                      handleCommentsChange={handleCommentsChange}
                      handleSuggestionsChange={handleSuggestionsChange}
                      references={references}
                      handleReferencesChange={handleReferencesChange}
                      pagesContainerRef={pagesContainerRef}
                      lastTypingTimeRef={lastTypingTimeRef}
                      emitCommentAdd={emitCommentAdd}
                      emitCommentUpdate={emitCommentUpdate}
                      emitCommentDelete={emitCommentDelete}
                      emitSuggestionAdd={emitSuggestionAdd}
                      emitSuggestionUpdate={emitSuggestionUpdate}
                      emitSuggestionDelete={emitSuggestionDelete}
                      handleReview={async () => {
                        await manualSaveContent();
                        await handleReview();
                      }}
                      handleApprove={async () => {
                        await manualSaveContent();
                        const ok = await handleApprove();
                        if (ok) onCancel();
                      }}
                      setShowRejectionModal={setShowRejectionModal}
                      isReviewing={isReviewing}
                      isApproving={isApproving}
                      isRejecting={isRejecting}
                      readOnly={contentLocked || isReferenceView || LOCKED_DOCUMENT_STATUSES.includes(String(parsedTemplate?.status || documentRow?.status || '').toLowerCase())}
                      canComment={canCommentDoc}
                      isReferenceView={isReferenceView}
                    />
                  )}
                </TabPane>

                {!isTemporaryView && (
                <TabPane 
                  tab={<span><FileTextOutlined /> Structure</span>} 
                  key="structure"
                >
                  <TemplateStructureTab parsedTemplate={parsedTemplate} references={references} />
                </TabPane>
                )}

                <TabPane
                  tab={<span><HistoryOutlined /> Rev History</span>}
                  key="revHistory"
                >
                  <DocumentRevisionHistoryTab documentId={parsedTemplate?.document_id || parsedTemplate?.id} />
                </TabPane>

                <TabPane 
                  tab={<span><TeamOutlined /> {isTemporaryView ? 'Approver' : 'Approvers'}</span>} 
                  key="approvers"
                >
                  <TemplateApproversTab 
                    parsedTemplate={parsedTemplate}
                    departments={departments}
                    users={users}
                    getCurrentUsersToShow={getCurrentUsersToShow}
                    workflowApprovers={documentWorkflowApprovers}
                    setWorkflowApprovers={handleWorkflowApproversChange}
                    isAuthor={currentUser && parsedTemplate ? String(currentUser.id) === String(parsedTemplate.created_by) : false}
                    isAdmin={isAdminUser}
                    reviewerRoleSlug="document_reviewer"
                    approverRoleSlug="document_approver"
                  />
                  {canCirculateHere && (
                    <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '16px 0 8px' }}>
                      <Button type="primary" onClick={submitApprovalFromTab}>
                        Submit for Approval
                      </Button>
                    </div>
                  )}
                </TabPane>

                {!isTemporaryView && (
                <TabPane 
                  tab={<span><HistoryOutlined /> Activity</span>} 
                  key="activity"
                >
                  <TemplateActivityTab 
                    comments={comments}
                    suggestions={suggestions}
                    references={references}
                  />
                </TabPane>
                )}

                {!isTemporaryView && (
                <TabPane 
                  tab={<span><MessageOutlined /> Notes</span>} 
                  key="notes"
                >
                  <TemplateNotesTab 
                    parsedTemplate={parsedTemplate} 
                    associationType="document"
                    currentUser={currentUser}
                    readOnly={isReferenceView || ['archived', 'old'].includes(String(parsedTemplate?.status || '').toLowerCase()) || !canCommentDoc}
                    onNotesChange={(newNotes: string) => setParsedTemplate((prev: PreviewItem | null) => ({ ...prev, notes: newNotes }))}
                  />
                </TabPane>
                )}

                {!isTemporaryView && (
                <TabPane 
                  tab={<span><PaperClipOutlined /> Attachments</span>} 
                  key="attachments"
                >
                  <AttachmentsTab 
                    associationType="document" 
                    associationId={parsedTemplate?.document_id || parsedTemplate?.id} 
                    canEdit={canEditAttachments} 
                    canAccessFiles={canAccessDocumentFiles(currentUser)}
                    status={parsedTemplate?.status}
                  />
                </TabPane>
                )}

                <TabPane 
                  tab={<span><BookOutlined /> {isTemporaryView ? 'Reference' : 'References'}</span>} 
                  key="references"
                >
                  <ReferencesTab 
                    references={references} 
                    manualReferences={manualReferences}
                    onReferencesChange={handleReferencesChange}
                    onManualReferencesChange={handleManualReferencesChange}
                    canEdit={isTemporaryView ? false : canEditReferences}
                  />
                </TabPane>

                {!isTemporaryView && (
                <TabPane 
                  tab={<span><TeamOutlined /> Impact</span>} 
                  key="impact"
                >
                  <TemplateImpactTab parsedTemplate={parsedTemplate} currentUser={currentUser} />
                </TabPane>
                )}

                {!isTemporaryView && (canCirculateHere || (isAuthor && canEditDoc)) && (
                  <TabPane 
                    tab={
                      <Badge dot status={parsedTemplate.status === 'draft' ? 'error' : 'success'} offset={[5, 0]}>
                        <FileSearchOutlined /> Review
                      </Badge>
                    } 
                    key="review"
                  >
                  <Card 
                    bordered={false} 
                    title={
                      <span>
                        Review Document Configuration
                        <Tooltip title="Review document settings and submit for workflow transitions">
                          <InfoCircleOutlined style={{ marginLeft: 8 }} />
                        </Tooltip>
                      </span>
                    }
                  >
                    <Row gutter={[16, 16]}>
                      <Col span={24}>
                        <Card size="small" title="Basic Information">
                          <p><strong>Title:</strong> {parsedTemplate.title || parsedTemplate.name || 'Not specified'}</p>
                          <p><strong>Status:</strong> <Tag color="blue">{parsedTemplate.status?.replace('_', ' ').toUpperCase()}</Tag></p>
                          <div style={{ marginTop: 24 }}>
                            <Button 
                              type="primary" 
                              onClick={() => {
                                setApproverType('review');
                                setDocumentApproversModalVisible(true);
                              }}
                            >
                              Submit for Review
                            </Button>
                            <Button 
                              style={{ marginLeft: 12 }}
                              onClick={() => {
                                setApproverType('approval');
                                setDocumentApproversModalVisible(true);
                              }}
                            >
                              Submit for Approval
                            </Button>
                          </div>
                        </Card>
                      </Col>
                    </Row>
                  </Card>
                </TabPane>
                )}
              </Tabs>
            </div>
          )}
        </div>

        <TemplateApproversModal
          visible={documentApproversModalVisible}
          onCancel={() => setDocumentApproversModalVisible(false)}
          approverType={approverType}
          setApproverType={setApproverType}
          sharedDueDate={sharedDueDate}
          setSharedDueDate={setSharedDueDate}
          templateApprovers={documentWorkflowApprovers}
          users={users}
          handleAddTemplateApprover={handleAddDocumentApprover}
          handleRemoveTemplateApprover={handleRemoveDocumentApprover}
          entityLabel="Document"
          documentId={parsedTemplate?.document_id || parsedTemplate?.id || null}
          reviewerRoleSlug="document_reviewer"
          approverRoleSlug="document_approver"
          onSubmit={() => guardDirectApproval(
            approverType === 'approval' && String(parsedTemplate?.status || '').toLowerCase() !== 'reviewed',
            async () => {
              if (!sharedDueDate) {
                errorAlert('Submission Failed', 'Please select a due date');
                return;
              }
              const finalStatus = approverType === 'review' ? 'pending_review' : 'pending_approval';
              setDocumentApproversModalVisible(false);
              const ok = await handleSubmitWorkflow(finalStatus);
              if (ok) {
                onCancel();
              } else {
                setDocumentApproversModalVisible(true);
              }
            }
          )}
        />
        {directApprovalWarning}

        <UnaddressedCommentsWarningModal
          open={warningModalVisible}
          entityLabel="Document"
          onGoBack={() => {
            setWarningModalVisible(false);
            setPendingApprovalFn(null);
          }}
          onProceed={() => {
            setWarningModalVisible(false);
            if (pendingApprovalFn) {
              pendingApprovalFn();
              setPendingApprovalFn(null);
            }
          }}
        />

        <ReviewPendingModal
          visible={reviewGuardModalVisible}
          pendingInfo={reviewGuardPendingInfo}
          onStay={handleReviewGuardStay}
          onLeaveAnyway={handleReviewGuardLeave}
        />

        <RejectionModal
          visible={showRejectionModal}
          onCancel={() => setShowRejectionModal(false)}
          onReject={async () => {
            const ok = await handleReject();
            if (ok && onCancel) onCancel();
          }}
          rejectionComment={rejectionComment}
          setRejectionComment={setRejectionComment}
          isRejecting={isRejecting}
          entityType="Document"
        />
      </div>
    </div>
  );
};

export default DocumentPreview;

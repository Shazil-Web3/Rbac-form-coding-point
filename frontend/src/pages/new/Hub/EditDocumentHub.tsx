import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../../utils/authService';
import apiClient from '../../../api/apiClient';
import MainLayout from '../../../components/new/tailwind/MainLayout';
import ReviseDocument from '../../../components/Home/components/Dashboard/Documents/ReviseDocument';
import ArchiveDocument from '../../../components/Home/components/Dashboard/Documents/ArchiveDocument';
import DocumentPreview from '../../../components/documentReview/DocumentPreview';
import ObsoleteReferenceWarningBar from '../../../components/documentReview/components/ObsoleteReferenceWarningBar';
import { useObsoleteReferences } from '../../../components/documentReview/hooks/useObsoleteReferences';
import InboundReferencesModal from '../../../components/documentReview/modals/InboundReferencesModal';
import { checkInboundReferences } from '../../../api/references';
import { toastAlert, successAlert, confirmAlert } from '../../../utils/alerts';
import { getTemplate, listCategories, listTemplates } from '../../../api/templates';
import { cachedGet } from '../../../api/cachedGet';
import { listDepartments, listOrgMembers } from '../../../api/users';
import { Spin } from 'antd';
import type { DashboardItem, HubOption } from './hubTypes';
import { isInvolvedInHubItem } from './utils/dashboardUtils';
import { canCreateEntity, canEditEntity, canObsoleteEntity } from '../../../utils/permissions';
import type { AccountDepartment, AccountUser } from '../../../components/Home/homeTypes';

// Same parsing rule used elsewhere (e.g. OverviewProgressTab) for the workflow JSON
// stored on the document's `approvers` column: { reviewers: [...], approvers: [...] }.
const parseWorkflowParticipants = (raw: unknown) => {
  if (!raw) return { reviewers: [], approvers: [] };
  let parsed: { reviewers?: unknown; approvers?: unknown } | unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      return { reviewers: [], approvers: [] };
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { reviewers: [], approvers: [] };
  const workflow = parsed as { reviewers?: unknown; approvers?: unknown };
  return {
    reviewers: Array.isArray(workflow.reviewers) ? workflow.reviewers : [],
    approvers: Array.isArray(workflow.approvers) ? workflow.approvers : [],
  };
};

export default function EditDocumentHub() {
  const { docId } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [document, setDocument] = useState<DashboardItem | null>(null);
  const [users, setUsers] = useState<AccountUser[]>([]);
  const [categories, setCategories] = useState<HubOption[]>([]);
  const [departments, setDepartments] = useState<AccountDepartment[]>([]);
  const [templates, setTemplates] = useState<DashboardItem[]>([]);
  const [loading, setLoading] = useState(true);
  const isReferenceView = searchParams.get('view') === 'reference' || searchParams.get('readonly') === 'true';
  const [isRevising, setIsRevising] = useState(!isReferenceView && searchParams.get('revise') === 'true');
  const [isArchiving, setIsArchiving] = useState(!isReferenceView && searchParams.get('archive') === 'true');

  // Inbound references blocking state
  const [inboundBlockedModalVisible, setInboundBlockedModalVisible] = useState(false);
  const [inboundReferencingItems, setInboundReferencingItems] = useState<object[]>([]);
  const [isCheckingInbound, setIsCheckingInbound] = useState(false);

  const { obsoleteDocs } = useObsoleteReferences({
    sourceType: 'document',
    sourceId: docId,
    content: document?.content,
    elements: document?.elements
  });

  const handleStartRevision = async () => {
    if (!canCreateEntity(user, 'document')) return;
    try {
      setLoading(true);
      const res = await apiClient.post(`/api/documents/${docId}/revise`);
      if (res.data?.documentId) {
        navigate(`/document/${res.data.documentId}`, { replace: true });
        return;
      }
      setIsRevising(true);
    } catch (err) {
      console.error('Error starting revision:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleAttemptArchive = async () => {
    try {
      setLoading(true);
      const checkRes = await checkInboundReferences(docId!);
      if (checkRes && checkRes.isBlocked && checkRes.referencingItems?.length > 0) {
        setInboundReferencingItems(checkRes.referencingItems);
        setInboundBlockedModalVisible(true);
        return;
      }
      setIsArchiving(true);
    } catch (err) {
      console.error('Failed to check inbound references on archive click:', err);
      setIsArchiving(true);
    } finally {
      setLoading(false);
    }
  };

  const handleRecheckInbound = async () => {
    setIsCheckingInbound(true);
    try {
      const checkRes = await checkInboundReferences(docId!);
      if (checkRes && checkRes.isBlocked && checkRes.referencingItems?.length > 0) {
        setInboundReferencingItems(checkRes.referencingItems);
        toastAlert(`Still referenced by ${checkRes.referencingItems.length} active item(s).`, 'info');
      } else {
        setInboundBlockedModalVisible(false);
        setInboundReferencingItems([]);
        successAlert('Cleared!', 'All references to this document have been removed. You can now archive it.');
        setIsArchiving(true);
      }
    } catch (err) {
      console.error('Failed to recheck inbound references:', err);
    } finally {
      setIsCheckingInbound(false);
    }
  };

  useEffect(() => {
    if (!isReferenceView && searchParams.get('revise') === 'true' && document) {
      if (document.status === 'published') {
        handleStartRevision();
      } else {
        setIsRevising(true);
      }
    }
    if (!isReferenceView && (searchParams.get('archive') === 'true' || document?.status === 'archive_draft' || document?.status === 'archive_reviewed')) {
      // If already in archive flow, let them continue, but if arriving via ?archive=true on a published doc, check inbound references
      if (document?.status === 'published' && searchParams.get('archive') === 'true') {
        handleAttemptArchive();
      } else {
        setIsArchiving(true);
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: the effect/callback runs on the listed values only (adding the rest would change when it runs)
  }, [searchParams, isReferenceView, document]);

  const loadData = async () => {
    const userId = user?.id || user?.userId;
    const orgId = user?.organization_id || user?.orgId || user?.org_id;
    if (!userId || !orgId) return;

    try {
      setLoading(true);
      const docPromise = apiClient
        .get(`/api/get_document/${docId}`)
        .then((res) => {
          if (res?.data) {
            const raw = res.data;
            setDocument(raw?.document || raw);
          }
        })
        .catch((err) => {
          console.error('Error loading document:', err);
        })
        .finally(() => {
          setLoading(false);
        });

      const usersPromise = cachedGet('/api/users')
        .catch(() => listOrgMembers(userId))
        .then((raw) => setUsers(Array.isArray(raw) ? raw : raw?.data || []))
        .catch(() => {});

      const catPromise = listCategories(orgId)
        .then((raw) => setCategories(Array.isArray(raw) ? raw : raw?.data || []))
        .catch(() => {});

      const deptPromise = listDepartments(orgId)
        .then((raw) => setDepartments(Array.isArray(raw) ? raw : raw?.data || []))
        .catch(() => {});

      const tempPromise = listTemplates(userId)
        .then((raw) => setTemplates(Array.isArray(raw) ? raw : raw?.data || []))
        .catch(() => {});

      await Promise.allSettled([docPromise, usersPromise, catPromise, deptPromise, tempPromise]);
    } catch (err) {
      console.error('Error loading document dependencies:', err);
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: the effect/callback runs on the listed values only (adding the rest would change when it runs)
  }, [docId, user?.id]);

  // User X warning: when this document was created from a template that is itself
  // going into archive, warn on open. Warning only — User X keeps full edit access.
  const templateWarnedRef = useRef<string | null>(null);
  useEffect(() => {
    const templateId = (document as { template_id?: unknown })?.template_id;
    const key = `${docId}|${String(templateId || '')}`;
    if (!templateId || templateWarnedRef.current === key) return;
    templateWarnedRef.current = key;
    (async () => {
      try {
        const res = await getTemplate(templateId as string);
        const tpl = res?.data || res;
        const tStatus = String(tpl?.status || '').toLowerCase();
        if (['archive_draft', 'pending_archive_review', 'archive_reviewed', 'pending_archive_approval'].includes(tStatus)) {
          await confirmAlert(
            'Template Being Archived',
            `The template for this document ("${tpl?.name || 'this template'}") is going to be archived. You can still edit, add content, and continue using this document.`,
            'Continue'
          );
        }
      } catch {
        // Warning is best-effort; the document opens normally without it.
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: run once per opened document
  }, [docId, (document as { template_id?: unknown })?.template_id]);

  const handleBack = () => {
    if (window.history && window.history.length > 1) {
      navigate(-1);
    } else {
      navigate('/dashboard');
    }
  };

  const docStatus = String(document?.status || '').toLowerCase();
  const isDraft = docStatus === 'draft';
  // Lock content once the item is past the review phase (client's updated code, meeting of 2026-11-08):
  // "pending_review" and "reviewed" stay editable so reviewers can type, comment and suggest. Typing on a "reviewed"
  // item sends it back to "pending_review" (the backend does that on save). From "pending_approval" on it is locked.
  // A rejected item goes back to 'pending_review' too, so an unresolved rejection keeps the content editable for the author.
  const LOCKED_WORKFLOW_STATUSES = ['pending_approval', 'approved', 'published', 'active', 'revised', 'archive_draft', 'pending_archive_review', 'archive_reviewed', 'pending_archive_approval'];
  const { reviewers: docReviewers, approvers: docApprovers } = parseWorkflowParticipants(document?.approvers);
  const hasUnresolvedRejection = [...docReviewers, ...docApprovers].some(
    (participant) => String(participant?.status || '').toLowerCase() === 'rejected'
  );
  const isLockedWorkflowStatus = LOCKED_WORKFLOW_STATUSES.includes(docStatus) && !hasUnresolvedRejection;
  // Task 3: a user who is not the owner / an admin / assigned to this document opens it view-only (even with the edit permission).
  const viewOnlyForUser = !!document && !isInvolvedInHubItem(document as DashboardItem, user);
  const canEditDoc = canEditEntity(user, 'document', document);
  const canCreateDoc = canCreateEntity(user, 'document');
  const canObsoleteDoc = canObsoleteEntity(user, 'document');
  const isReadOnly = isReferenceView || isLockedWorkflowStatus || viewOnlyForUser || !canEditDoc || searchParams.get('readonly') === 'true';

  const obsoleteDocIds = obsoleteDocs.map((d) => d.id);

  return (
    <MainLayout fullWidth={true}>
      <ObsoleteReferenceWarningBar
        obsoleteDocs={obsoleteDocs}
        itemType="document"
        onRevise={handleStartRevision}
        canRevise={!isReferenceView && canCreateDoc}
      />
      {loading || !document ? (
        <div className="flex items-center justify-center min-h-[400px]">
          <Spin size="large" tip="Loading document..." />
        </div>
      ) : isReferenceView ? (
        <DocumentPreview
          document={document}
          currentUser={user}
          users={users}
          categories={categories}
          departments={departments}
          onCancel={handleBack}
          readOnly={true}
          isReferenceView={true}
          // @ts-expect-error -- this component is still plain JS; its props get real types when the Home dashboard is converted (Phases 11-13).
          obsoleteDocIds={obsoleteDocIds}
        />
      ) : isArchiving && canObsoleteDoc ? (
        <ArchiveDocument
          document={document}
          user={user}
          users={users}
          departments={departments}
          templates={templates}
          fetchUserData={loadData}
          onCancel={handleBack}
          onSuccess={handleBack}
          obsoleteDocIds={obsoleteDocIds}
        />
      ) : isRevising && canCreateDoc ? (
        <ReviseDocument
          // @ts-expect-error -- this component is still plain JS; its props get real types when the Home dashboard is converted (Phases 11-13).
          isRevising={true}
          isRevise={true}
          document={document}
          user={user}
          users={users}
          departments={departments}
          templates={templates}
          fetchUserData={loadData}
          onCancel={handleBack}
          onSuccess={handleBack}
          obsoleteDocIds={obsoleteDocIds}
        />
      ) : !isArchiving && !isRevising && isDraft && !viewOnlyForUser ? (
        <ReviseDocument
          document={document}
          user={user}
          users={users}
          departments={departments}
          templates={templates}
          fetchUserData={loadData}
          onCancel={handleBack}
          onSuccess={handleBack}
          readOnly={!canEditDoc}
          // @ts-expect-error -- this component is still plain JS; its props get real types when the Home dashboard is converted (Phases 11-13).
          obsoleteDocIds={obsoleteDocIds}
        />
      ) : (
        <DocumentPreview
          document={document}
          currentUser={user}
          users={users}
          categories={categories}
          departments={departments}
          onCancel={handleBack}
          onRevise={handleStartRevision}
          onArchive={handleAttemptArchive}
          readOnly={isArchiving || isRevising || isReadOnly}
          isReferenceView={isReferenceView}
          // @ts-expect-error -- this component is still plain JS; its props get real types when the Home dashboard is converted (Phases 11-13).
          obsoleteDocIds={obsoleteDocIds}
        />
      )}

      {/* Inbound References Blocking Modal */}
      <InboundReferencesModal
        visible={inboundBlockedModalVisible}
        onClose={() => setInboundBlockedModalVisible(false)}
        documentTitle={document?.title || document?.name}
        referencingItems={inboundReferencingItems}
        onRecheck={handleRecheckInbound}
        isRechecking={isCheckingInbound}
      />
    </MainLayout>
  );
}

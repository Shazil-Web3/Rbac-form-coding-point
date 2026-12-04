/**
 * @file useDashboardState.ts
 * @description Custom React hook managing Unified Dashboard state, REST requests, and filter computations
 * @dependencies api/documents, api/templates, api/users, utils/dashboardUtils
 * @author Codegen
 */

import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { successAlert, errorAlert, confirmAlert, toastAlert } from '../../utils/alerts';
import { decideRelatedPublish } from '../../utils/relatedDocumentsPublish';
import { getAllDocs, updateStatusSimple, reviewDocument, approveDocument, rejectDocument, togglePinDocument, updateDocumentProgress, removeDocument } from '../../api/documents';
import { listTemplates, updateTemplateStatus, removeTemplate, listCategories, reviewTemplate, approveTemplate, rejectTemplate, togglePinTemplate, updateTemplateProgress } from '../../api/templates';

import apiClient from '../../api/apiClient';
import { cachedGet } from '../../api/cachedGet';
import { listDepartments } from '../../api/users';
import type { AuthUser, EntityId, Serialized, WorkflowPerson } from '../../types';
import type { DashboardItem, DashboardTab, DashboardType } from '../../pages/new/Hub/hubTypes';
import type { DepartmentRow } from '../../types/backend/databaseRows';
import { checkInboundReferences } from '../../api/references';
import { computeItemDetailsAndFilter } from '../../pages/new/Hub/utils/dashboardUtils';
import type { DashboardViewMode } from '../../components/new/tailwind/ViewToggle';
import { asApiError } from '../../utils/apiError';
import { getActiveRbacKey } from '../../components/shared/scopedRoles';
import { canViewEntity, canViewHubDocuments, isAdminActor } from '../../utils/permissions';

export type { DashboardItem, DashboardTab, DashboardType };

/** A person in the organization list that feeds the approver pickers. */
interface OrganizationMember {
  id?: number;
  userId?: number;
  name?: string;
  username?: string;
  first_name?: string;
  firstName?: string;
  last_name?: string;
  lastName?: string;
  email?: string;
  department?: string | null;
}

/** The filter boxes of one tab (`selected*`/typed values) and the values actually applied to the list (`applied*`). */
interface DashboardTabFilters {
  searchVal: string;
  selectedDept: string;
  startDate: string;
  endDate: string;
  selectedOwner: string;
  selectedApproverGroup: string;
  sortBy: string;
  appliedSearch: string;
  appliedDept: string;
  appliedStartDate: string;
  appliedEndDate: string;
  appliedOwner: string;
  appliedApproverGroup: string;
}

interface ArchiveApproverLists {
  reviewers: WorkflowPerson[];
  approvers: WorkflowPerson[];
}

export default function useDashboardState(
  initialType: DashboardType | undefined,
  user: AuthUser | null | undefined,
  initialActiveTab?: DashboardTab
) {
  const navigate = useNavigate();

  const [dashboardType, setDashboardType] = useState<DashboardType>(initialType || 'all');
  // Auditors (temporary_view) see only their bound Published docs: default to the Published tab
  // and never allow landing on In Progress / Draft where drafts would appear.
  // View Only users (client notes) also start on Published: In Progress is hidden for them.
  const defaultTab = (user && ['temporary_view', 'view_only'].includes(getActiveRbacKey(user))) ? 'Published' : (initialActiveTab || 'In Progress');
  const [activeTab, setActiveTab] = useState<DashboardTab>(defaultTab);
  const currentRbacKey = getActiveRbacKey(user);
  useEffect(() => {
    if (currentRbacKey === 'temporary_view' || currentRbacKey === 'view_only') {
      setActiveTab('Published');
    } else if (currentRbacKey === 'consultant') {
      setActiveTab('In Progress');
    }
  }, [currentRbacKey]);
  const [viewAllReadOnly, setViewAllReadOnly] = useState(false);
  const [viewMode, setViewMode] = useState<DashboardViewMode>(() => {
    return (localStorage.getItem('dashboard_view_mode') as DashboardViewMode | null) || 'list';
  });
  const [loading, setLoading] = useState(true);

  const [templates, setTemplates] = useState<DashboardItem[]>([]);
  const [documents, setDocuments] = useState<DashboardItem[]>([]);
  const [, setCategories] = useState<object[]>([]);
  const [departments, setDepartments] = useState<Serialized<DepartmentRow>[]>([]);
  const [users, setUsers] = useState<OrganizationMember[]>([]);

  // Inbound references blocking modal state
  const [inboundBlockedModalVisible, setInboundBlockedModalVisible] = useState(false);
  const [inboundReferencingItems, setInboundReferencingItems] = useState<object[]>([]);
  const [inboundTargetTitle, setInboundTargetTitle] = useState('');
  const [inboundTargetId, setInboundTargetId] = useState<EntityId | null>(null);
  const [, setInboundTargetIsTemplate] = useState(false);
  const [isCheckingInbound, setIsCheckingInbound] = useState(false);

  // Archive Approval Workflow State
  const [archiveModalVisible, setArchiveModalVisible] = useState(false);
  const [archiveTargetItem, setArchiveTargetItem] = useState<DashboardItem | null>(null);
  const [archiveApprovers, setArchiveApprovers] = useState<ArchiveApproverLists>({ reviewers: [], approvers: [] });
  const [archiveDueDate, setArchiveDueDate] = useState('');

  // Mocked state overrides for Pinned & Progress (Backend Gaps)
  // TODO: Replace with database values once 'is_pinned' columns are added to documents/templates tables.
  const [pinnedIds] = useState<Set<string | number>>(new Set());
  // TODO: Replace with database values once 'progress_value' column is added to documents table.
  const [progressOverrides, setProgressOverrides] = useState<Record<string, number>>({});
  // Items the current user handed over to someone else: hidden from their own list straight away.
  const [reassignedIds, setReassignedIds] = useState<Set<string>>(() => new Set());

  const [tabFilters, setTabFilters] = useState<Record<DashboardTab, DashboardTabFilters>>({
    'Draft': { searchVal: '', selectedDept: '', startDate: '', endDate: '', selectedOwner: '', selectedApproverGroup: '', sortBy: '', appliedSearch: '', appliedDept: '', appliedStartDate: '', appliedEndDate: '', appliedOwner: '', appliedApproverGroup: '' },
    'In Progress': { searchVal: '', selectedDept: '', startDate: '', endDate: '', selectedOwner: '', selectedApproverGroup: '', sortBy: '', appliedSearch: '', appliedDept: '', appliedStartDate: '', appliedEndDate: '', appliedOwner: '', appliedApproverGroup: '' },
    'Published': { searchVal: '', selectedDept: '', startDate: '', endDate: '', selectedOwner: '', selectedApproverGroup: '', sortBy: '', appliedSearch: '', appliedDept: '', appliedStartDate: '', appliedEndDate: '', appliedOwner: '', appliedApproverGroup: '' },
    'Archived': { searchVal: '', selectedDept: '', startDate: '', endDate: '', selectedOwner: '', selectedApproverGroup: '', sortBy: '', appliedSearch: '', appliedDept: '', appliedStartDate: '', appliedEndDate: '', appliedOwner: '', appliedApproverGroup: '' },
  });

  const currentFilters: DashboardTabFilters = tabFilters[activeTab] || {
    searchVal: '', selectedDept: '', startDate: '', endDate: '', selectedOwner: '', selectedApproverGroup: '', sortBy: '',
    appliedSearch: '', appliedDept: '', appliedStartDate: '', appliedEndDate: '', appliedOwner: '', appliedApproverGroup: ''
  };

  const setFilterField = (field: keyof DashboardTabFilters, value: string) => {
    setTabFilters(prev => ({
      ...prev,
      [activeTab]: {
        ...prev[activeTab],
        [field]: value
      }
    }));
  };

  const setSearchVal = (val: string) => {
    setTabFilters(prev => {
      const updated: Record<string, DashboardTabFilters> = { ...prev };
      // Keep searchVal and appliedSearch synchronized across all tabs so switching tabs doesn't wipe out the search
      Object.keys(updated).forEach(tab => {
        updated[tab] = {
          ...updated[tab],
          searchVal: val,
          appliedSearch: val
        };
      });
      return updated as Record<DashboardTab, DashboardTabFilters>;
    });
    setCurrentPage(1);
  };

  const setSelectedDept = (val: string) => {
    setTabFilters(prev => ({
      ...prev,
      [activeTab]: {
        ...prev[activeTab],
        selectedDept: val,
        appliedDept: val
      }
    }));
    setCurrentPage(1);
  };
  const setStartDate = (val: string) => {
    setTabFilters(prev => ({
      ...prev,
      [activeTab]: {
        ...prev[activeTab],
        startDate: val,
        appliedStartDate: val
      }
    }));
    setCurrentPage(1);
  };
  const setEndDate = (val: string) => {
    setTabFilters(prev => ({
      ...prev,
      [activeTab]: {
        ...prev[activeTab],
        endDate: val,
        appliedEndDate: val
      }
    }));
    setCurrentPage(1);
  };
  const setSelectedOwner = (val: string) => {
    setTabFilters(prev => ({
      ...prev,
      [activeTab]: {
        ...prev[activeTab],
        selectedOwner: val,
        appliedOwner: val
      }
    }));
    setCurrentPage(1);
  };
  const setSelectedApproverGroup = (val: string) => {
    setTabFilters(prev => ({
      ...prev,
      [activeTab]: {
        ...prev[activeTab],
        selectedApproverGroup: val,
        appliedApproverGroup: val
      }
    }));
    setCurrentPage(1);
  };
  const setSortBy = (val: string) => {
    setFilterField('sortBy', val);
    setCurrentPage(1);
  };

  const setAppliedSearch = (val: string) => setFilterField('appliedSearch', val);

  const {
    searchVal,
    selectedDept,
    startDate,
    endDate,
    selectedOwner,
    selectedApproverGroup,
    sortBy,
    appliedSearch,
    appliedDept,
    appliedStartDate,
    appliedEndDate,
    appliedOwner,
    appliedApproverGroup,
  } = currentFilters;

  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 30;

  const fetchData = async () => {
    if (!user) return;
    const userId = user.id || user.userId;
    const orgId = user.organization_id || user.orgId || user.org_id;
    if (!userId || !orgId) return;

    try {
      setLoading(true);

      // Parallelize all requests using Promise.allSettled for maximum speed
      const activeRoleKey = getActiveRbacKey(user);
      const allowTemplatesView = activeRoleKey !== 'temporary_view' && activeRoleKey !== 'consultant' && canViewEntity(user, 'template');
      const allowDocumentsView = canViewHubDocuments(user);
      const [tRes, cRes, dRes, deptsRes, usersRes] = await Promise.allSettled([
        allowTemplatesView ? listTemplates(userId) : Promise.resolve([]),
        listCategories(orgId),
        allowDocumentsView ? getAllDocs() : Promise.resolve([]),
        listDepartments(orgId),
        // Everybody who may view users gets the full list. A reviewer (no "view users") gets the short list of people
        // they can hand a review to (their own department), which is all the "Assign" popup needs.
        cachedGet('/api/users')
          .then((data) => ({ data }))
          .catch(() => apiClient.get('/api/reassign-candidates'))
          .catch(() => apiClient.get(`/api/org_members/${userId}`))
      ]);

      setTemplates(tRes.status === 'fulfilled' && Array.isArray(tRes.value) ? tRes.value : []);
      setCategories(cRes.status === 'fulfilled' && Array.isArray(cRes.value) ? cRes.value : []);
      setDocuments(dRes.status === 'fulfilled' && Array.isArray(dRes.value) ? dRes.value : []);
      setDepartments(deptsRes.status === 'fulfilled' && Array.isArray(deptsRes.value) ? deptsRes.value : []);

      // Reviewer default tab is dynamic: In Progress when they have docs to work on
      // (creator of, or listed in the workflow of, any document or template),
      // Published when they have nothing assigned. Never overrides an explicit tab.
      if (!initialActiveTab) {
        const _key = getActiveRbacKey(user);
        if (_key === 'reviewer' || _key === 'review_approval') {
          const _docs: DashboardItem[] = dRes.status === 'fulfilled' && Array.isArray(dRes.value) ? dRes.value : [];
          const _tpls: DashboardItem[] = tRes.status === 'fulfilled' && Array.isArray(tRes.value) ? tRes.value : [];
          const _email = String(user.email || '').trim().toLowerCase();
          const hasWork = [..._docs, ..._tpls].some((it) => {
            if (String((it as DashboardItem).created_by) === String(userId)) return true;
            const raw = (it as DashboardItem).approvers || (it as DashboardItem).template_approvers;
            if (!raw) return false;
            try {
              const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
              const people = [...(parsed?.reviewers || []), ...(parsed?.approvers || [])];
              return people.some((p: { userId?: unknown; id?: unknown; email?: unknown }) =>
                String(p.userId ?? p.id ?? '') === String(userId) ||
                Boolean(_email && String(p.email || '').trim().toLowerCase() === _email));
            } catch { return false; }
          });
          if (!hasWork) setActiveTab((prev) => (prev === 'In Progress' ? 'Published' : prev));
        }
      }
      if (usersRes.status === 'fulfilled') {
        const rawUsers = usersRes.value?.data;
        setUsers(Array.isArray(rawUsers) ? rawUsers : rawUsers?.data || []);
      }
    } catch (err) {
      console.error('Error fetching dashboard data:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: the effect/callback runs on the listed values only (adding the rest would change when it runs)
  }, [user]);

  useEffect(() => {
    // View-all defaults to OFF for everyone (including legacy viewers); the user
    // turns it on explicitly per session. Reset on user change only, so switching
    // tabs does not silently clear the user's choice.
    setViewAllReadOnly(false);
  }, [user]);

  useEffect(() => {
    localStorage.setItem('dashboard_view_mode', viewMode);
  }, [viewMode]);

  useEffect(() => {
    if (initialActiveTab) {
      setActiveTab(initialActiveTab);
    }
  }, [initialActiveTab]);

  useEffect(() => {
    if (initialType) {
      setDashboardType(initialType);
    }
  }, [initialType]);

  const handleTogglePin = async (itemId: EntityId) => {
    const isTemplate = templates.some(t => String(t.id) === String(itemId));
    try {
      if (isTemplate) {
        await togglePinTemplate(itemId);
      } else {
        await togglePinDocument(itemId);
      }
      fetchData();
      toastAlert('Pin state updated.');
    } catch (e) {
      errorAlert('Error', 'Failed to update pin state.');
    }
  };

  const handleProgressChange = async (itemId: EntityId, newValue: number) => {
    const isTemplate = templates.some(t => String(t.id) === String(itemId));
    console.log(`🚀 [useDashboardState] Updating ${isTemplate ? 'template' : 'document'} (${itemId}) progress to ${newValue}%`);
    try {
      if (isTemplate) {
        await updateTemplateProgress(itemId, newValue);
      } else {
        await updateDocumentProgress(itemId, newValue);
      }
      setProgressOverrides(prev => ({ ...prev, [itemId]: newValue }));
      console.log(`✅ [useDashboardState] Successfully persisted progress ${newValue}% for ${itemId}`);
      fetchData();
    } catch (e) {
      console.error('❌ [useDashboardState] Failed to update progress:', e);
      errorAlert('Error', 'Failed to update progress on the server.');
    }
  };

  // Helper for status updates
  const updateStatus = async (itemId: EntityId, isTemplate: boolean, label: string, targetStatus: string, danger = false) => {
    const result = await confirmAlert(label, `${label} this item?`, label, 'Cancel', danger ? { confirmButtonColor: '#d33' } : {});
    if (!result.isConfirmed) return;
    try {
      if (isTemplate) await updateTemplateStatus(itemId, targetStatus);
      else await updateStatusSimple(itemId, targetStatus);
      successAlert(label, `${label} completed successfully.`);
      fetchData();
    } catch {
      errorAlert('Failed', `Could not ${label.toLowerCase()} item.`);
    }
  };

  const handleAction = async (action: string, itemId: EntityId, type?: string) => {
    let isTemplate = type === 'template';
    if (!type) {
      isTemplate = templates.some(t => String(t.id) === String(itemId));
    }
    const item = isTemplate
      ? templates.find(t => String(t.id) === String(itemId))
      : documents.find(d => String(d.id || d.document_id) === String(itemId));
    const targetId = isTemplate ? itemId : (item?.document_id || item?.id || itemId);

    // "Use Template" starts a new document from the template; "Use Document" starts one from an existing document.
    if (action === 'use') navigate(isTemplate ? `/document/new?templateId=${targetId}` : `/document/new?documentId=${targetId}`);
    else if (action === 'edit' || action === 'preview' || action === 'review' || action === 'archive_edit') {
      const isArch = item?.status === 'archive_draft' || item?.status === 'archive_reviewed' || action === 'archive_edit';
      const suffix = isArch ? '?archive=true' : '';
      navigate(isTemplate ? `/template/${targetId}${suffix}` : `/document/${targetId}${suffix}`);
    }
    else if (action === 'revise') {
      if (isTemplate) {
        const existingDraft = templates.find(t => 
          String(t.revision_parent_id) === String(itemId) && 
          ['draft', 'pending_revision', 'pending_review', 'pending_approval'].includes(t.status!)
        );
        if (existingDraft) {
          const result = await confirmAlert(
            'Resume Revision',
            `An in-progress revision (v${existingDraft.version || '3.0'}) already exists for "${item?.name || 'this template'}". Do you want to resume editing it?`,
            'Resume Draft'
          );
          if (result.isConfirmed) {
            navigate(`/template/${existingDraft.id}`);
          }
          return;
        }
      } else {
        const existingDraft = documents.find(d => 
          String(d.revision_parent_id) === String(itemId) && 
          ['draft', 'pending_revision', 'pending_review', 'pending_approval'].includes(d.status!)
        );
        if (existingDraft) {
          const result = await confirmAlert(
            'Resume Revision',
            `An in-progress revision (v${existingDraft.version || '3.0'}) already exists for "${item?.title || 'this document'}". Do you want to resume editing it?`,
            'Resume Draft'
          );
          if (result.isConfirmed) {
            navigate(`/document/${existingDraft.id || existingDraft.document_id}`);
          }
          return;
        }
      }

      const result = await confirmAlert(
        'Revise Version',
        `Do you want to create a new revision for "${item?.name || item?.title || 'this item'}"?`,
        'Start Revision'
      );
      if (result.isConfirmed) {
        if (isTemplate) {
          navigate(`/template/${itemId}?revise=true`);
        } else {
          try {
            const res = await apiClient.post(`/api/documents/${itemId}/revise`);
            if (res.data && res.data.documentId) {
              navigate(`/document/${res.data.documentId}`);
            } else {
              navigate(`/document/${itemId}?revise=true`);
            }
          } catch (err) {
            console.error('Failed to create revision copy:', err);
            navigate(`/document/${itemId}?revise=true`);
          }
        }
      }
    }
    else if (action === 'submit') await updateStatus(targetId, isTemplate, 'Submit', 'pending_review');
    else if (action === 'publish') {
      if (isTemplate) {
        await updateStatus(targetId, true, 'Publish', 'published');
        return;
      }

      // Related documents (client's feature): a linked document waits for its group, an approved group publishes together.
      const { decision } = await decideRelatedPublish(targetId);
      if (decision === 'group') {
        fetchData();
        return;
      }
      if (decision === 'blocked' || decision === 'cancelled') return;
      await updateStatus(targetId, false, 'Publish', 'published');
    }
    else if (action === 'archive') {
      const s = (item?.status || '').toLowerCase();
      const targetTitle = item?.name || item?.title || 'this item';

      // Archive guard: warn when a live revision of this item exists — archiving the
      // parent while a newer draft is open must be explicit, never silent.
      const liveRevisionStatuses = ['draft', 'pending_revision', 'pending_review', 'reviewed', 'pending_approval', 'approved', 'archive_draft', 'pending_archive_review', 'archive_reviewed', 'pending_archive_approval'];
      const hasLiveRevision = isTemplate
        ? templates.some(t => String(t.revision_parent_id) === String(targetId) && liveRevisionStatuses.includes(String(t.status || '').toLowerCase()))
        : documents.some(d => String(d.revision_parent_id) === String(targetId) && liveRevisionStatuses.includes(String(d.status || '').toLowerCase()));
      if (hasLiveRevision) {
        await confirmAlert(
          'Cannot Archive - In-Progress Revision Exists',
          `This ${isTemplate ? 'template' : 'document'} has a newer revision draft ("${targetTitle}"). Resolve the draft first (publish / discard / complete it) before archiving.`,
          'I Understand'
        );
        return;
      }

      // Template in-use notice: warning only, never blocking, shown to ANY archiver
      // (author or not). Confirm proceeds, Cancel aborts. Nothing is blocked.
      if (isTemplate) {
        const usingDocs = documents.filter(d => String(d.template_id) === String(targetId) && !['archived', 'old'].includes(String(d.status || '').toLowerCase()));
        if (usingDocs.length > 0) {
          const useResult = await confirmAlert(
            'Template In Use',
            `This template is in use by ${usingDocs.length} document${usingDocs.length === 1 ? '' : 's'} (${usingDocs.slice(0, 3).map(d => `"${d.title || d.name || d.document_id}"`).join(', ')}${usingDocs.length > 3 ? ', …' : ''}). Archiving will not delete those documents, and you can still proceed. Continue archiving?`,
            'Archive Anyway'
          );
          if (!useResult.isConfirmed) return;
        }
      }

      // Check inbound references for documents before allowing archival
      if (!isTemplate) {
        try {
          const checkRes = await checkInboundReferences(targetId);
          if (checkRes && checkRes.isBlocked && checkRes.referencingItems?.length > 0) {
            setInboundTargetTitle(targetTitle);
            setInboundTargetId(targetId);
            setInboundTargetIsTemplate(false);
            setInboundReferencingItems(checkRes.referencingItems);
            setInboundBlockedModalVisible(true);
            return;
          }
        } catch (err) {
          console.error('Failed to check inbound references before archive:', err);
        }
      }

      if (s === 'published' || s === 'active') {
        const result = await confirmAlert(
          isTemplate ? 'Archive Template' : 'Archive Document',
          `Do you want to archive "${targetTitle}"?`,
          'Start Archive'
        );
        if (result.isConfirmed) {
          navigate(isTemplate ? `/template/${targetId}?archive=true` : `/document/${targetId}?archive=true`);
        }
        return;
      }
      await updateStatus(targetId, isTemplate, 'Archive', 'archived');
    }
    else if (action === 'cancel_archive_request') {
      const result = await confirmAlert('Cancel Archive Request', 'Cancel the archive request and return this item to Published status?', 'Cancel Request');
      if (!result.isConfirmed) return;
      try {
        if (isTemplate) await updateTemplateStatus(targetId, 'published');
        else await updateStatusSimple(targetId, 'published');
        successAlert('Cancelled', 'Item returned to Published status.');
        fetchData();
      } catch {
        errorAlert('Failed', 'Could not cancel archive request.');
      }
    }
    else if (action === 'unsubmit' || action === 'revert') {
      const isArchivedFlow = item?.status === 'pending_archive_review' || item?.status === 'archive_reviewed' || item?.status === 'pending_archive_approval';
      const targetStatus = isArchivedFlow ? 'archive_draft' : 'draft';
      const label = action === 'unsubmit' ? 'Pull Back' : (isArchivedFlow ? 'Pull Back to Archive Draft' : 'Pull Back to Draft');
      const itemName = item?.name || item?.title || (isTemplate ? 'this template' : 'this document');
      const confirmText = action === 'unsubmit'
        ? `Pull back "${itemName}" and return it to Draft status? Pending review and approval signatures will be reset.`
        : `Pull back "${itemName}" to ${isArchivedFlow ? 'Archive Draft' : 'Draft'} status? Pending review and approval signatures will be reset.`;

      const result = await confirmAlert(label, confirmText, label);
      if (!result.isConfirmed) return;

      try {
        if (isTemplate) {
          await updateTemplateStatus(targetId, targetStatus);
        } else {
          await updateStatusSimple(targetId, targetStatus);
        }
        successAlert(label, `${label} completed successfully. Item returned to ${isArchivedFlow ? 'Archive Draft' : 'Draft'}.`);
        fetchData();
      } catch (err) {
        errorAlert('Failed', asApiError(err).response?.data?.message || asApiError(err).response?.data?.error || `Could not ${label.toLowerCase()} item.`);
      }
    }
    else if (action === 'approve' || action === 'sign') {
      try {
        const isReview = item?.status?.toLowerCase() === 'pending_review' || item?.status?.toLowerCase() === 'pending_archive_review';
        const payload = {
          userId: user?.id,
          userEmail: user?.email,
          userName: `${user?.first_name || user?.firstName || ''} ${user?.last_name || user?.lastName || ''}`,
          userRole: user?.role,
          action: isReview ? 'review' : 'approve'
        };
        if (isTemplate) {
          if (isReview) await reviewTemplate(targetId, payload);
          else await approveTemplate(targetId, payload);
        } else {
          if (isReview) await reviewDocument(targetId, payload);
          else await approveDocument(targetId, payload);
        }
        successAlert('Signature processed successfully!');
        fetchData();
      } catch (err) {
        errorAlert(asApiError(err).response?.data?.error || 'Failed to sign off signature.');
      }
    } else if (action === 'reject' || action === 'decline') {
      try {
        const payload = {
          userId: user?.id,
          userEmail: user?.email,
          userName: `${user?.first_name || user?.firstName || ''} ${user?.last_name || user?.lastName || ''}`,
          userRole: user?.role,
          action: 'reject',
          comment: ''
        };
        if (isTemplate) await rejectTemplate(targetId, payload);
        else await rejectDocument(targetId, payload);
        successAlert(item?.status === 'pending_archive_approval' ? 'Archive request rejected; item returned to Published.' : 'Item rejected back to draft successfully.');
        fetchData();
      } catch (err) {
        errorAlert(asApiError(err).response?.data?.error || 'Failed to reject item.');
      }
    }
    else if (action === 'delete') {
      const result = await confirmAlert('Delete', 'Delete this draft?', 'Delete', 'Cancel', { confirmButtonColor: '#d33' });
      if (result.isConfirmed) {
        try {
          if (isTemplate) {
            await removeTemplate(targetId);
          } else {
            await removeDocument(targetId);
          }
          successAlert('Deleted', 'Draft removed.');
          fetchData();
        } catch {
          errorAlert('Failed', 'Could not delete item.');
        }
      }
    } else if (action === 'restore') {
      try {
        if (isTemplate) await updateTemplateStatus(targetId, 'draft');
        else await updateStatusSimple(targetId, 'draft');
        successAlert('Restored', 'Restored to draft.');
        fetchData();
      } catch {
        errorAlert('Failed', 'Could not restore item.');
      }
    }
  };

  const handleAddArchiveApprover = (userId: EntityId) => {
    const selectedUser = users.find(u => String(u.id || u.userId) === String(userId));
    if (!selectedUser) return;
    const fullName = selectedUser.name || `${selectedUser.first_name || selectedUser.firstName || ''} ${selectedUser.last_name || selectedUser.lastName || ''}`.trim() || selectedUser.username;
    const newEntry = {
      userId: Number(selectedUser.id || selectedUser.userId),
      name: fullName,
      email: selectedUser.email,
      department: selectedUser.department || '',
      status: 'pending'
    };
    setArchiveApprovers(prev => ({
      ...prev,
      approvers: [...(prev.approvers || []).filter(a => String(a.userId || a.id) !== String(userId)), newEntry]
    }));
  };

  const handleRemoveArchiveApprover = (userId: EntityId) => {
    setArchiveApprovers(prev => ({
      ...prev,
      approvers: (prev.approvers || []).filter(a => String(a.userId || a.id) !== String(userId))
    }));
  };

  const handleSubmitArchiveApproval = async () => {
    if (!archiveTargetItem) return;
    if (!archiveApprovers.approvers || archiveApprovers.approvers.length === 0) {
      errorAlert('Approvers Required', 'Please assign at least one approver for archive approval.');
      return;
    }
    if (!archiveDueDate) {
      errorAlert('Due Date Required', 'Please select a workflow due date.');
      return;
    }

    try {
      const isTemplate = archiveTargetItem.itemType === 'template';
      const itemId = archiveTargetItem.id;

      const finalApprovers = {
        reviewers: (archiveApprovers.reviewers || []).map(r => ({ ...r, status: 'pending', dueDate: archiveDueDate })),
        approvers: (archiveApprovers.approvers || []).map(a => ({ ...a, status: 'pending', dueDate: archiveDueDate }))
      };

      const payload = isTemplate ? { template_approvers: finalApprovers } : { approvers: finalApprovers };

      if (isTemplate) {
        await updateTemplateStatus(itemId!, 'pending_archive_approval', payload);
      } else {
        await updateStatusSimple(itemId!, 'pending_archive_approval', payload);
      }

      successAlert('Submitted for Archive Approval', 'The request has been sent for approval and moved to the Archived tab.');
      setArchiveModalVisible(false);
      setArchiveTargetItem(null);
      fetchData();
    } catch (e) {
      console.error('Failed to submit for archive approval:', e);
      errorAlert('Error', 'Failed to submit item for archive approval.');
    }
  };

  /**
   * Called after a reviewer/approver was replaced. Updates the item in memory right away (so the list shows the
   * new person without waiting for the server), hides the item if the current user gave their own task away,
   * and then reloads the lists.
   */
  const handleReassignSuccess = (
    item: DashboardItem | null | undefined,
    targetUser: WorkflowPerson | null | undefined,
    newUser: WorkflowPerson | null | undefined
  ) => {
    if (!item) return;
    const rawId = String(item.id || item.document_id);

    // Was the person who got replaced the user who is logged in?
    const currentUserId = user?.id ?? user?.userId;
    const currentUserEmail = (user?.email || '').trim().toLowerCase();
    const targetId = targetUser?.userId ?? targetUser?.id;
    const isSelfTarget = (currentUserId !== undefined && targetId !== undefined && String(targetId) === String(currentUserId)) ||
      Boolean(currentUserEmail && targetUser?.email && targetUser.email.trim().toLowerCase() === currentUserEmail);
    if (isSelfTarget) {
      setReassignedIds(prev => new Set([...prev, rawId]));
    }

    // Replace the matching person (by id or email) in one list of the workflow and set them back to "pending".
    const isSameAsTarget = (person: WorkflowPerson) => {
      const personId = person.userId ?? person.id;
      return (targetId !== undefined && personId !== undefined && String(personId) === String(targetId)) ||
        Boolean(targetUser?.email && person.email && person.email.toLowerCase() === targetUser.email.toLowerCase());
    };
    const replaceTarget = (list: WorkflowPerson[] | undefined) =>
      (list || []).map(person => (isSameAsTarget(person) ? { ...person, ...newUser, status: 'pending' } : person));
    const withReplacedTarget = (raw: unknown) => {
      const parsed = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Partial<ArchiveApproverLists> | null;
      const workflow = parsed || { reviewers: [], approvers: [] };
      return { ...workflow, reviewers: replaceTarget(workflow.reviewers), approvers: replaceTarget(workflow.approvers) };
    };

    const isDoc = item.itemType === 'document' || Boolean(item.document_id);
    if (isDoc) {
      setDocuments(prevDocs => prevDocs.map(doc => {
        if (String(doc.document_id || doc.id) !== rawId) return doc;
        try {
          return { ...doc, approvers: withReplacedTarget(doc.approvers || doc.template_approvers) };
        } catch {
          return doc;
        }
      }));
    } else {
      setTemplates(prevTemplates => prevTemplates.map(template => {
        if (String(template.id) !== rawId) return template;
        try {
          return { ...template, template_approvers: withReplacedTarget(template.template_approvers || template.approvers) };
        } catch {
          return template;
        }
      }));
    }

    fetchData();
  };

  const handleApplyFilters = () => {
    setTabFilters(prev => ({
      ...prev,
      [activeTab]: {
        ...prev[activeTab],
        appliedSearch: prev[activeTab].searchVal,
        appliedDept: prev[activeTab].selectedDept,
        appliedStartDate: prev[activeTab].startDate,
        appliedEndDate: prev[activeTab].endDate,
        appliedOwner: prev[activeTab].selectedOwner,
        appliedApproverGroup: prev[activeTab].selectedApproverGroup,
      }
    }));
    setCurrentPage(1);
  };

  const handleClearFilters = () => {
    setTabFilters(prev => {
      const updated: Record<string, DashboardTabFilters> = { ...prev };
      Object.keys(updated).forEach(tab => {
        updated[tab] = {
          searchVal: '',
          selectedDept: '',
          startDate: '',
          endDate: '',
          selectedOwner: '',
          selectedApproverGroup: '',
          sortBy: '',
          appliedSearch: '',
          appliedDept: '',
          appliedStartDate: '',
          appliedEndDate: '',
          appliedOwner: '',
          appliedApproverGroup: '',
        };
      });
      return updated as Record<DashboardTab, DashboardTabFilters>;
    });
    setCurrentPage(1);
  };

  const filterList = (items: DashboardItem[], type: 'template' | 'document') => {
    const list = items
      .map(item => computeItemDetailsAndFilter(item, type, {
        progressOverrides,
        pinnedIds,
        activeTab,
        appliedSearch,
        appliedDept,
        appliedStartDate,
        appliedEndDate,
        appliedOwner,
        appliedApproverGroup,
        currentUser: user,
        viewAllReadOnly,
        users,
        reassignedIds
      }))
      .filter(item => item !== null);

    // Defense-in-depth: Deduplicate multiple drafts/revisions or published ladder versions in the same family
    const seenMap = new Map<string, DashboardItem>();
    for (const item of list) {
      const rawId = String(item!.id || item!.document_id);
      
      let familyKey = rawId;
      if (activeTab === 'Published') {
        // Ladder System for Published: Keep ONLY the single latest published version per family/name
        // When Version 2 was published and revised to create Version 3 (Draft), only Version 2 appears in Published.
        // Predecessor versions (Version 1, etc.) must NEVER appear in Published alongside Version 2.
        familyKey = `${type}-family-${(item!.name || item!.title || '').trim().toLowerCase()}`;
      } else if (activeTab === 'In Progress' || activeTab === 'Draft') {
        if (item!.revision_parent_id) {
          familyKey = `${type}-parent-${item!.revision_parent_id}`;
        } else if ((item!.status || '').toLowerCase() === 'draft' || (item!.status || '').toLowerCase() === 'archive_draft') {
          familyKey = `${type}-draft-${rawId}`;
        }
      }

      if (!seenMap.has(familyKey)) {
        seenMap.set(familyKey, item!);
      } else {
        const prev = seenMap.get(familyKey);
        if (activeTab === 'Published') {
          // Keep the highest version number
          const prevVer = parseFloat(String(prev!.version)) || 1.0;
          const currVer = parseFloat(String(item!.version)) || 1.0;
          if (currVer > prevVer) {
            seenMap.set(familyKey, item!);
          } else if (currVer === prevVer) {
            const prevDate = new Date(prev!.updated_at || prev!.created_at || 0);
            const currDate = new Date(item!.updated_at || item!.created_at || 0);
            if (currDate > prevDate) {
              seenMap.set(familyKey, item!);
            }
          }
        } else {
          const prevDate = new Date(prev!.updated_at || prev!.created_at || 0);
          const currDate = new Date(item!.updated_at || item!.created_at || 0);
          if (currDate > prevDate) {
            seenMap.set(familyKey, item!);
          }
        }
      }
    }

    return Array.from(seenMap.values());
  };

  const filteredTemplates = (dashboardType === 'all' || dashboardType === 'templates') ? filterList(templates, 'template') : [];
  const filteredDocs = (dashboardType === 'all' || dashboardType === 'documents') ? filterList(documents, 'document') : [];
  const allItems = [...filteredTemplates, ...filteredDocs];

  const sortedItems = [...allItems].sort((a, b) => {
    if (sortBy === 'name') {
      const nameA = (a.name || a.title || '').toLowerCase();
      const nameB = (b.name || b.title || '').toLowerCase();
      return nameA.localeCompare(nameB);
    }
    if (sortBy === 'version') {
      const verA = parseFloat(String(a.version)) || 1.0;
      const verB = parseFloat(String(b.version)) || 1.0;
      return verB - verA;
    }
    if (sortBy === 'completion') {
      const compA = Number(a.progress_value || 0);
      const compB = Number(b.progress_value || 0);
      return compB - compA;
    }

    // Default and 'date' / 'latest': Always sort from latest/newest to oldest
    const getTime = (it: DashboardItem) => {
      const val = it.updated_at || it.created_at || it.createdAt || it.updatedAt;
      if (!val) return 0;
      const parsed = new Date(val).getTime();
      return isNaN(parsed) ? 0 : parsed;
    };
    const diff = getTime(b) - getTime(a);
    if (diff !== 0) return diff;
    return String(b.id || '').localeCompare(String(a.id || ''));
  });

  const pinnedItems = sortedItems.filter(item => item.is_pinned === 1);
  const tabItems = sortedItems.filter(item => item.is_pinned !== 1);
  const paginatedItems = tabItems.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const totalPages = Math.ceil(tabItems.length / pageSize) || 1;
  const itemsPerPage = pageSize;

  const isUserInvolved = (item: DashboardItem, type: 'template' | 'document') => {
    if (!user) return false;
    // Auditors (temporary_view) only ever see their bound Published docs. Gate every
    // derived view (table rows, counters, tab counts) to Published-status items so
    // auditors never see DRAFT / In Progress items. Other roles keep the rule below.
    if (getActiveRbacKey(user) === 'temporary_view') {
      const s = (item.status || '').toLowerCase();
      return type === 'document' && s === 'published';
    }
    if (getActiveRbacKey(user) === 'consultant') {
      const s = (item.status || '').toLowerCase();
      return type === 'document' && ['pending_review', 'reviewed', 'pending_approval', 'pending_revision'].includes(s);
    }
    if (isAdminActor(user) || (type === 'template' && getActiveRbacKey(user) === 'project_manager')) return true;
    if (Number(item.created_by) === Number(user.id)) return true;
    // Client: a Reviewer / Approver sees all Published items of the organization (the backend sends them), not only the
    // ones they are invited to.
    // (also View Only users: the backend only sends them published items, and counters must match the list)
    {
      const _status = (item.status || '').toLowerCase();
      if (_status === 'published' || _status === 'active' || _status === 'pending_revision' || _status === 'archived' || _status === 'old') return true;
    }
    const raw = item.approvers || item.template_approvers;
    if (raw) {
      try {
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        const reviewers = Array.isArray(parsed.reviewers) ? parsed.reviewers : [];
        const approvers = Array.isArray(parsed.approvers) ? parsed.approvers : [];
        const people = [...reviewers, ...approvers];
        const userEmail = user.email ? String(user.email).toLowerCase() : '';
        return people.some((p) => {
          const byId = String(p.userId || p.id || '') === String(user.id);
          const byEmail = userEmail && String(p.email || '').toLowerCase() === userEmail;
          return byId || byEmail;
        });
      } catch (e) {
        // ignore
      }
    }
    return false;
  };

  // Counters must describe the same rows as the list. With "View all" on the list shows rows the user is not
  // involved in, so the counters stop requiring involvement too (never for Auditors: they stay bound to Published).
  const countsAsVisible = (item: DashboardItem, type: 'template' | 'document') =>
    (viewAllReadOnly && !['temporary_view', 'consultant'].includes(getActiveRbacKey(user))) || isUserInvolved(item, type);

  const getFilteredCountForScope = (list: DashboardItem[], type: 'template' | 'document') => {
    return list
      .map(item => computeItemDetailsAndFilter(item, type, {
        progressOverrides,
        pinnedIds,
        activeTab,
        appliedSearch,
        appliedDept,
        appliedStartDate,
        appliedEndDate,
        appliedOwner,
        appliedApproverGroup,
        currentUser: user,
        viewAllReadOnly,
        users,
        ignoreTabStatus: true,
        reassignedIds
      }))
      .filter(item => item !== null && countsAsVisible(item, type)).length;
  };

  const templatesCount = getFilteredCountForScope(templates, 'template');
  const docsCount = getFilteredCountForScope(documents, 'document');
  const scopeCounts = {
    all: templatesCount + docsCount,
    documents: docsCount,
    templates: templatesCount
  };

  const distinctDepts = departments.map((d) => d.name) || [];
  const distinctOwners = Array.from(new Set(allItems.map(i => i.created_by_name).filter(Boolean)));
  const distinctApproverGroups = ['Review', 'Approver'];

  const getTabCount = (tabName: DashboardTab) => {
    const isDocScope = dashboardType === 'all' || dashboardType === 'documents';
    const isTempScope = dashboardType === 'all' || dashboardType === 'templates';

    const getCleanCount = (items: DashboardItem[], type: 'template' | 'document') => {
      const filtered = items.filter(item => {
        const s = (item.status || '').toLowerCase();
        let match = false;
        if (tabName === 'Draft') match = s === 'draft' || s === 'archive_draft';
        else if (tabName === 'In Progress') match = ['draft', 'pending', 'pending_review', 'pending_approval', 'reviewed', 'approved'].includes(s);
        else if (tabName === 'Published') match = s === 'published' || s === 'active' || s === 'pending_revision';
        else if (tabName === 'Archived') match = ['archived', 'old', 'archive_draft', 'pending_archive_approval', 'pending_archive_review', 'archive_reviewed'].includes(s);
        
        if (!match || !countsAsVisible(item, type)) return false;

        // If search is active, reflect search match count for each tab
        if (appliedSearch && appliedSearch.trim()) {
          const res = computeItemDetailsAndFilter(item, type, {
            progressOverrides,
            pinnedIds,
            activeTab: tabName,
            appliedSearch,
            appliedDept: '',
            appliedStartDate: '',
            appliedEndDate: '',
            appliedOwner: '',
            appliedApproverGroup: '',
            currentUser: user,
            viewAllReadOnly,
            users,
            ignoreTabStatus: true,
            reassignedIds
          });
          if (!res) return false;
        }

        return true;
      });

      if (tabName === 'Published') {
        const seen = new Set();
        let count = 0;
        for (const it of filtered) {
          const key = (it.name || it.title || '').trim().toLowerCase();
          if (!seen.has(key)) {
            seen.add(key);
            count++;
          }
        }
        return count;
      }

      if (tabName === 'Draft' || tabName === 'In Progress') {
        const seen = new Set();
        let count = 0;
        for (const it of filtered) {
          const key = it.revision_parent_id 
            ? `parent-${it.revision_parent_id}` 
            : `name-${(it.name || it.title || '').trim().toLowerCase()}-v${it.version || '1'}`;
          if (!seen.has(key)) {
            seen.add(key);
            count++;
          }
        }
        return count;
      }
      return filtered.length;
    };

    const tCount = isTempScope ? getCleanCount(templates, 'template') : 0;
    const dCount = isDocScope ? getCleanCount(documents, 'document') : 0;

    return tCount + dCount;
  };

  return {
    dashboardType, setDashboardType, activeTab, setActiveTab, viewMode, setViewMode, loading,
    pinnedItems, tabItems, paginatedItems, scopeCounts, distinctDepts, distinctOwners,
    distinctApproverGroups, getTabCount, currentPage, setCurrentPage, pageSize,
    searchVal, setSearchVal, selectedDept, setSelectedDept, startDate, setStartDate,
    endDate, setEndDate, selectedOwner, setSelectedOwner, selectedApproverGroup,
    setSelectedApproverGroup, handleApplyFilters, handleClearFilters, handleTogglePin,
    handleProgressChange, handleAction, setAppliedSearch, sortBy, setSortBy,
    viewAllReadOnly, setViewAllReadOnly, totalPages, itemsPerPage,
    documents, templates, documentsCount: docsCount, templatesCount,
    users, departments, fetchData, handleReassignSuccess,
    archiveModalVisible, setArchiveModalVisible, archiveTargetItem, setArchiveTargetItem,
    archiveApprovers, setArchiveApprovers, archiveDueDate, setArchiveDueDate,
    handleAddArchiveApprover, handleRemoveArchiveApprover, handleSubmitArchiveApproval,
    inboundBlockedModalVisible, setInboundBlockedModalVisible,
    inboundReferencingItems, setInboundReferencingItems,
    inboundTargetTitle, setInboundTargetTitle,
    inboundTargetId, setInboundTargetId,
    isCheckingInbound,
    handleRecheckInbound: async () => {
      if (!inboundTargetId) return;
      setIsCheckingInbound(true);
      try {
        const checkRes = await checkInboundReferences(inboundTargetId);
        if (checkRes && checkRes.isBlocked && checkRes.referencingItems?.length > 0) {
          setInboundReferencingItems(checkRes.referencingItems);
          toastAlert(`Still referenced by ${checkRes.referencingItems.length} active item(s).`, 'info');
        } else {
          setInboundBlockedModalVisible(false);
          setInboundReferencingItems([]);
          successAlert('Cleared!', 'All references to this document have been removed. You can now archive it.');
        }
      } catch (err) {
        console.error('Failed to recheck inbound references:', err);
      } finally {
        setIsCheckingInbound(false);
      }
    }
  };
}

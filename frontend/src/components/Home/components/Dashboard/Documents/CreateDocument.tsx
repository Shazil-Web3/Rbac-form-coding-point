import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import apiClient from '../../../../../api/apiClient';
import { getDocumentsForRelated } from '../../../../../api/documents';
import type { RelatedDocumentSummary } from '../../../../../api/documents';
import { errorAlert, toastAlert, warningAlert } from '../../../../../utils/alerts';
import { getMissingMandatoryDepartments } from '../../../../../utils/mandatoryApprovers';
import { Form, Button, Row, Col, Tabs, Badge, Dropdown, Tooltip, message, Empty } from 'antd';
import { FileTextOutlined, FileTextTwoTone, TeamOutlined as TeamOutlinedTwo, EditOutlined, FileSearchOutlined, LeftOutlined, RightOutlined, DownOutlined, HistoryOutlined, SaveOutlined, PaperClipOutlined, BookOutlined, TeamOutlined, MessageOutlined, ArrowLeftOutlined } from '@ant-design/icons';
import { countBlanksInHtml } from '../../../../../utils/templateUtils';
import TemplateApproversModal from '../Templates/CreateTemplate/components/TemplateApproversModal';
import { useAutoSave } from '../Templates/CreateTemplate/hooks/useAutoSave';
import moment from 'moment';
import AttachmentsTab from '../../../../documentReview/tabs/AttachmentsTab';
import ReferencesTab from '../../../../documentReview/tabs/ReferencesTab';
import TemplateRevisionHistoryTab from '../../../../documentReview/tabs/TemplateRevisionHistoryTab';
import ImpactAssessment from '../Templates/CreateTemplate/components/ImpactAssessment';
import TemplateNotesTab from '../../../../documentReview/tabs/TemplateNotesTab';
import TemplateApproversTab from '../../../../documentReview/tabs/TemplateApproversTab';
import { DOC_REVIEWER_ROLE, DOC_APPROVER_ROLE, isMeaningfulContent, extractTemplateContent, extractDocumentContent } from './helpers/createDocumentHelpers';
import { TemplateChangeWarningModal } from './components/CreateDocumentModals';
import { useDirectApprovalWarning } from '../../../../shared/DirectApprovalWarning';
import DocumentBasicInfoTab from "./tabs/DocumentBasicInfoTab";
import DocumentTasksTab from "./tabs/DocumentTasksTab";
import DocumentContentTab from "./tabs/DocumentContentTab";
import useDocumentNumbering from "./hooks/useDocumentNumbering";
import useDocumentPersistence, { hasWrittenContent } from "./hooks/useDocumentPersistence";
import TitleRequiredModal from '../../../../shared/TitleRequiredModal';
import type { NavigateFunction } from 'react-router-dom';
import type { DashboardItem } from '../../../../../pages/new/Hub/hubTypes';
import type { AuthUser } from '../../../../../types';
import type { AccountDepartment, AccountUser } from '../../../homeTypes';
import type { DocumentContentData, DocumentImpactData, DocumentParticipant, DocumentRequiredApprover, DocumentTabStatus, DocumentTask, DocumentWorkflowApprovers } from './documentTypes';
import type { TemplateRequiredApprover } from '../Templates/templateTypes';
import type { ReferenceEntry } from '../../../../../utils/referenceUtils';
import { defaultDueDatePickerValue } from '../../../../../utils/defaultDueDate';


// Helpers & constants extracted to ./helpers/createDocumentHelpers.js

/** The text a reader sees in some HTML (tags and extra spaces removed). */
const visibleText = (html: unknown) =>
  String(html ?? '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
interface CreateDocumentProps {
  /** Navigation function handed in by the Home page (falls back to the router's own). */
  navigate?: NavigateFunction;
  user?: AuthUser | null;
  users: AccountUser[];
  templates: DashboardItem[];
  /** The template to start the document from. */
  template?: DashboardItem | null;
  /** An existing document to start from. */
  document?: DashboardItem | null;
  departments?: AccountDepartment[];
  onSuccess?: () => void;
  onCancel?: () => void;
}

const CreateDocument = ({ navigate: propNavigate, user, users, templates, template, document, departments = [], onSuccess, onCancel }: CreateDocumentProps) => {
  const [form] = Form.useForm();
  const hookNavigate = useNavigate();
  const navigate = propNavigate || hookNavigate;

  // Set below once the save hooks exist: saves what was typed before the page is left.
  const saveBeforeLeaveRef = useRef<(() => Promise<boolean>) | null>(null);

  // The small "write the title first" popup (`leaving`: opened because the user tried to leave the page).
  const [titlePrompt, setTitlePrompt] = useState<{ open: boolean; leaving: boolean }>({ open: false, leaving: false });

  // Visible text of the content that was loaded from a template / saved document. Leaving the page without
  // changing it needs no "write a title" question: there is nothing the user wrote.
  const loadedContentTextRef = useRef('');
  const snapshotLoadedContent = useCallback((loaded?: DocumentContentData | null) => {
    loadedContentTextRef.current = visibleText(loaded?.content ?? loaded?.htmlContent);
  }, []);

  const leaveScreen = () => {
    if (typeof onCancel === 'function') {
      try {
        onCancel();
        return;
      } catch (err) {
        console.error('Error invoking onCancel callback:', err);
      }
    }
    try {
      if (window.history && window.history.length > 1) {
        navigate(-1);
      } else {
        navigate('/dashboard');
      }
    } catch (_) {
      window.location.href = '/dashboard';
    }
  };

  const handleCancelClick = (e: React.SyntheticEvent) => {
    if (e) {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopPropagation === 'function') e.stopPropagation();
    }
    // Something was written but there is no title yet: it cannot be saved without one, so ask first
    // instead of losing it silently.
    const hasNoTitle = !String(form.getFieldValue('title') ?? '').trim();
    const current = contentDataRef.current;
    const isChangedByUser = visibleText(current?.content ?? current?.htmlContent) !== loadedContentTextRef.current;
    if (hasNoTitle && isChangedByUser && hasWrittenContent(current)) {
      setTitlePrompt({ open: true, leaving: true });
      return;
    }
    const save = saveBeforeLeaveRef.current;
    if (!save) {
      leaveScreen();
      return;
    }
    // never keep the user waiting more than 4 seconds for the save
    Promise.race([save().catch(() => false), new Promise((resolve) => setTimeout(resolve, 4000))]).then(leaveScreen);
  };
  const creatorId = user?.id ?? user?.userId;
  const [activeTab, setActiveTab] = useState("basicInfo");
  const [tasks, setTasks] = useState<DocumentTask[]>([{ title: '', description: '', dueDate: null }]);
  const [participants, setParticipants] = useState<DocumentParticipant[]>([]);
  const [contentData, setContentData] = useState<DocumentContentData | null>(null);
  const contentDataRef = useRef<DocumentContentData | null>(null);
  const [contentVersion, setContentVersion] = useState(0);

  const updateContentData = useCallback((valOrFn: React.SetStateAction<DocumentContentData | null>) => {
    setContentData((prev) => {
      const next = typeof valOrFn === 'function' ? valOrFn(prev!) : valOrFn;
      contentDataRef.current = next;
      return next;
    });
  }, []);
  const [templateChangeModalVisible, setTemplateChangeModalVisible] = useState(false);
  const pendingTemplateChangeRef = useRef<{ newId: string | number; oldId?: string | number | null } | null>(null); // stores { newId, oldId }
  const appliedTemplateRef = useRef<string | number | null | undefined>(undefined);
  const [currentDocumentId, setCurrentDocumentId] = useState<string | null>(null);
  const [documentNotes, setDocumentNotes] = useState('');
  const [tempAttachments, setTempAttachments] = useState<unknown[]>([]);
  const [tempReferences, setTempReferences] = useState<unknown[]>([]);
  const [tempManualReferences, setTempManualReferences] = useState<unknown[]>([]);
  const [impactData, setImpactData] = useState<DocumentImpactData>({
    // existing fields
    departmentImpacts: [],
    affectedSystems: [],
    implementationEffort: 'medium',
    trainingRequired: false,
    impactNotes: '',
    // impact template
    impactTemplates: [] // Array containing at most one { id, name, content, filledValues }
  });
  const currentDocumentIdRef = useRef<string | null>(null);
  const isCreatingRef = useRef(false);

  // Related Documents (client's feature): in-progress documents (draft, review, approval) chosen on Basic Info
  const [relatedDocumentIds, setRelatedDocumentIds] = useState<string[]>([]);
  const [relatedDocumentCandidates, setRelatedDocumentCandidates] = useState<RelatedDocumentSummary[]>([]);
  useEffect(() => {
    let isMounted = true;
    getDocumentsForRelated()
      .then((docs) => {
        if (isMounted && Array.isArray(docs)) setRelatedDocumentCandidates(docs);
      })
      .catch(() => {});
    return () => { isMounted = false; };
  }, []);

  // Numbering system hook
  const {
    documentNumber,
    setDocumentNumber,
    projectNumber,
    costCenterNumber,
    updateDepartmentNumbers,
  } = useDocumentNumbering({ user, form, document });

  useEffect(() => {
    if (currentDocumentId) currentDocumentIdRef.current = currentDocumentId;
  }, [currentDocumentId]);

  // Sync references from contentData to tempReferences and tempManualReferences for the References tab
  useEffect(() => {
    if (contentData?.references && Array.isArray(contentData.references)) {
      setTempReferences(contentData.references.filter(r => !r.isManual && r.refAnchor));
    }
    if (contentData?.manualReferences && Array.isArray(contentData.manualReferences)) {
      setTempManualReferences(contentData.manualReferences);
    } else if (contentData?.references && Array.isArray(contentData.references)) {
      setTempManualReferences(contentData.references.filter(r => r.isManual || !r.refAnchor));
    }
  }, [contentData?.references, contentData?.manualReferences]);

  const [documentApproversModalVisible, setDocumentApproversModalVisible] = useState(false);
  const [documentWorkflowApprovers, setDocumentWorkflowApprovers] = useState<DocumentWorkflowApprovers>({
    reviewers: [],
    approvers: []
  });
  const [documentRequiredApprovers, setDocumentRequiredApprovers] = useState<DocumentRequiredApprover[]>([]);
  const [approverType, setApproverType] = useState('review');
  const [sharedDueDate, setSharedDueDate] = useState<string | null>(defaultDueDatePickerValue);
  // One-line warning when the document is sent directly for approval, without a review.
  const { guardDirectApproval, directApprovalWarning } = useDirectApprovalWarning('document');
  const [tabStatus, setTabStatus] = useState<DocumentTabStatus>({
    basicInfo: "incomplete",
    tasks: "incomplete",
    approvers: "incomplete",
    content: "incomplete",
    notes: "incomplete",
    impact: "incomplete",
    review: "incomplete"
  });

  const parsedTemplateForApprovers = useMemo(() => {
    return {
      status: document?.status || 'draft',
      required_approvers: documentRequiredApprovers,
      template_approvers: documentWorkflowApprovers,
      document_id: currentDocumentId || document?.document_id || document?.id
    };
  }, [document, documentRequiredApprovers, documentWorkflowApprovers, currentDocumentId]);

  const getCurrentUsersToShow = useCallback(() => {
    if (!documentWorkflowApprovers) return [];
    const { reviewers = [], approvers = [] } = documentWorkflowApprovers;
    return [...reviewers, ...approvers];
  }, [documentWorkflowApprovers]);

  const updateMetadata = useCallback(async (data: { approvers?: DocumentRequiredApprover[]; [field: string]: unknown }) => {
    if (data.approvers) {
      setDocumentRequiredApprovers(data.approvers);
    }
  }, []);

  // Filter templates to only show published and pending_revision status, plus the document's currently selected template version even if revised
  const availableTemplates = templates.filter(template =>
    template.status === 'published' ||
    template.status === 'pending_revision' ||
    (document && template.id === document.template_id)
  );

  // Helper: load all approver data from a template object into state
  const loadApproversFromTemplate = useCallback((t: DashboardItem | null) => {
    if (!t) {
      setDocumentRequiredApprovers([]);
      setDocumentWorkflowApprovers({ reviewers: [], approvers: [] });
      return;
    }

    // Check if the template has custom admin-assigned document approvers first!
    if (t.custom_document_approvers) {
      try {
        const parsedCustom = typeof t.custom_document_approvers === 'string'
          ? JSON.parse(t.custom_document_approvers)
          : t.custom_document_approvers;
        
        if (Array.isArray(parsedCustom) && parsedCustom.length > 0) {
          // If it's the new format (array of sets), default to the first set
          if (parsedCustom[0].name !== undefined) {
            const firstSet = parsedCustom[0];
            const customDepts = firstSet.departments.map((item: TemplateRequiredApprover, idx: number) => ({
              key: idx,
              department: item.department,
              mandatory: true,
              stage: item.stage || 1
            }));
            setDocumentRequiredApprovers(customDepts);
            setDocumentWorkflowApprovers({
              reviewers: [],
              approvers: [],
              selectedSetId: firstSet.id,
              selectedSetName: firstSet.name,
              selectedSetComment: firstSet.comment
            });
            return;
          } else {
            // Legacy single set format
            const customDepts = parsedCustom.map((item, idx) => ({
              key: idx,
              department: item.department,
              mandatory: true,
              stage: item.stage || 1
            }));
            setDocumentRequiredApprovers(customDepts);
            setDocumentWorkflowApprovers({
              reviewers: [],
              approvers: [],
              selectedSetId: 'default',
              selectedSetName: 'Default Set',
              selectedSetComment: ''
            });
            return;
          }
        }
      } catch (e) {
        console.error("Error loading custom document approvers from template:", e);
      }
    }

    // If no custom_document_approvers are configured for this template in Account Management,
    // default document required approvers and workflow approvers to empty
    setDocumentRequiredApprovers([]);
    setDocumentWorkflowApprovers({ reviewers: [], approvers: [] });
  }, []);

  useEffect(() => {
    if (template?.id) {
      let isCancelled = false;
      const loadTemplateDetails = async () => {
        const t = (templates || []).find(tpl => String(tpl.id) === String(template.id)) || template;
        const deptName = t.department || t.category || undefined;
        form.setFieldsValue({
          templateId: t.id,
          ...(deptName ? { department: deptName } : {})
        });
        // Sync the applied-template ref so the first programmatic selection
        // is not treated as a "change away from an existing template".
        appliedTemplateRef.current = t.id;
        loadApproversFromTemplate(t);

        let fullTemplate = t;
        if (!fullTemplate.content && !fullTemplate.comments) {
          try {
            const res = await apiClient.get(`/api/get_template/${t.id}`);
            if (res.data && !isCancelled) {
              fullTemplate = res.data;
              loadApproversFromTemplate(fullTemplate);
            }
          } catch (err) {
            console.error('Failed to fetch full template details in CreateDocument:', err);
          }
        }
        if (isCancelled) return;
        const extracted = extractTemplateContent(fullTemplate);
        if (extracted && (extracted.content || extracted.pagesState || extracted.logo)) {
          setContentData(extracted);
          snapshotLoadedContent(extracted);
        }
        if (fullTemplate.notes) {
          setDocumentNotes(fullTemplate.notes as string);
          form.setFieldsValue({ notes: fullTemplate.notes });
        }
      };

      loadTemplateDetails();
      return () => { isCancelled = true; };
    }
  }, [template, form, templates, loadApproversFromTemplate, snapshotLoadedContent]);

  // Auto-fill from base document
  useEffect(() => {
    if (document) {
      let isCancelled = false;
      const loadDocDetails = async () => {
        const matchingTemplateId = document.template_id || undefined;
        let fullDoc = document;
        const docId = document.document_id || document.id;

        if (docId && (!fullDoc.content && !fullDoc.comments && !fullDoc.elements)) {
          try {
            const res = await apiClient.get(`/api/get_document/${docId}`);
            if (res.data && !isCancelled) {
              fullDoc = res.data;
            }
          } catch (err) {
            console.error('Failed to fetch full document details in CreateDocument:', err);
          }
        }
        if (isCancelled) return;

        const extracted = extractDocumentContent(fullDoc);
        const deptName = fullDoc.department || extracted.logoTextRight || undefined;

        form.setFieldsValue({
          title: fullDoc.title || '',
          templateId: matchingTemplateId,
          department: deptName,
          ...(fullDoc.notes ? { notes: fullDoc.notes } : {})
        });

        if (fullDoc.notes) {
          setDocumentNotes(fullDoc.notes as string);
        }

        // Sync applied-template ref so switching away later correctly detects
        // the pre-filled template as the "old" value.
        if (matchingTemplateId) {
          appliedTemplateRef.current = matchingTemplateId as string | number;
        }

        // Load content
        setContentData(extracted);
        snapshotLoadedContent(extracted);

        // Load tasks
        if (fullDoc.tasks) {
          try {
            const parsedTasks = typeof fullDoc.tasks === 'string' ? JSON.parse(fullDoc.tasks) : fullDoc.tasks;
            if (Array.isArray(parsedTasks)) {
              setTasks(parsedTasks.map(t => ({
                title: t.title || '',
                description: t.description || '',
                dueDate: t.due_date ? moment(t.due_date) : null
              })));
            }
          } catch (e) {
            console.error("Error parsing document tasks", e);
          }
        }

        // Load participants
        if (fullDoc.participants) {
          try {
            const parsedParts = typeof fullDoc.participants === 'string' ? JSON.parse(fullDoc.participants) : fullDoc.participants;
            if (Array.isArray(parsedParts)) {
              setParticipants(parsedParts.map(p => ({
                userId: p.user_id || p.userId,
                role: p.role || 'viewer'
              })));
            }
          } catch (e) {
            console.error("Error parsing document participants", e);
          }
        }

        // Load impact assessment data
        if (fullDoc.impact) {
          try {
            const parsedImpact = typeof fullDoc.impact === 'string' ? JSON.parse(fullDoc.impact) : fullDoc.impact;
            if (parsedImpact && typeof parsedImpact === 'object') {
              let impactTemplates = parsedImpact.impactTemplates || [];
              
              // Backward compatibility: handle old single template format
              if (impactTemplates.length === 0 && parsedImpact.impactTemplateId) {
                impactTemplates = [{
                  id: parsedImpact.impactTemplateId,
                  name: templates.find(t => t.id === parsedImpact.impactTemplateId)?.name || 'Impact Template',
                  content: parsedImpact.impactTemplateContent || '',
                  filledValues: parsedImpact.impactFilledValues || [],
                  dropdownValues: parsedImpact.impactDropdownValues || [],
                }];
              }

              setImpactData({
                // existing fields
                departmentImpacts: parsedImpact.departmentImpacts || [],
                affectedSystems: parsedImpact.affectedSystems || [],
                implementationEffort: parsedImpact.implementationEffort || 'medium',
                trainingRequired: parsedImpact.trainingRequired || false,
                impactNotes: parsedImpact.impactNotes || '',
                impactTemplates: impactTemplates
              });
              // Sync the Impact Template dropdown with the form
              if (impactTemplates.length > 0) {
                form.setFieldsValue({ impactTemplateId: impactTemplates[0].id });
              }
            }
          } catch (e) {
            console.error("Error parsing document impact", e);
          }
        }

        // Load required approvers from document
        if (fullDoc.required_approvers) {
          try {
            const parsed = typeof fullDoc.required_approvers === 'string'
              ? JSON.parse(fullDoc.required_approvers)
              : fullDoc.required_approvers;
            setDocumentRequiredApprovers(parsed || []);
          } catch (e) {
            console.error("Error parsing document required approvers", e);
          }
        }

        // Load workflow approvers (reviewer/approver user config) from the document's persisted state.
        // The backend normalizes documents.approvers → template_approvers for the client.
        if (fullDoc.template_approvers) {
          try {
            const parsed = typeof fullDoc.template_approvers === 'string'
              ? JSON.parse(fullDoc.template_approvers)
              : fullDoc.template_approvers;
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              setDocumentWorkflowApprovers({
                reviewers: Array.isArray(parsed.reviewers) ? parsed.reviewers : [],
                approvers: Array.isArray(parsed.approvers) ? parsed.approvers : []
              });
            }
          } catch (e) {
            console.error("Error parsing document template_approvers", e);
          }
        }

        // Set all form/tab status as complete since they are loaded from a valid published document
        setTabStatus({
          basicInfo: "complete",
          tasks: "complete",
          approvers: "complete",
          content: "complete",
          impact: "complete",
          review: "complete"
        });
      };

      loadDocDetails();
      return () => { isCancelled = true; };
    }
  }, [document, form, templates, snapshotLoadedContent]);

  // Handler: user selects or clears Impact Template in BasicInfo
  const handleImpactTemplateChange = useCallback(async (templateId: string | number) => {
    if (!templateId) {
      setImpactData(prev => ({
        ...prev,
        impactTemplates: []
      }));
      return;
    }

    let selectedTemplate = templates.find(t => t.id === templateId);
    if (!selectedTemplate) return;

    if (!selectedTemplate.content && !selectedTemplate.comments) {
      try {
        const res = await apiClient.get(`/api/get_template/${templateId}`);
        if (res.data) selectedTemplate = res.data;
      } catch (e) {
        console.error('Error fetching impact template:', e);
      }
    }

    const extracted = extractTemplateContent(selectedTemplate);
    const newTemplate = {
      id: templateId,
      name: selectedTemplate!.name,
      content: extracted?.content || '',
      filledValues: [] as string[],
      dropdownValues: [] as string[],
    };

    setImpactData(prev => ({
      ...prev,
      impactTemplates: [newTemplate]
    }));
  }, [templates]);

  const selectedTemplateIdWatch = Form.useWatch('templateId', form);
  const selectedTemplate = useMemo(() => {
    const tId = selectedTemplateIdWatch || document?.template_id;
    return templates.find(t => t.id === tId);
  }, [selectedTemplateIdWatch, templates, document]);
  const prevTplRef = useRef(selectedTemplateIdWatch);
  useEffect(() => {
    const prev = prevTplRef.current;
    prevTplRef.current = selectedTemplateIdWatch;

    // Fire when template value actually changes. The old `prev !== undefined`
    // guard was preventing this from running on programmatic initial selection
    // (e.g. when the `template` prop sets the form value on mount) — causing inconsistency.
    if (prev !== selectedTemplateIdWatch) {
      // Content clearing is now handled by confirmTemplateChange; skip auto-clear here
      // to avoid double-clearing when the modal's confirmed change updates the form.

      if (selectedTemplateIdWatch) {
        const t = templates.find(tpl => tpl.id === selectedTemplateIdWatch);
        loadApproversFromTemplate(t || null);
      } else {
        // Template cleared
        setDocumentRequiredApprovers([]);
        setDocumentWorkflowApprovers({ reviewers: [], approvers: [] });
      }
    }
  }, [selectedTemplateIdWatch, templates, loadApproversFromTemplate]);

  /**
   * Intercepts template selection changes.
   * Case 1 — Editor is empty:
   *   Do NOT show popup. Immediately load the selected template's content.
   * Case 2 — Editor contains manually entered content (and no template loaded yet):
   *   Show confirmation popup warning that changing the template will replace the current content.
   * Case 3 — A template is already loaded:
   *   Show confirmation popup. If confirmed, completely replace with new template.
   */
  const handleTemplateSelectChange = useCallback(async (newTemplateId: string | number) => {
    const oldId = appliedTemplateRef.current;
    const currentContent = contentDataRef.current || contentData;
    const hasMeaningful = isMeaningfulContent(currentContent?.content);
    const hasExistingTemplate = oldId !== undefined && oldId !== null;

    // If picking the exact same template, do nothing
    if (hasExistingTemplate && oldId === newTemplateId) {
      return;
    }

    // Determine if warning is needed:
    // Case 2: User has manually entered content (hasMeaningful is true) even if no template was chosen yet.
    // Case 3: A template was already chosen (hasExistingTemplate is true) and user changes to another template or clears it.
    const shouldWarn = (hasMeaningful && !hasExistingTemplate) || (hasExistingTemplate && oldId !== newTemplateId);

    if (shouldWarn) {
      pendingTemplateChangeRef.current = { newId: newTemplateId, oldId };
      // Revert the form field to the OLD value so the Select visually stays on previous value
      form.setFieldValue('templateId', oldId);
      setTemplateChangeModalVisible(true);
    } else {
      // Case 1 — Editor is empty (or no warning needed)
      appliedTemplateRef.current = newTemplateId;
      if (newTemplateId) {
        let tpl = templates.find(t => t.id === newTemplateId);
        if (tpl && !tpl.content && !tpl.comments) {
          try {
            const res = await apiClient.get(`/api/get_template/${newTemplateId}`);
            if (res.data) tpl = res.data;
          } catch (e) {
            console.error('Error fetching template content on select change:', e);
          }
        }
        if (tpl) {
          const extracted = extractTemplateContent(tpl);
          updateContentData(extracted);
          snapshotLoadedContent(extracted);
          loadApproversFromTemplate(tpl);
        } else {
          updateContentData(null);
        }
      } else {
        updateContentData(null);
      }
      form.setFieldValue('templateId', newTemplateId);
      setContentVersion(v => v + 1);
    }
  }, [form, contentData, templates, loadApproversFromTemplate, updateContentData, snapshotLoadedContent]);

  /** Called when the user clicks "Yes, change template" in the warning modal */
  const confirmTemplateChange = useCallback(async () => {
    const { newId } = pendingTemplateChangeRef.current || {};
    pendingTemplateChangeRef.current = null;
    setTemplateChangeModalVisible(false);
    
    appliedTemplateRef.current = newId;

    if (newId) {
      let tpl = templates.find(t => t.id === newId);
      if (tpl && !tpl.content && !tpl.comments) {
        try {
          const res = await apiClient.get(`/api/get_template/${newId}`);
          if (res.data) tpl = res.data;
        } catch (e) {
          console.error('Error fetching template on change confirm:', e);
        }
      }
      if (tpl) {
        const extracted = extractTemplateContent(tpl);
        updateContentData(extracted);
        snapshotLoadedContent(extracted);
        loadApproversFromTemplate(tpl);
      } else {
        updateContentData(null);
      }
    } else {
      updateContentData(null);
    }

    form.setFieldValue('templateId', newId);
    setContentVersion(v => v + 1);
  }, [form, templates, loadApproversFromTemplate, updateContentData, snapshotLoadedContent]);

  /** Called when the user cancels the template-change warning */
  const cancelTemplateChange = useCallback(() => {
    const { oldId } = pendingTemplateChangeRef.current || {};
    pendingTemplateChangeRef.current = null;
    setTemplateChangeModalVisible(false);
    form.setFieldValue('templateId', oldId !== undefined ? oldId : undefined);
  }, [form]);


  // Validate fields on tab change
  const validateTabFields = async (tab: string) => {
    try {
      const tabFieldMapping: Record<string, string[]> = {
        basicInfo: ['title', 'department'],
        tasks: [], // Tasks are optional
        approvers: [], // Approvers are optional
        content: [], // Content tab doesn't have form fields to validate
        settings: [], // Settings are optional
        impact: [], // Impact is optional
        review: [] // Review tab doesn't have form fields to validate
      };

      const fields = tabFieldMapping[tab];

      if (tab === 'tasks') {
        // Tasks are optional; always consider this tab complete.
        setTabStatus(prev => ({ ...prev, [tab]: "complete" }));
        return true;
      }

      if (tab === 'content') {
        const html = (contentData && typeof contentData.content === 'string' && contentData.content.trim()) || '';
        if (!html) {
          setTabStatus(prev => ({ ...prev, [tab]: "incomplete" }));
          return false;
        }
        setTabStatus(prev => ({ ...prev, [tab]: "complete" }));
        return true;
      }

      if (tab === 'impact') {
        // If one or more impact templates are selected, ensure all blanks are filled
        if (impactData?.impactTemplates && impactData.impactTemplates.length > 0) {
          const allFilled = impactData.impactTemplates.every(tpl => {
            const totalBlanks = countBlanksInHtml(tpl.content as unknown as string);
            const filledValues = (tpl.filledValues as unknown[] | undefined) || [];
            const filledCount = filledValues.filter(v => v && String(v).trim()).length;
            return filledCount >= totalBlanks;
          });

          if (!allFilled) {
            setTabStatus(prev => ({ ...prev, [tab]: "incomplete" }));
            return false;
          }
        }
        setTabStatus(prev => ({ ...prev, [tab]: "complete" }));
        return true;
      }

      if (!fields || fields.length === 0) {
        setTabStatus(prev => ({ ...prev, [tab]: "complete" }));
        return true;
      }

      await form.validateFields(fields);
      setTabStatus(prev => ({ ...prev, [tab]: "complete" }));
      return true;
    } catch (error) {
      console.log("Validation error:", error);
      setTabStatus(prev => ({ ...prev, [tab]: "incomplete" }));
      return false;
    }
  };

  // Navigation between tabs
  const navigateToTab = (direction: string) => {
    const tabs = ["basicInfo", "tasks", "approvers", "content", "notes", "attachments", "references", "impact"];
    const currentIndex = tabs.indexOf(activeTab);

    if (direction === 'next' && currentIndex < tabs.length - 1) {
      const nextTab = tabs[currentIndex + 1];
      handleTabChange(nextTab);
    } else if (direction === 'prev' && currentIndex > 0) {
      const prevTab = tabs[currentIndex - 1];
      handleTabChange(prevTab);
    }
  };

  const handleTabChange = async (key: string) => {
    if (activeTab) {
      await validateTabFields(activeTab);
    }

    if (tabStatus[key] === "incomplete" &&
      (key === "approvers" || key === "content" || key === "settings" || key === "review")) {
      setTabStatus(prev => ({ ...prev, [key]: "complete" }));
    }

    setActiveTab(key);
  };

  // Get tab status badge color
  const getTabStatusColor = (tabKey: string) => {
    return tabStatus[tabKey] === "complete" ? "success" : "error";
  };

  // Handle task operations
  const addTask = () => {
    setTasks([...tasks, { title: '', description: '', dueDate: null }]);
  };

  const removeTask = (index: number) => {
    if (tasks.length > 1) {
      const newTasks = tasks.filter((_, i) => i !== index);
      setTasks(newTasks);
    }
  };

  const updateTask = (index: number, field: string, value: unknown) => {
    const newTasks = [...tasks];
    newTasks[index] = { ...newTasks[index], [field]: value };
    setTasks(newTasks);
  };

  const handleAddDocumentApprover = (userId: number | string) => {
    const u = users.find((x) => x.id === userId);
    if (!u) return;
    const newApprover = {
      userId,
      name: `${u.first_name} ${u.last_name}`,
      email: u.email,
      department: u.department || '',
      role: approverType === 'review' ? DOC_REVIEWER_ROLE : DOC_APPROVER_ROLE,
      status: 'pending',
      received_at: new Date().toISOString(),
      dueDate: sharedDueDate,
      ...(approverType === 'approval' && { comment: '' })
    };
    const targetArray = approverType === 'review' ? 'reviewers' : 'approvers';
    if (!documentWorkflowApprovers[targetArray].some((a) => a.userId === userId)) {
      setDocumentWorkflowApprovers((prev) => ({
        ...prev,
        [targetArray]: [...prev[targetArray], newApprover]
      }));
    }
  };

  const handleRemoveDocumentApprover = (userId: number | string) => {
    const targetArray = approverType === 'review' ? 'reviewers' : 'approvers';
    setDocumentWorkflowApprovers((prev) => ({
      ...prev,
      [targetArray]: prev[targetArray].filter((a) => a.userId !== userId)
    }));
  };

  const validateAllTabs = async () => {
    const order = ['basicInfo', 'approvers', 'content', 'impact'];
    for (const tab of order) {
      const ok = await validateTabFields(tab);
      if (!ok) {
        setActiveTab(tab);
        return { isValid: false, failedTab: tab };
      }
    }
    return { isValid: true };
  };

  const {
    persistDocument,
    handleSubmit,
  } = useDocumentPersistence({
    user,
    creatorId,
    document,
    form,
    contentData,
    templates,
    tasks,
    participants,
    tempAttachments,
    tempManualReferences,
    documentNotes,
    impactData,
    documentRequiredApprovers,
    documentWorkflowApprovers,
    sharedDueDate,
    documentNumber,
    projectNumber,
    costCenterNumber,
    relatedDocumentIds,
    setDocumentNumber,
    currentDocumentId,
    setCurrentDocumentId,
    currentDocumentIdRef,
    isCreatingRef,
    setActiveTab,
    validateAllTabs,
    onSuccess,
    // a manual save without a title opens the popup (nothing is invented)
    onTitleRequired: () => setTitlePrompt({ open: true, leaving: false }),
  });

  const { debouncedSave } = useAutoSave({
    currentDocumentId,
    form,
    contentData,
    onSave: handleSubmit,
    titleField: 'title',
    delay: 5000, // client: the document saves 5 seconds after the last change
    alwaysSave: true
  });

  // "Save" in the title popup: put the typed title in the form, save as draft, and leave if that was the intent.
  const saveDraftWithTitle = async (title: string) => {
    form.setFieldsValue({ title });
    const ok = await persistDocument('draft', false, contentDataRef.current);
    if (ok) {
      const wasLeaving = titlePrompt.leaving;
      setTitlePrompt({ open: false, leaving: false });
      toastAlert('Document saved as draft');
      if (wasLeaving) leaveScreen();
    }
    return ok;
  };

  saveBeforeLeaveRef.current = async () => {
    debouncedSave.cancel();
    // the editor hands its last change to the parent ~150ms after typing
    await new Promise((resolve) => setTimeout(resolve, 250));
    return persistDocument('draft', true, contentDataRef.current);
  };

  const docMenuItems = useMemo(
    () => [
      {
        key: 'draft',
        label: 'Save as Draft',
        icon: <FileTextOutlined />,
        onClick: () => handleSubmit('draft')
      },
      {
        key: 'review',
        label: 'Submit for Review',
        icon: <FileSearchOutlined />,
        onClick: () => {
          setApproverType('review');
          setDocumentApproversModalVisible(true);
        }
      },
      {
        key: 'approval',
        label: 'Submit for Approval',
        icon: <SaveOutlined />,
        onClick: () => {
          setApproverType('approval');
          setDocumentApproversModalVisible(true);
        }
      }
    ],
    [handleSubmit]
  );

  const renderTabBarExtra = () => (
    <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: '8px', paddingRight: '12px', flexWrap: 'nowrap' }}>
      <Button
        icon={<LeftOutlined />}
        onClick={() => navigateToTab('prev')}
        disabled={activeTab === 'basicInfo'}
        size="small"
      >
        Previous
      </Button>
      <Button
        type="default"
        onClick={() => navigateToTab('next')}
        disabled={activeTab === 'impact'}
        size="small"
      >
        Next <RightOutlined />
      </Button>
      <Dropdown
        menu={{ items: docMenuItems }}
        placement="bottomRight"
      >
        <Button size="small" type="primary">
          Create Document <DownOutlined />
        </Button>
      </Dropdown>
      <Tooltip title="Back" placement="left"
      getPopupContainer={(trigger) => trigger.parentElement || window.document.body}>
        <Button 
          type="default"
          htmlType="button"
          icon={<ArrowLeftOutlined />} 
          size="small"
          onClick={handleCancelClick}
          style={{ cursor: 'pointer', zIndex: 1 }}
        />
      </Tooltip>
    </div>
  );

  // Basic information tab content
  // Tabs extracted into modular components under ./tabs/



  // Review tab extracted to ./tabs/DocumentReviewTab.js

  return (
    <div className="create-template-tabs">
      <Row gutter={[16, 0]}>
        <Col span={24}>
          <Form
            form={form}
            layout="vertical"
          >
            <Tabs
              activeKey={activeTab}
              onChange={handleTabChange}
              type="card"
              destroyInactiveTabPane={false}
              tabBarExtraContent={renderTabBarExtra()}
              items={[
                {
                  key: "basicInfo",
                  label: (
                    <Badge dot status={getTabStatusColor("basicInfo")} offset={[5, 0]}>
                      <FileTextTwoTone /> Basic Info
                    </Badge>
                  ),
                  children: (
                    <DocumentBasicInfoTab
                      user={user}
                      templates={templates}
                      availableTemplates={availableTemplates}
                      departments={departments}
                      document={document}
                      currentDocumentId={currentDocumentId}
                      documentNumber={documentNumber}
                      projectNumber={projectNumber}
                      costCenterNumber={costCenterNumber}
                      updateDepartmentNumbers={updateDepartmentNumbers}
                      setContentData={setContentData}
                      debouncedSave={debouncedSave}
                      handleTemplateSelectChange={handleTemplateSelectChange}
                      handleImpactTemplateChange={handleImpactTemplateChange}
                      relatedDocumentCandidates={relatedDocumentCandidates}
                      relatedDocumentIds={relatedDocumentIds}
                      onRelatedDocumentsChange={setRelatedDocumentIds}
                    />
                  )
                },
                {
                  key: "tasks",
                  label: (
                    <Badge dot status={getTabStatusColor("tasks")} offset={[5, 0]}>
                      <EditOutlined /> Tasks
                    </Badge>
                  ),
                  children: (
                    <DocumentTasksTab
                      tasks={tasks}
                      addTask={addTask}
                      updateTask={updateTask}
                      removeTask={removeTask}
                    />
                  )
                },
                {
                  key: "approvers",
                  label: (
                    <Badge dot status={getTabStatusColor("approvers")} offset={[5, 0]}>
                      <TeamOutlinedTwo /> Approvers
                    </Badge>
                  ),
                  children: (
                    <TemplateApproversTab
                      parsedTemplate={parsedTemplateForApprovers}
                      selectedTemplate={selectedTemplate}
                      departments={departments}
                      users={users}
                      getCurrentUsersToShow={getCurrentUsersToShow}
                      isAuthor={true}
                      updateMetadata={updateMetadata}
                      workflowApprovers={documentWorkflowApprovers}
                      setWorkflowApprovers={setDocumentWorkflowApprovers}
                      reviewerRoleSlug={DOC_REVIEWER_ROLE}
                      approverRoleSlug={DOC_APPROVER_ROLE}
                    />
                  )
                },
                {
                  key: "content",
                  forceRender: true,
                  label: (
                    <Badge dot status={getTabStatusColor("content")} offset={[5, 0]}>
                      <EditOutlined /> Content
                    </Badge>
                  ),
                  children: (
                    <DocumentContentTab
                      form={form}
                      activeTab={activeTab}
                      templates={templates}
                      contentData={contentData}
                      setContentData={updateContentData}
                      contentVersion={contentVersion}
                      currentDocumentId={currentDocumentId}
                      document={document}
                      user={user}
                      documentWorkflowApprovers={documentWorkflowApprovers}
                      handleSubmit={handleSubmit}
                      debouncedSave={debouncedSave}
                    />
                  )
                },
                {
                  key: "notes",
                  label: (
                    <Badge dot status={getTabStatusColor("notes")} offset={[5, 0]}>
                      <MessageOutlined /> Notes
                    </Badge>
                  ),
                  children: (
                    <TemplateNotesTab 
                      parsedTemplate={{ id: currentDocumentId, notes: documentNotes || form.getFieldValue('notes') }} 
                      associationType="document" 
                      currentUser={user} 
                      onNotesChange={(newNotes: string) => {
                        setDocumentNotes(newNotes);
                        form.setFieldsValue({ notes: newNotes });
                      }}
                    />
                  )
                },
                {
                  key: "revisionHistory",
                  label: (
                    <span>
                      <HistoryOutlined /> Template History
                    </span>
                  ),
                  children: selectedTemplateIdWatch ? (
                    <TemplateRevisionHistoryTab 
                      templateId={selectedTemplateIdWatch}
                      currentVersion={templates?.find(t => t.id === selectedTemplateIdWatch)?.version}
                    />
                  ) : (
                    <div style={{ padding: '24px', textAlign: 'center' }}>
                      <Empty description="Please select a template to view its history" />
                    </div>
                  )
                },
                /* {
                  key: "settings",
                  label: (
                    <Badge dot status={getTabStatusColor("settings")} offset={[5, 0]}>
                      <SettingOutlined /> Settings
                    </Badge>
                  ),
                  children: renderSettingsTab()
                }, */
                {
                  key: "attachments",
                  label: (
                    <span>
                      <PaperClipOutlined /> Attachments
                    </span>
                  ),
                  children: (
                    <AttachmentsTab
                      associationType="document"
                      associationId={currentDocumentId}
                      templateId={selectedTemplateIdWatch}
                      canEdit={true}
                      initialAttachments={tempAttachments}
                      onAttachmentsChange={setTempAttachments}
                    />
                  )
                },
                {
                  key: "references",
                  label: (
                    <span>
                      <BookOutlined /> References
                    </span>
                  ),
                  children: (
                    <ReferencesTab
                      references={tempReferences}
                      manualReferences={tempManualReferences}
                      onReferencesChange={(refs: ReferenceEntry[]) => {
                        setTempReferences(refs);
                        setContentData(prev => {
                          const safePrev = prev && typeof prev === 'object' ? prev : {};
                          return { ...safePrev, references: refs };
                        });
                      }}
                      onManualReferencesChange={(refs: ReferenceEntry[]) => {
                        setTempManualReferences(refs);
                        setContentData(prev => {
                          const safePrev = prev && typeof prev === 'object' ? prev : {};
                          return { ...safePrev, manualReferences: refs };
                        });
                      }}
                      canEdit={true}
                    />
                  )
                },
                {
                  key: "impact",
                  label: (
                    <Badge dot status={getTabStatusColor("impact")} offset={[5, 0]}>
                      <TeamOutlined /> Impact
                    </Badge>
                  ),
                  children: (
                    <ImpactAssessment
                      impactData={impactData}
                      setImpactData={setImpactData}
                      departments={departments}
                      impactTemplates={impactData.impactTemplates || []}
                      onImpactTemplatesChange={(updatedTemplates) =>
                        setImpactData(prev => ({ ...prev, impactTemplates: updatedTemplates }))
                      }
                      documentId={currentDocumentId}
                      currentUser={user}
                    />
                  )
                },
                /* {
                  key: "review",
                  label: (
                    <Badge dot status={getTabStatusColor("review")} offset={[5, 0]}>
                      <FileSearchOutlined /> Review
                    </Badge>
                  ),
                  children: (
                    <DocumentReviewTab
                      availableTemplates={availableTemplates}
                      tasks={tasks}
                      documentRequiredApprovers={documentRequiredApprovers}
                      impactData={impactData}
                      docMenuItems={docMenuItems}
                      canSubmit={canSubmit}
                      tabStatus={tabStatus}
                    />
                  )
                } */
              ]}
            />
          </Form>
        </Col>
      </Row>

      <TemplateChangeWarningModal
        templateChangeModalVisible={templateChangeModalVisible}
        cancelTemplateChange={cancelTemplateChange}
        confirmTemplateChange={confirmTemplateChange}
      />

      <TemplateApproversModal
        visible={documentApproversModalVisible}
        onCancel={() => setDocumentApproversModalVisible(false)}
        approverType={approverType}
        setApproverType={setApproverType}
        sharedDueDate={sharedDueDate!}
        setSharedDueDate={setSharedDueDate}
        templateApprovers={documentWorkflowApprovers}
        users={users}
        handleAddTemplateApprover={handleAddDocumentApprover}
        handleRemoveTemplateApprover={handleRemoveDocumentApprover}
        entityLabel="Document"
        documentId={currentDocumentId || null}
        reviewerRoleSlug={DOC_REVIEWER_ROLE}
        approverRoleSlug={DOC_APPROVER_ROLE}
        onSubmit={async () => {
          try {
            // Popup 1 (client task 11): the mandatory fields come first. (Old: `!isValid` on the result object never blocked.)
            const validation = await validateAllTabs();
            if (!validation.isValid) {
              setDocumentApproversModalVisible(false);
              const where = validation.failedTab === 'content' ? 'the Content tab (the document is empty)' : 'the Basic Info tab (title and department)';
              warningAlert('Cannot Submit', `You cannot submit this document yet. Please complete the mandatory fields in ${where}.`);
              return;
            }
            // Popup 2 (client task 11): every mandatory department of the template needs a chosen person.
            if (approverType === 'approval') {
              const missing = getMissingMandatoryDepartments(documentRequiredApprovers, documentWorkflowApprovers.approvers);
              if (missing.length > 0) {
                setDocumentApproversModalVisible(false);
                setActiveTab('approvers');
                warningAlert('Mandatory Approvers Missing', `You cannot send this document for approval. Please select an approver from each mandatory department: ${missing.join(', ')}.`);
                return;
              }
            }
            if (!sharedDueDate) {
              message.error('Please select a due date');
              return;
            }
            if (approverType === 'approval') {
              guardDirectApproval(true, () => {
                handleSubmit('pending_approval');
                setDocumentApproversModalVisible(false);
              });
              return;
            }
            handleSubmit('pending_review');
            setDocumentApproversModalVisible(false);
          } catch (e) {
            console.error(e);
          }
        }}
      />

      <TitleRequiredModal
        open={titlePrompt.open}
        itemType="document"
        leaving={titlePrompt.leaving}
        onSave={saveDraftWithTitle}
        onLeaveWithoutSaving={() => {
          setTitlePrompt({ open: false, leaving: false });
          leaveScreen();
        }}
        onStay={() => setTitlePrompt({ open: false, leaving: false })}
      />
      {directApprovalWarning}
    </div>
  );
};

export default CreateDocument;


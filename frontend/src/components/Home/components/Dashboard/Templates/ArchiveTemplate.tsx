import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import { successAlert, errorAlert, toastAlert, confirmAlert } from '../../../../../utils/alerts';
import { getAllDocs } from '../../../../../api/documents';
import { Card, Form, Input, Button, Select, Row, Col, Tag, Tabs, Tooltip, Dropdown, Alert } from 'antd';
import { FileTextOutlined, SaveOutlined, FileSearchOutlined, LeftOutlined, RightOutlined, DownOutlined, ArrowLeftOutlined, InfoCircleOutlined } from '@ant-design/icons';
import { debounce } from 'lodash';
import { stripCommentHighlights } from '../../../../../utils/templateUtils';
import AttachmentsTab from '../../../../documentReview/tabs/AttachmentsTab';
import ReferencesTab from '../../../../documentReview/tabs/ReferencesTab';
import TemplateNotesTab from '../../../../documentReview/tabs/TemplateNotesTab';
import EditorWrapper from './CreateTemplate/components/EditorWrapper';
import UnifiedApproversModal from '../../../../new/tailwind/UnifiedApproversModal';
import type { TemplateApproverRow, TemplateContentData, TemplateEditorScreenProps, TemplateLockedElements, TemplateWorkflowApprovers, StoredReference } from './templateTypes';
import type { ReferenceEntry } from '../../../../../utils/referenceUtils';
import type { AccountUser } from '../../../homeTypes';
import { asApiError } from '../../../../../utils/apiError';
import { defaultDueIso } from '../../../../../utils/defaultDueDate';

const { TextArea } = Input;
const { Option } = Select;

const ArchiveTemplate = ({ 
  fetchUserData, 
  template, 
  user, 
  users = [], 
  categories = [], 
  departments = [], 
  templates = [], 
  onCancel, 
  onSuccess,
  obsoleteDocIds = []
}: TemplateEditorScreenProps & { obsoleteDocIds?: Array<string | number> }) => {
  const [form] = Form.useForm();
  const navigate = useNavigate();

  const handleCancelClick = (e?: React.SyntheticEvent) => {
    if (e) {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopPropagation === 'function') e.stopPropagation();
    }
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

  const [filterCategory, setCategory] = useState<number | string | undefined>();
  const [contentData, setContentData] = useState<TemplateContentData | null>(null);
  const [activeTab, setActiveTab] = useState("basicInfo");
  const [, setLockedElements] = useState<TemplateLockedElements>({
    content: false,
    toc: false,
    fontSize: false,
    fontStyle: false,
    headerFooter: false
  });
  const [, setApprovers] = useState<TemplateApproverRow[]>([]);
  const [tempReferences, setTempReferences] = useState<StoredReference[]>([]);
  const [tempManualReferences, setTempManualReferences] = useState<StoredReference[]>([]);

  // UnifiedApproversModal state for Archive Review/Approval
  const [approversModalVisible, setApproversModalVisible] = useState(false);
  const [approverType, setApproverType] = useState('approval'); // 'review' or 'approval'
  const [sharedDueDate, setSharedDueDate] = useState<string | null>(defaultDueIso);
  const [templateApprovers, setTemplateApprovers] = useState<TemplateWorkflowApprovers>({
    reviewers: [],
    approvers: []
  });

  // Track tab completion status

  // Sync references from contentData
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

  // Archive guards, checked once per opened template:
  // 1. warn when a live revision of this template exists (never archive silently);
  // 2. warning-only notice when the template is in use, shown to any archiver.
  const archiveGuardRef = useRef<string | null>(null);
  useEffect(() => {
    const id = String(template?.id || '');
    if (!id || !template || archiveGuardRef.current === id) return;
    archiveGuardRef.current = id;
    (async () => {
      try {
        const liveChildren = (templates || []).filter((t) =>
          String((t as { revision_parent_id?: unknown }).revision_parent_id) === id &&
          !['archived', 'old'].includes(String((t as { status?: unknown }).status || '').toLowerCase()));
        if (liveChildren.length > 0) {
          await confirmAlert(
            'Cannot Archive - In-Progress Revision Exists',
            `This template has ${liveChildren.length} newer revision draft${liveChildren.length === 1 ? '' : 's'} still open. Resolve the draft${liveChildren.length === 1 ? '' : 's'} first (publish / discard / complete ${liveChildren.length === 1 ? 'it' : 'them'}) before archiving "${template?.name || 'this template'}".`,
            'I Understand'
          );
          handleCancelClick();
          return;
        }
        const docs = await getAllDocs();
        const usingDocs = (Array.isArray(docs) ? docs : []).filter((d: { template_id?: unknown; status?: unknown }) =>
          String(d.template_id) === id && !['archived', 'old'].includes(String(d.status || '').toLowerCase()));
        if (usingDocs.length > 0) {
          await confirmAlert(
            'Template In Use',
            `This template is in use by ${usingDocs.length} document${usingDocs.length === 1 ? '' : 's'}. Archiving will not delete those documents, and you can still proceed.`,
            'Archive Anyway'
          );
        }
      } catch {
        // Warnings are best-effort; the archive flow works without them.
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: run once per opened template
  }, [template?.id]);

  // Load template data on mount
  useEffect(() => {
    if (!template) return;

    let loadedContentData: TemplateContentData = { content: '', comments: [], suggestions: [], references: [], manualReferences: [] };
    try {
      if (template.comments) {
        try {
          const parsedComments = typeof template.comments === 'string' ? JSON.parse(template.comments) : template.comments;
          if (parsedComments && typeof parsedComments.content === 'string') {
            const cleanedContent = stripCommentHighlights(parsedComments.content);
            loadedContentData = { 
              content: cleanedContent,
              comments: parsedComments.comments || [],
              suggestions: parsedComments.suggestions || [],
              references: (parsedComments.references && Array.isArray(parsedComments.references))
                ? parsedComments.references.filter((r: ReferenceEntry) => !r.isManual && r.refAnchor)
                : [],
              manualReferences: parsedComments.manualReferences || (parsedComments.references && Array.isArray(parsedComments.references)
                ? parsedComments.references.filter((r: ReferenceEntry) => r.isManual || !r.refAnchor)
                : []),
              headerHTML: parsedComments.headerHTML || '',
              footerHTML: parsedComments.footerHTML || '',
              logo: parsedComments.logo || null,
              logoText: parsedComments.logoText || '',
              logoTextRight: parsedComments.logoTextRight || '',
              orientation: parsedComments.orientation || template.orientation || 'portrait',
              paperSize: parsedComments.paperSize || template.paperSize || 'A4',
              pagesState: parsedComments.pagesState || template.pagesState || null
            };
          } else {
            const cleanedContent = stripCommentHighlights(template.content || '');
            loadedContentData = { 
              content: cleanedContent,
              comments: [], 
              suggestions: [],
              references: [],
              manualReferences: [],
              orientation: template.orientation || 'portrait',
              paperSize: template.paperSize || 'A4',
              pagesState: template.pagesState || null
            };
          }
        } catch (_) {
          loadedContentData = {
            content: stripCommentHighlights(template.content || ''),
            comments: [],
            suggestions: [],
            references: [],
            manualReferences: [],
            orientation: template.orientation || 'portrait',
            paperSize: template.paperSize || 'A4',
            pagesState: template.pagesState || null
          };
        }
      } else if (template.content) {
        try {
          const parsedContent = typeof template.content === 'string' ? JSON.parse(template.content) : template.content;
          if (typeof parsedContent === 'object' && parsedContent !== null) {
            loadedContentData = {
              ...parsedContent,
              content: stripCommentHighlights(parsedContent.content || ''),
              comments: parsedContent.comments || [],
              suggestions: parsedContent.suggestions || [],
              references: parsedContent.references || [],
              manualReferences: parsedContent.manualReferences || []
            };
          } else {
            loadedContentData = { 
              content: stripCommentHighlights(String(template.content)),
              comments: [], 
              suggestions: [], 
              references: [], 
              manualReferences: [] 
            };
          }
        } catch (_) {
          loadedContentData = { 
            content: stripCommentHighlights(String(template.content)),
            comments: [], 
            suggestions: [], 
            references: [], 
            manualReferences: [] 
          };
        }
      }
    } catch (error) {
      console.error('Error parsing archive template content:', error);
      loadedContentData = { content: template.content || '', comments: [], suggestions: [], references: [], manualReferences: [] };
    }

    setContentData(loadedContentData);

    let templateStructure: { locked_elements?: TemplateLockedElements } = {};
    try {
      templateStructure = typeof template.template_structure === 'string' 
        ? JSON.parse(template.template_structure) 
        : template.template_structure || {};
    } catch (_) {}

    if (templateStructure.locked_elements) {
      setLockedElements(templateStructure.locked_elements);
    }

    let requiredApprovers = [];
    try {
      requiredApprovers = typeof template.required_approvers === 'string'
        ? JSON.parse(template.required_approvers)
        : template.required_approvers || [];
    } catch (_) {}
    setApprovers(requiredApprovers);

    // Prefill existing template approvers if present
    if (template.template_approvers) {
      try {
        const parsedTplApprovers = typeof template.template_approvers === 'string'
          ? JSON.parse(template.template_approvers)
          : template.template_approvers;
        if (parsedTplApprovers && typeof parsedTplApprovers === 'object') {
          const normalizeUser = (u: AccountUser) => {
            const uid = Number(u.userId || u.id);
            return {
              ...u,
              id: uid,
              userId: uid
            };
          };
          const rawReviewers = Array.isArray(parsedTplApprovers.reviewers) ? parsedTplApprovers.reviewers : [];
          const rawApprovers = Array.isArray(parsedTplApprovers.approvers)
            ? parsedTplApprovers.approvers
            : (Array.isArray(parsedTplApprovers) ? parsedTplApprovers : []);

          setTemplateApprovers({
            reviewers: rawReviewers.map(normalizeUser),
            approvers: rawApprovers.map(normalizeUser)
          });
        }
      } catch (_) {}
    }

    form.setFieldsValue({
      name: template.name,
      description: template.description,
      category: template.category_id,
      notes: template.notes
    });

    if (template.category_id) {
      setCategory(template.category_id);
    }
  }, [template, form]);

  const contentDataRef = useRef(contentData);
  useEffect(() => {
    contentDataRef.current = contentData;
  }, [contentData]);

  // Debounced auto-save — must stay in the archive flow, never write a plain draft
  const debouncedSave = useRef(
    debounce(() => {
      handleSubmit('archive_draft', true, contentDataRef.current);
    }, 2000)
  ).current;

  useEffect(() => {
    return () => {
      debouncedSave.cancel();
    };
  }, [debouncedSave]);

  const handleAddTemplateApprover = (userId: number | string) => {
    const foundUser = users.find(u => String(u.id || u.userId) === String(userId));
    if (!foundUser) return;

    const uid = Number(foundUser.id || foundUser.userId);
    const newApprover = {
      id: uid,
      userId: uid,
      name: `${foundUser.first_name || ''} ${foundUser.last_name || ''}`.trim() || foundUser.username || foundUser.email,
      email: foundUser.email,
      department: foundUser.department || '',
      role: approverType === 'review' ? 'template_reviewer' : 'template_approver',
      status: 'pending',
      dueDate: sharedDueDate,
      ...(approverType === 'approval' && { comment: '' })
    };

    const targetArray = approverType === 'review' ? 'reviewers' : 'approvers';
    if (!(templateApprovers[targetArray] || []).some(a => String(a.userId || a.id) === String(userId))) {
      setTemplateApprovers(prev => ({
        ...prev,
        [targetArray]: [...(prev[targetArray] || []), newApprover]
      }));
    }
  };

  const handleRemoveTemplateApprover = (userId: number | string) => {
    const targetArray = approverType === 'review' ? 'reviewers' : 'approvers';
    setTemplateApprovers(prev => ({
      ...prev,
      [targetArray]: (prev[targetArray] || []).filter(a => String(a.userId || a.id) !== String(userId))
    }));
  };

  // Submit handler
  const handleSubmit = async (targetStatus = 'draft', isAutoSave = false, overrideContentData: TemplateContentData | null = null) => {
    const formValues = form.getFieldsValue(true);
    const activeContentData = overrideContentData || contentData;

    const updatedTemplateApprovers = { ...templateApprovers };
    if (targetStatus === 'pending_archive_review' || targetStatus === 'pending_archive_approval') {
      const targetArray = targetStatus === 'pending_archive_review' ? 'reviewers' : 'approvers';
      updatedTemplateApprovers[targetArray] = (updatedTemplateApprovers[targetArray] || []).map(approver => ({
        ...approver,
        status: 'pending',
        role: targetStatus === 'pending_archive_review' ? 'template_reviewer' : 'template_approver',
        dueDate: sharedDueDate || approver.dueDate
      }));
    }

    const payload = {
      name: formValues.name,
      description: formValues.description,
      category_id: formValues.category,
      created_by: user?.id,
      organization_id: user?.orgId || user?.organization_id,
      template_approvers: (targetStatus === 'pending_archive_review' || targetStatus === 'pending_archive_approval')
        ? updatedTemplateApprovers
        : templateApprovers,
      content: (activeContentData && activeContentData.content) || '',
      comments: (() => {
        const isCustomHeader = activeContentData?.hasUserCustomizedHeader === true;
        const canonicalTitle = (formValues.name || '').trim();
        const finalHeaderHTML = isCustomHeader
          ? (activeContentData?.headerHTML || '')
          : (canonicalTitle || activeContentData?.headerHTML || '');

        return {
          content: (activeContentData && activeContentData.content) || '',
          comments: (activeContentData && activeContentData.comments) || [],
          suggestions: (activeContentData && activeContentData.suggestions) || [],
          references: (activeContentData && activeContentData.references) || [],
          manualReferences: (activeContentData && activeContentData.manualReferences) || [],
          headerHTML: finalHeaderHTML,
          footerHTML: (activeContentData && activeContentData.footerHTML) || '',
          logo: (activeContentData && activeContentData.logo) || null,
          logoText: (activeContentData && activeContentData.logoText) || '',
          orientation: (activeContentData && activeContentData.orientation) || 'portrait',
          paperSize: (activeContentData && activeContentData.paperSize) || 'A4',
          pagesState: activeContentData?.pagesState || null,
          hasUserCustomizedHeader: isCustomHeader
        };
      })(),
      notes: formValues.notes || '',
      status: targetStatus,
      // In Archive workflow, version is preserved
      version: template?.version || 1
    };

    try {
      const response = await axios.put(`/api/update_template/${template.id}`, payload);
      if (response.data.success) {
        if (!isAutoSave) {
          if (targetStatus === 'pending_archive_review') {
            successAlert('Submitted for Archive Review', 'Template submitted for archive review successfully.');
            if (onSuccess) onSuccess();
            else handleCancelClick();
          } else if (targetStatus === 'pending_archive_approval') {
            successAlert('Submitted for Archive Approval', 'Template submitted for archive approval successfully.');
            if (onSuccess) onSuccess();
            else handleCancelClick();
          } else if (targetStatus === 'archive_draft') {
            toastAlert('Template Saved as Archive Draft');
          } else {
            toastAlert('Template Saved as Draft');
          }
        }
      }
    } catch (error) {
      console.error('Error saving archive template:', error);
      if (!isAutoSave) {
        const apiErr = asApiError(error).response?.data;
        errorAlert('Save Failed', apiErr?.message || apiErr?.error || 'Could not save template changes.');
      }
    }
  };

  const handleModalSubmit = async () => {
    setApproversModalVisible(false);
    const targetStatus = approverType === 'review' ? 'pending_archive_review' : 'pending_archive_approval';
    await handleSubmit(targetStatus);
  };

  const navigateToTab = (direction: string) => {
    const tabs = ["basicInfo", "content", "notes", "attachments", "references"];
    const currentIndex = tabs.indexOf(activeTab);
    if (direction === 'next' && currentIndex < tabs.length - 1) {
      setActiveTab(tabs[currentIndex + 1]);
    } else if (direction === 'prev' && currentIndex > 0) {
      setActiveTab(tabs[currentIndex - 1]);
    }
  };

  const dropdownItems = [
    {
      key: 'archive_draft',
      label: 'Save as Archive Draft',
      icon: <FileTextOutlined />,
      onClick: () => handleSubmit('archive_draft')
    },
    {
      key: 'archive_review',
      label: 'Submit for Archive Review',
      icon: <FileSearchOutlined />,
      onClick: () => {
        setApproverType('review');
        setApproversModalVisible(true);
      }
    },
    {
      key: 'archive_approval',
      label: 'Submit for Archive Approval',
      icon: <SaveOutlined />,
      onClick: () => {
        setApproverType('approval');
        setApproversModalVisible(true);
      }
    }
  ];

  const renderTabNavButtons = () => (
    <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: '8px', paddingRight: '12px', flexWrap: 'nowrap' }}>
      <Button 
        size="small"
        icon={<LeftOutlined />} 
        onClick={() => navigateToTab('prev')}
        disabled={activeTab === "basicInfo"}
      >
        Previous
      </Button>
      <Button 
        size="small"
        onClick={() => navigateToTab('next')}
        disabled={activeTab === "references"}
      >
        Next <RightOutlined />
      </Button>
      <Dropdown menu={{ items: dropdownItems }} placement="bottomRight">
        <Button size="small" type="primary" className="bg-amber-600 hover:bg-amber-700 border-amber-600">
          Archive Options <DownOutlined />
        </Button>
      </Dropdown>
      <Tooltip title="Back" placement="left">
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

  return (
    <div className="create-template-tabs p-4">
      {/* Archive Header Banner */}
      <Alert
        message={
          <div className="flex items-center justify-between">
            <span className="font-semibold text-amber-900">
              Archive Preparation Mode — Preparing &quot;{template?.name}&quot; (v{template?.version || '1.0'}) for Archive
            </span>
            <Tag color="orange">Archive Workflow</Tag>
          </div>
        }
        description="This template is in the archive process and is read-only. Review its content and metadata, then submit for Archive Review / Approval — no edits can be made here."
        type="warning"
        showIcon
        className="mb-4 border-amber-300 bg-amber-50"
      />

      <Row gutter={[16, 0]}>
        <Col span={24}>
          <Form form={form} layout="vertical">
            <Tabs
              activeKey={activeTab}
              onChange={setActiveTab}
              type="card"
              destroyInactiveTabPane={false}
              tabBarExtraContent={renderTabNavButtons()}
              items={[
                {
                  key: "basicInfo",
                  label: (
                    <span>
                      <FileTextOutlined /> Basic Information
                    </span>
                  ),
                  children: (
                    <Card bordered={false} title="Basic Template Information">
                      <Form.Item
                        name="name"
                        label="Template Name"
                        rules={[{ required: true, message: 'Please enter a template name' }]}
                      >
                        <Input placeholder="Enter template name" size="large" disabled />
                      </Form.Item>
                      <Form.Item
                        name="description"
                        label="Description"
                        rules={[{ required: true, message: 'Please provide a description' }]}
                      >
                        <TextArea rows={4} placeholder="Describe what this template is used for" disabled />
                      </Form.Item>
                      <Form.Item name="category" label="Template Category">
                        <Select 
                          placeholder="Select a category"                
                          value={filterCategory}
                          onChange={setCategory}
                          allowClear
                          disabled
                        >
                          {categories.map(c => (
                            <Option key={c.category_id} value={c.category_id}>
                              {c.category_name}
                            </Option>
                          ))}
                        </Select>
                      </Form.Item>
                    </Card>
                  )
                },
                {
                  key: "content",
                  label: (
                    <span>
                      <FileTextOutlined /> Content
                    </span>
                  ),
                  children: (
                    <Form.Item noStyle shouldUpdate>
                      {({ getFieldValue }) => (
                        <EditorWrapper
                          isActive={activeTab === "content"}
                          user={user}
                          currentTemplateId={template?.id}
                          contentData={contentData!}
                          setContentData={setContentData}
                          documentTitle={getFieldValue('name')}
                          readOnly
                          onAutoSaveRequested={(data, instant) => {
                            if (instant) {
                              handleSubmit('archive_draft', true, data);
                            } else {
                              debouncedSave();
                            }
                          }}
                        />
                      )}
                    </Form.Item>
                  )
                },
                {
                  key: "notes",
                  label: (
                    <span>
                      <InfoCircleOutlined /> Notes / Remarks
                    </span>
                  ),
                  children: (
                    <TemplateNotesTab 
                      parsedTemplate={template} 
                      associationType="template" 
                      currentUser={user} 
                      onNotesChange={(newNotes: string) => form.setFieldsValue({ notes: newNotes })}
                      readOnly
                    />
                  )
                },
                {
                  key: "attachments",
                  label: (
                    <span>
                      Attachments
                    </span>
                  ),
                  children: (
                    <Card bordered={false} title="Template Attachments">
                      <AttachmentsTab
                        associationType="template"
                        associationId={template?.id}
                        canEdit={false}
                        status={template?.status || undefined}
                      />
                    </Card>
                  )
                },
                {
                  key: "references",
                  label: (
                    <span>
                      References
                    </span>
                  ),
                  children: (
                    <Card bordered={false} title="Document References">
                      <ReferencesTab
                        references={tempReferences}
                        manualReferences={tempManualReferences}
                        obsoleteDocIds={obsoleteDocIds}
                      />
                    </Card>
                  )
                }
              ]}
            />
          </Form>
        </Col>
      </Row>

      {/* UnifiedApproversModal for Archive Review / Approval */}
      <UnifiedApproversModal
        visible={approversModalVisible}
        onCancel={() => setApproversModalVisible(false)}
        approverType={approverType}
        setApproverType={setApproverType}
        sharedDueDate={sharedDueDate!}
        setSharedDueDate={setSharedDueDate as (value: string) => void}
        templateApprovers={templateApprovers}
        users={users}
        handleAddTemplateApprover={handleAddTemplateApprover}
        handleRemoveTemplateApprover={handleRemoveTemplateApprover}
        onSubmit={handleModalSubmit}
        entityLabel="Template"
        mode="archive"
        title={`Submit Template for Archive ${approverType === 'review' ? 'Review' : 'Approval'}`}
        submitButtonLabel={`Submit for Archive ${approverType === 'review' ? 'Review' : 'Approval'}`}
      />
    </div>
  );
};

export default ArchiveTemplate;

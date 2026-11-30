import React from 'react';
import { Card, Descriptions, Tag, Button, Form, Input, Select, Space, Spin } from 'antd';
import { EditOutlined, SaveOutlined, CloseOutlined, FileTextOutlined } from '@ant-design/icons';
import { getDisplayCategory, getReceivedAt } from '../../../pages/new/Hub/utils/dashboardUtils';
import { useAuth } from '../../../utils/authService';
import { getRelatedDocuments, setRelatedDocuments, getDocumentsForRelated } from '../../../api/documents';
import type { RelatedDocumentSummary } from '../../../api/documents';
import { getStageBadgeText } from '../../../utils/relatedDocumentsPublish';
import { canEditEntity } from '../../../utils/permissions';
import type { AuthUser } from '../../../types';
import type { HubOrgMember } from '../../../pages/new/Hub/hubTypes';
import type { PreviewItem } from '../../new/tailwind/UnifiedPreviewModal/previewTypes';
import type { PreviewCategory, PreviewMetadataValues } from '../previewItemTypes';

interface TemplateOverviewTabProps {
  /** The template or document being previewed. */
  parsedTemplate?: PreviewItem;
  getCategoryDetails?: (categoryId: string | number) => PreviewCategory | undefined;
  categories?: PreviewCategory[];
  /** Saves the edited name / description / category. */
  updateMetadata: (values: PreviewMetadataValues) => Promise<unknown> | unknown;
  isAuthor?: boolean;
  currentUser?: AuthUser | null;
  /** Organization members, used to turn the creator's id into a name. */
  users?: HubOrgMember[];
  /** 'Template' or 'Document' (used in labels). */
  entityLabel?: string;
}

/** A coloured tag for a document workflow stage (used in the Related Documents row). */
export const getStageBadge = (status?: string | null) => {
  const s = String(status || '').toLowerCase().trim();
  const tag = (color: string, text: string, extra: React.CSSProperties = {}) => (
    <Tag color={color} style={{ fontWeight: 600, padding: '2px 8px', borderRadius: 4, margin: 0, ...extra }}>
      {text}
    </Tag>
  );
  switch (s) {
    case 'pending_review':
    case 'in_review':
    case 'review':
      return tag('purple', 'In Review Stage');
    case 'reviewed':
      return tag('cyan', 'Reviewed Stage');
    case 'pending_approval':
    case 'in_approval':
    case 'approval':
      return tag('orange', 'In Approval Stage');
    case 'approved':
      return tag('green', 'Approved Stage');
    case 'draft':
      return tag('default', 'Draft Stage', { background: '#f1f5f9', color: '#475569', borderColor: '#cbd5e1' });
    case 'pending_revision':
      return tag('geekblue', 'Pending Revision Stage');
    case 'published':
      return tag('success', 'Published');
    case 'archived':
      return tag('default', 'Archived');
    case 'rejected':
      return tag('error', 'Rejected');
    default:
      return tag('default', status ? `${status} Stage` : 'Unknown Stage');
  }
};

/** "Overview" tab: read-only details of the item, with an inline "Edit Info" form for the author. */
const TemplateOverviewTab = ({ 
  parsedTemplate = {}, 
  getCategoryDetails, 
  categories = [], 
  updateMetadata, 
  isAuthor, 
  currentUser,
  users = [],
  entityLabel = 'Template' 
}: TemplateOverviewTabProps) => {
  const [isEditing, setIsEditing] = React.useState(false);
  const [form] = Form.useForm();

  let authUser: AuthUser | null | undefined = null;
  try {
    const auth = useAuth();
    authUser = auth?.user as AuthUser | null | undefined;
  } catch (_) {}

  const activeUser = currentUser || authUser;

  // Related Documents (documents only): the linked documents with their current stage, and the pick list for editing.
  const docId = parsedTemplate?.document_id || parsedTemplate?.id;
  const [relatedDocs, setRelatedDocs] = React.useState<RelatedDocumentSummary[]>([]);
  const [loadingRelated, setLoadingRelated] = React.useState(false);
  const [eligibleDocuments, setEligibleDocuments] = React.useState<Array<{ value: string; label: string }>>([]);
  const [loadingEligible, setLoadingEligible] = React.useState(false);

  const fetchRelated = React.useCallback(async () => {
    if (!docId || entityLabel !== 'Document') return;
    try {
      setLoadingRelated(true);
      const res = await getRelatedDocuments(docId);
      if (res && res.success && Array.isArray(res.relatedDocuments)) setRelatedDocs(res.relatedDocuments);
    } catch (err) {
      console.warn('[TemplateOverviewTab] Failed to fetch related documents:', err);
    } finally {
      setLoadingRelated(false);
    }
  }, [docId, entityLabel]);

  React.useEffect(() => {
    fetchRelated();
  }, [fetchRelated]);

  // the documents that can be picked, loaded when the edit form opens
  React.useEffect(() => {
    if (!isEditing || entityLabel !== 'Document') return;
    let isMounted = true;
    setLoadingEligible(true);
    getDocumentsForRelated(docId)
      .then((docs) => {
        if (!isMounted) return;
        setEligibleDocuments(
          (Array.isArray(docs) ? docs : []).map((doc) => ({
            value: String(doc.document_id),
            label: `${doc.title || 'Untitled'}${doc.document_number ? ` [${doc.document_number}]` : ''} (${getStageBadgeText(doc.status)})`
          }))
        );
      })
      .catch((err) => console.warn('[TemplateOverviewTab] Failed to fetch eligible docs for related dropdown:', err))
      .finally(() => {
        if (isMounted) setLoadingEligible(false);
      });
    return () => {
      isMounted = false;
    };
  }, [isEditing, entityLabel, docId]);

  const handleSave = async () => {
    try {
      const values = await form.validateFields();
      await updateMetadata(values);

      // the related documents are saved with their own call (it checks the rules: no published documents, no circles)
      if (docId && entityLabel === 'Document' && values.related_document_ids !== undefined) {
        try {
          await setRelatedDocuments(docId, values.related_document_ids);
        } catch (e) {
          console.warn('[TemplateOverviewTab] setRelatedDocuments notice:', e);
        }
      }

      setIsEditing(false);
      fetchRelated();
    } catch (error) {
      console.error('Validation failed:', error);
    }
  };

  if (isEditing) {
    const initialRelatedIds = relatedDocs.map((d) => String(d.document_id || d.related_document_id));

    return (
      <Card bordered={false}>
        <Form
          form={form}
          layout="vertical"
          initialValues={{
            name: parsedTemplate.name || parsedTemplate.title,
            description: parsedTemplate.description,
            category_id: parsedTemplate.category_id || parsedTemplate.categoryId,
            related_document_ids: initialRelatedIds
          }}
        >
          <Form.Item name="name" label={`${entityLabel} Name`} rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="description" label="Description">
            <Input.TextArea rows={4} />
          </Form.Item>
          <Form.Item name="category_id" label="Category">
            <Select>
              {categories.map(cat => (
                <Select.Option key={cat.category_id} value={cat.category_id}>
                  {cat.category_name}
                </Select.Option>
              ))}
            </Select>
          </Form.Item>

          {entityLabel === 'Document' && (
            <Form.Item
              name="related_document_ids"
              label="Related Documents"
              extra="Only in-flight documents (draft, in review, in approval) can be linked as related."
            >
              <Select
                mode="multiple"
                placeholder="Select related documents..."
                showSearch
                loading={loadingEligible}
                filterOption={(input, option) => String(option?.label ?? '').toLowerCase().includes(input.toLowerCase())}
                options={eligibleDocuments}
              />
            </Form.Item>
          )}

          <Space>
            <Button type="primary" icon={<SaveOutlined />} onClick={handleSave}>
              Save Changes
            </Button>
            <Button icon={<CloseOutlined />} onClick={() => setIsEditing(false)}>
              Cancel
            </Button>
          </Space>
        </Form>
      </Card>
    );
  }

  // Resolve Category Name
  const categoryName = (typeof getDisplayCategory === 'function' ? getDisplayCategory(parsedTemplate) : null)
    || parsedTemplate.category_name 
    || parsedTemplate.category 
    || (getCategoryDetails && getCategoryDetails(parsedTemplate.category_id || parsedTemplate.categoryId)?.category_name)
    || 'General';

  // Resolve Author Name (never show raw ID number like "23")
  const authorName = (() => {
    if (parsedTemplate.author_name) return parsedTemplate.author_name;
    if (parsedTemplate.created_by_name) return parsedTemplate.created_by_name;
    if (parsedTemplate.owner_name) return parsedTemplate.owner_name;
    if (parsedTemplate.creator_name) return parsedTemplate.creator_name;
    
    const createdById = parsedTemplate.created_by ?? parsedTemplate.authorId;
    if (createdById !== undefined && users && Array.isArray(users)) {
      const matched = users.find(u => Number(u.id ?? u.userId) === Number(createdById));
      if (matched) return matched.name || matched.username || matched.email;
    }

    if (createdById !== undefined && activeUser && Number(activeUser.id ?? activeUser.userId) === Number(createdById)) {
      return activeUser.name || activeUser.username || activeUser.email;
    }

    if (parsedTemplate.author && isNaN(Number(parsedTemplate.author))) {
      return parsedTemplate.author;
    }

    return 'Unknown Author';
  })();

  // Resolve Dates (date only, removing timing)
  const formatDateOnly = (dateStr?: string) => {
    if (!dateStr) return '—';
    try {
      const d = new Date(dateStr);
      if (isNaN(d.getTime())) return dateStr;
      return d.toLocaleDateString();
    } catch {
      return dateStr;
    }
  };

  const createdDate = parsedTemplate.created_at
    ? formatDateOnly(parsedTemplate.created_at)
    : (parsedTemplate.updated_at ? formatDateOnly(parsedTemplate.updated_at) : '—');

  const receivedRaw = getReceivedAt(parsedTemplate, activeUser);
  const receivedDisplay = receivedRaw ? formatDateOnly(receivedRaw) : '—';

  // Status mapping
  const getStatusTag = (status?: string | null) => {
    const s = String(status || '').toLowerCase();
    if (s === 'approved') return <Tag color="green">Approved</Tag>;
    if (s === 'reviewed') return <Tag color="cyan">Reviewed</Tag>;
    if (s === 'rejected') return <Tag color="red">Rejected</Tag>;
    if (s === 'pending_approval') return <Tag color="orange">Pending Approval</Tag>;
    if (s === 'pending_review' || s === 'pending') return <Tag color="purple">Pending Review</Tag>;
    if (s === 'pending_archive_review') return <Tag color="orange">Pending Archive Review</Tag>;
    if (s === 'pending_archive_approval') return <Tag color="orange">Pending Archive Approval</Tag>;
    if (s === 'archive_draft') return <Tag color="gold">Archive Draft</Tag>;
    if (s === 'archive_reviewed') return <Tag color="blue">Archive Reviewed</Tag>;
    if (s === 'published' || s === 'active') return <Tag color="green">Published</Tag>;
    if (s === 'archived') return <Tag color="default">Archived</Tag>;
    return <Tag color="default">Draft</Tag>;
  };

  return (
    <Card style={{ overflow: 'auto' }} bordered={false}>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 16 }}>
        {isAuthor && canEditEntity(activeUser, entityLabel === 'Template') && (
          <Button 
            icon={<EditOutlined />} 
            onClick={() => setIsEditing(true)}
            type="primary"
            ghost
          >
            Edit Info
          </Button>
        )}
      </div>
      <Descriptions bordered column={1} size="small">
        <Descriptions.Item label={`${entityLabel} Name`}>
          {parsedTemplate.name || parsedTemplate.title || 'Untitled'}
        </Descriptions.Item>
        {parsedTemplate.document_number && (
          <Descriptions.Item label={entityLabel === 'Template' ? 'Template ID' : 'Document Number'}>
            <span style={{ fontFamily: 'monospace', fontWeight: 600, color: '#1d4ed8' }}>
              {parsedTemplate.document_number}
            </span>
          </Descriptions.Item>
        )}
        {parsedTemplate.project_number && (
          <Descriptions.Item label="Project Number">
            <span style={{ fontFamily: 'monospace', fontWeight: 600, color: '#0f766e' }}>{parsedTemplate.project_number}</span>
          </Descriptions.Item>
        )}
        {parsedTemplate.cost_center_number && (
          <Descriptions.Item label="Cost Center">
            <span style={{ fontFamily: 'monospace', fontWeight: 600, color: '#7c3aed' }}>{parsedTemplate.cost_center_number}</span>
          </Descriptions.Item>
        )}
        {parsedTemplate.department && (
          <Descriptions.Item label="Department">
            <Tag color="blue">{parsedTemplate.department}</Tag>
          </Descriptions.Item>
        )}
        <Descriptions.Item label="Description">
          {parsedTemplate.description || '—'}
        </Descriptions.Item>
        <Descriptions.Item label="Category">
          {categoryName}
        </Descriptions.Item>
        <Descriptions.Item label="Status">
          {getStatusTag(parsedTemplate.status)}
        </Descriptions.Item>
        <Descriptions.Item label="Created">
          {createdDate}
        </Descriptions.Item>
        <Descriptions.Item label="Received At">
          {receivedDisplay}
        </Descriptions.Item>
        <Descriptions.Item label="Version">
          {parsedTemplate.version ? `v${parsedTemplate.version}` : 'v1.0'}
        </Descriptions.Item>
        <Descriptions.Item label="Author/Creator">
          {authorName}
        </Descriptions.Item>
        <Descriptions.Item label="Document Type">
          {parsedTemplate.document_type || entityLabel}
        </Descriptions.Item>

        {entityLabel === 'Document' && (
          <Descriptions.Item label="Related Documents">
            {loadingRelated ? (
              <Spin size="small" />
            ) : relatedDocs && relatedDocs.length > 0 ? (
              <Space wrap size={[8, 8]}>
                {relatedDocs.map((doc) => {
                  const targetId = doc.document_id || doc.related_document_id;
                  return (
                    <span
                      key={targetId}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 8,
                        background: '#f8fafc',
                        padding: '4px 10px',
                        borderRadius: 6,
                        border: '1px solid #e2e8f0',
                        fontSize: 13
                      }}
                    >
                      <FileTextOutlined style={{ color: '#3b82f6' }} />
                      <span style={{ fontWeight: 600, color: '#1e293b' }}>{doc.title || doc.document_number || 'Untitled'}</span>
                      {doc.document_number && (
                        <span style={{ fontFamily: 'monospace', fontWeight: 600, color: '#1d4ed8', fontSize: 11 }}>[{doc.document_number}]</span>
                      )}
                      {getStageBadge(doc.status)}
                    </span>
                  );
                })}
              </Space>
            ) : (
              <span style={{ color: '#94a3b8' }}>None</span>
            )}
          </Descriptions.Item>
        )}
      </Descriptions>
    </Card>
  );
};

export default TemplateOverviewTab;

/**
 * The "Related Documents" field of a document form (client's feature "Related Documents / synchronized publishing").
 *
 * Published documents CANNOT be selected. Documents in draft, review or approval can. The chosen ids are kept by the
 * page, not by the form, so the page can send them with the document when it saves.
 */
import React from 'react';
import { Form, Select, Tag } from 'antd';
import type { RelatedDocumentSummary } from '../../../../../../api/documents';

const { Option } = Select;

interface RelatedDocumentsFieldProps {
  /** Documents that can be picked (the server already leaves published ones out; they are filtered here as well). */
  candidates?: RelatedDocumentSummary[];
  /** The selected document ids. */
  selectedIds?: string[];
  onChange?: (ids: string[]) => void;
  /** The document being edited: it cannot be related to itself. */
  currentDocumentId?: string | number | null;
}

const RelatedDocumentsField = ({ candidates = [], selectedIds = [], onChange, currentDocumentId = null }: RelatedDocumentsFieldProps) => {
  const options = candidates
    .filter((doc) =>
      doc.status !== 'published' &&
      doc.status !== 'revised' &&
      doc.status !== 'archived' &&
      doc.status !== 'disabled' &&
      (!currentDocumentId || String(doc.document_id) !== String(currentDocumentId))
    )
    .map((doc) => ({
      value: String(doc.document_id || ''),
      label: String(doc.title || ''),
      badge: doc.status ? doc.status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : undefined
    }));
  const selected = (selectedIds || []).map(String);

  return (
    <Form.Item
      label={
        <span style={{ fontWeight: 600 }}>
          Related Documents{' '}
          <span style={{ fontWeight: 400, fontSize: 12, color: '#94a3b8' }}>(Optional)</span>
        </span>
      }
      extra={
        selected.length > 0
          ? '⚡ Synchronized publishing active: this document cannot be published until all selected related documents are also approved and published.'
          : 'Select related documents in Draft, Under Review, or Under Approval. Published documents cannot be selected.'
      }
    >
      <Select
        mode="multiple"
        allowClear
        showSearch
        placeholder={options.length === 0 ? 'No draft, review, or approval documents available' : 'Select related documents (draft, review, approval)...'}
        value={selected}
        onChange={(ids: string[]) => {
          if (typeof onChange === 'function') onChange(ids);
        }}
        disabled={options.length === 0}
        style={{ width: '100%' }}
        filterOption={(input, option) => String(option?.title || option?.value || '').toLowerCase().includes(input.toLowerCase())}
        tagRender={({ label, value, closable, onClose }) => {
          const opt = options.find((o) => String(o.value) === String(value));
          return (
            <Tag
              closable={closable}
              onClose={onClose}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                marginRight: 4,
                marginTop: 2,
                marginBottom: 2,
                borderRadius: 6,
                padding: '2px 8px',
                backgroundColor: '#eff6ff',
                borderColor: '#bfdbfe',
                color: '#1e40af',
                fontWeight: 500
              }}
            >
              <span>{opt?.label || label}</span>
              {opt?.badge && (
                <span style={{ fontSize: 10, fontWeight: 700, padding: '0 4px', borderRadius: 4, backgroundColor: '#dbeafe', color: '#1e40af', marginLeft: 4 }}>
                  {opt.badge}
                </span>
              )}
            </Tag>
          );
        }}
      >
        {options.map((doc) => (
          <Option key={doc.value} value={doc.value} title={doc.label}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{doc.label}</span>
              {doc.badge && (
                <Tag
                  color={
                    doc.badge.toLowerCase().includes('draft') ? 'default' :
                    doc.badge.toLowerCase().includes('review') ? 'processing' :
                    doc.badge.toLowerCase().includes('approv') ? 'warning' : 'blue'
                  }
                  style={{ marginLeft: 8, fontSize: 10, lineHeight: '16px' }}
                >
                  {doc.badge}
                </Tag>
              )}
            </div>
          </Option>
        ))}
      </Select>
    </Form.Item>
  );
};

export default RelatedDocumentsField;

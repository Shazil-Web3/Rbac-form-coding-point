import React, { useEffect, useState } from 'react';
import axios from 'axios';

/**
 * The two "newer version" bars the old editor shows above the page:
 *  - a newer published version of the template this document/template uses
 *  - a newer revised version of this document
 * Same endpoints and wording as the old editor (EditorCore).
 */
/** The server's answer when a newer published version of the template / document exists. */
interface VersionNotice {
  hasNewerVersion?: boolean;
  newTemplate?: { id?: string | number; name?: string; version?: string | number };
  newDocument?: { id?: string | number; name?: string; version?: string | number };
}

interface VersionNoticesProps {
  isDocument?: boolean;
  documentId?: string | number | null;
  templateId?: string | number | null;
}

const VersionNotices = ({ isDocument, documentId, templateId }: VersionNoticesProps) => {
  const [templateNotice, setTemplateNotice] = useState<VersionNotice | null>(null);
  const [documentNotice, setDocumentNotice] = useState<VersionNotice | null>(null);

  useEffect(() => {
    let cancelled = false;
    const token = localStorage.getItem('token');
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    const get = async (url: string, set: (notice: VersionNotice) => void) => {
      try {
        const res = await axios.get(url, { headers });
        if (!cancelled && res.data && res.data.hasNewerVersion) set(res.data);
      } catch (e) {
        console.error('Error fetching version notice:', e);
      }
    };
    if (isDocument) {
      if (documentId) {
        get(`/api/template-update-notice/${documentId}`, setTemplateNotice);
        get(`/api/document-update-notice/${documentId}`, setDocumentNotice);
      }
    } else if (templateId) {
      get(`/api/template-version-notice/${templateId}`, setTemplateNotice);
    }
    return () => { cancelled = true; };
  }, [isDocument, documentId, templateId]);

  return (
    <>
      {templateNotice && templateNotice.hasNewerVersion && templateNotice.newTemplate && (
        <div className="version-notice-bar notice-bar-template">
          <div className="notice-content">
            <span className="notice-icon">⚠️</span>
            <span className="notice-text">
              <strong>Template/Document Update Available:</strong> A newer version (v{templateNotice.newTemplate.version}) of{' '}
              <em>"{templateNotice.newTemplate.name}"</em> is published.
            </span>
          </div>
        </div>
      )}
      {documentNotice && documentNotice.hasNewerVersion && documentNotice.newDocument && (
        <div className="version-notice-bar notice-bar-document">
          <div className="notice-content">
            <span className="notice-icon">ℹ️</span>
            <span className="notice-text">
              <strong>New Document Version:</strong> A newer revised version of this document is published (v{documentNotice.newDocument.version}).
            </span>
          </div>
          <button
            type="button"
            className="notice-btn btn-document-view"
            onClick={() => {
              window.location.href = `/document/${documentNotice.newDocument!.id}`;
            }}
          >
            View Latest Version
          </button>
        </div>
      )}
    </>
  );
};

export default VersionNotices;

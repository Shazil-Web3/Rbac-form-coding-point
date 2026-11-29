import apiClient from './apiClient';
import type { EntityId } from '../types';

export const getAllDocs = async () => {
  const response = await apiClient.get('/api/all-docs');
  return response.data;
};

export const getMyDocs = async (userId: EntityId) => {
  const response = await apiClient.get(`/api/my-docs/${userId}`);
  return response.data;
};

export const getPublishedDocuments = async () => {
  const response = await apiClient.get('/api/published-documents');
  return response.data;
};

export const getTemplateUpdateNotice = async (documentId: EntityId) => {
  const response = await apiClient.get(`/api/template-update-notice/${documentId}`);
  return response.data;
};

export const getDocumentUpdateNotice = async (documentId: EntityId) => {
  const response = await apiClient.get(`/api/document-update-notice/${documentId}`);
  return response.data;
};

export const createDocument = async (docData: object) => {
  const response = await apiClient.post('/api/create-document', docData);
  return response.data;
};

export const updateDocumentStatus = async (documentId: EntityId, status: string) => {
  const response = await apiClient.put(`/api/update-document-status/${documentId}`, { status });
  return response.data;
};

export const getDocumentById = async (id: EntityId) => {
  const response = await apiClient.get(`/api/documents/${id}`);
  return response.data;
};

export const updateStatusSimple = async (id: EntityId, status: string, extraData: object = {}) => {
  const response = await apiClient.put(`/api/documents/${id}/status`, { status, ...extraData });
  return response.data;
};

export const getDocument = async (documentId: EntityId) => {
  const response = await apiClient.get(`/api/get_document/${documentId}`);
  return response.data;
};

export const updateWorkflowStatus = async (documentId: EntityId, statusData: object) => {
  const response = await apiClient.put(`/api/documents/${documentId}/workflow-status`, statusData);
  return response.data;
};

export const updateTemplateReference = async (documentId: EntityId, templateId: EntityId) => {
  const response = await apiClient.put(`/api/documents/${documentId}/update-template-reference`, { templateId });
  return response.data;
};

export const updateDocument = async (documentId: EntityId, docData: object) => {
  const response = await apiClient.put(`/api/update_document/${documentId}`, docData);
  return response.data;
};

export const updateDocumentContent = async (documentId: EntityId, contentData: object) => {
  const response = await apiClient.put(`/api/update_document_content/${documentId}`, contentData);
  return response.data;
};

export const reviewDocument = async (documentId: EntityId, reviewData: object) => {
  const response = await apiClient.put(`/api/document_review/${documentId}`, reviewData);
  return response.data;
};

export const approveDocument = async (documentId: EntityId, approveData: object) => {
  const response = await apiClient.put(`/api/document_approve/${documentId}`, approveData);
  return response.data;
};

export const rejectDocument = async (documentId: EntityId, rejectData: object) => {
  const response = await apiClient.put(`/api/document_reject/${documentId}`, rejectData);
  return response.data;
};

export const togglePinDocument = async (id: EntityId) => {
  const response = await apiClient.patch(`/api/documents/${id}/pin`);
  return response.data;
};

export const updateDocumentProgress = async (id: EntityId, progress: number) => {
  const response = await apiClient.patch(`/api/documents/${id}/progress`, { progress });
  return response.data;
};

export const getDocumentNotes = async (documentId: EntityId) => {
  const response = await apiClient.get(`/api/documents/${documentId}/notes`);
  return response.data;
};

export const createDocumentNote = async (documentId: EntityId, content: string) => {
  const response = await apiClient.post(`/api/documents/${documentId}/notes`, { content });
  return response.data;
};

export const removeDocument = async (documentId: EntityId) => {
  const response = await apiClient.delete(`/api/remove_document/${documentId}`);
  return response.data;
};

export const getDocumentImpactComments = async (documentId: EntityId) => {
  const response = await apiClient.get(`/api/documents/${documentId}/impact-comments`);
  return response.data;
};

export const saveDocumentImpactComment = async (documentId: EntityId, payload: object) => {
  const response = await apiClient.post(`/api/documents/${documentId}/impact-comments`, payload);
  return response.data;
};

export const deleteDocumentImpactComment = async (documentId: EntityId, commentId: EntityId) => {
  const response = await apiClient.delete(`/api/documents/${documentId}/impact-comments/${commentId}`);
  return response.data;
};


// ─── Related Documents API (client's feature "Related Documents / synchronized publishing") ───────────────────────

/** A document that is linked to another one, or that can be picked in the Related Documents drop-down. */
export interface RelatedDocumentSummary {
  document_id: string;
  related_document_id?: string;
  title: string;
  status: string;
  version?: number | string | null;
  document_number?: string | null;
  department?: string | null;
  created_by_name?: string | null;
}

/** What the server says about publishing a document together with its linked group. */
export interface PublishReadiness {
  success?: boolean;
  canPublish: boolean;
  groupSize: number;
  groupDetails: Array<{ document_id: string; title: string; status: string }>;
  blockedBy: Array<{ document_id: string; title: string; status: string }>;
  message?: string;
}

/** The related documents of a document (with their current status). */
export const getRelatedDocuments = async (documentId: EntityId): Promise<{ success: boolean; relatedDocuments: RelatedDocumentSummary[] }> => {
  const response = await apiClient.get(`/api/documents/${documentId}/related`);
  return response.data;
};

/**
 * Replace the whole list of related documents of a document.
 * Published documents cannot be selected: only documents in draft, review or approval.
 */
export const setRelatedDocuments = async (documentId: EntityId, relatedDocumentIds: string[], relationshipType = 'pending_dependency') => {
  const response = await apiClient.put(`/api/documents/${documentId}/related`, { relatedDocumentIds, relationshipType });
  return response.data;
};

/** The documents that can be picked in the Related Documents drop-down (the current document is left out). */
export const getDocumentsForRelated = async (excludeId?: EntityId | null): Promise<RelatedDocumentSummary[]> => {
  try {
    const response = await apiClient.get('/api/documents-for-related', { params: { excludeId } });
    if (Array.isArray(response.data)) return response.data;
  } catch (err) {
    console.warn('[getDocumentsForRelated] Primary endpoint notice, using all-docs fallback:', (err as Error).message);
  }

  try {
    const res = await apiClient.get('/api/all-docs');
    const all: RelatedDocumentSummary[] = Array.isArray(res.data) ? res.data : [];
    const forbidden = ['published', 'revised', 'archived', 'disabled'];
    return all.filter((d) => !forbidden.includes(d.status) && (!excludeId || String(d.document_id) !== String(excludeId)));
  } catch (fallbackErr) {
    console.error('[getDocumentsForRelated] Candidates fetch failed:', fallbackErr);
    return [];
  }
};

/** Can this document, and the group it is linked to, be published now? */
export const getPublishReadiness = async (documentId: EntityId): Promise<PublishReadiness> => {
  const response = await apiClient.get(`/api/documents/${documentId}/publish-readiness`);
  return response.data;
};

/** Admin only: publish a whole group of linked documents in one step. */
export const publishDocumentGroup = async (documentIds: string[]) => {
  const response = await apiClient.post('/api/documents/publish-group', { documentIds });
  return response.data;
};

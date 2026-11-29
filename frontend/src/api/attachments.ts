import apiClient from './apiClient';
import type { EntityId } from '../types';
import type { AxiosProgressEvent } from 'axios';

export const getAttachments = async (associationType: string, associationId: EntityId) => {
  const response = await apiClient.get(`/api/attachments/${associationType}/${associationId}`);
  return response.data;
};

export const getTemplateAttachments = async (templateId: EntityId) => {
  const response = await apiClient.get(`/api/attachments/template/${templateId}`);
  return response.data;
};

export const uploadAttachment = async (formData: FormData, onProgress: (event: AxiosProgressEvent) => void) => {
  const response = await apiClient.post('/api/attachments/upload', formData, {
    headers: {
      'Content-Type': 'multipart/form-data',
    },
    onUploadProgress: onProgress,
  });
  return response.data;
};

export const deleteAttachment = async (attachmentId: EntityId) => {
  const response = await apiClient.delete(`/api/attachments/${attachmentId}`);
  return response.data;
};

export const fetchAttachmentBlob = async (mode: string, attachmentId: EntityId) => {
  const response = await apiClient.get(
    `/api/attachments/${mode === 'inline' ? 'view' : 'download'}/${attachmentId}`,
    { responseType: 'blob' }
  );
  return response.data;
};

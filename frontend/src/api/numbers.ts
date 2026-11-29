import apiClient from './apiClient';
import type { CostCenterNumberRow, NumberSequenceRow, ProjectNumberRow } from '../types/backend/databaseRows';
import type { EntityId, Serialized } from '../types';

/** A numbering rule (GET /api/numbers/rules/:orgId): the sequence row plus a ready-made preview and the department name. */
export type NumberRule = Serialized<NumberSequenceRow> & { preview?: string; department_name?: string | null };

/** What GET /api/numbers/preview-document-number/:orgId returns: the next numbers that would be assigned. */
export interface DocumentNumberPreview {
  preview?: string;
  projectPreview?: string;
  costCenterPreview?: string;
}

export type ProjectNumber = Serialized<ProjectNumberRow>;
export type CostCenterNumber = Serialized<CostCenterNumberRow>;

/**
 * Number sequences and numbering management API
 */

// Fetch all rules
export const listNumberRules = async (orgId: EntityId) => {
  const response = await apiClient.get<NumberRule[]>(`/api/numbers/rules/${orgId}`);
  return response.data;
};

// Create or upsert a numbering rule
export const saveNumberRule = async (orgId: EntityId, ruleData: object) => {
  const response = await apiClient.post(`/api/numbers/rules/${orgId}`, ruleData);
  return response.data;
};

// Update an existing rule
export const updateNumberRule = async (ruleId: EntityId, ruleData: object) => {
  const response = await apiClient.put(`/api/numbers/rules/${ruleId}`, ruleData);
  return response.data;
};

// Preview next document number for a department
export const previewDocumentNumber = async (orgId: EntityId, departmentName: string) => {
  const response = await apiClient.get<DocumentNumberPreview>(`/api/numbers/preview-document-number/${orgId}`, {
    params: { department: departmentName }
  });
  return response.data;
};

// List project numbers
export const listProjectNumbers = async (orgId: EntityId) => {
  const response = await apiClient.get<ProjectNumber[]>(`/api/numbers/projects/${orgId}`);
  return response.data;
};

// Create project number
export const createProjectNumber = async (orgId: EntityId, data: object) => {
  const response = await apiClient.post(`/api/numbers/projects/${orgId}`, data);
  return response.data;
};

// Toggle project number status
export const toggleProjectNumberStatus = async (id: EntityId, status: string) => {
  const response = await apiClient.put(`/api/numbers/projects/${id}/status`, { status });
  return response.data;
};

// List cost center numbers
export const listCostCenterNumbers = async (orgId: EntityId) => {
  const response = await apiClient.get<CostCenterNumber[]>(`/api/numbers/cost-centers/${orgId}`);
  return response.data;
};

// Create cost center number
export const createCostCenterNumber = async (orgId: EntityId, data: object) => {
  const response = await apiClient.post(`/api/numbers/cost-centers/${orgId}`, data);
  return response.data;
};

// Toggle cost center status
export const toggleCostCenterStatus = async (id: EntityId, status: string) => {
  const response = await apiClient.put(`/api/numbers/cost-centers/${id}/status`, { status });
  return response.data;
};

/**
 * @file references.ts
 * @description API service for fetching and managing cross-document & template references
 */

import apiClient from './apiClient';
import type { EntityId } from '../types';

/** Filters for the references list. */
export interface ReferenceFilters {
  type?: string;
  status?: string;
  search?: string;
}

/** Body of the "check obsolete references" request: the item whose references are checked. */
export interface ObsoleteReferencesPayload {
  sourceType?: 'document' | 'template';
  sourceId?: string;
  content?: string | object;
  elements?: object;
}

/** One reference: a source (document or template) that cites a target document. */
export interface ReferenceItem {
  id: string | number;
  sourceType?: 'document' | 'template' | string;
  sourceId?: string;
  sourceTitle?: string;
  sourceVersion?: string | number;
  sourceStatus?: string;
  sourceAuthor?: string;
  sourceDepartment?: string;
  targetId?: string;
  targetTitle?: string;
  targetVersion?: string | number;
  targetStatus?: string;
  targetAuthor?: string;
}

/** The totals shown above the references list. */
export interface ReferencesMetrics {
  totalReferences?: number;
  referencingDocuments?: number;
  referencingTemplates?: number;
}

export interface ReferencesResponse {
  success?: boolean;
  data: ReferenceItem[];
  metrics: ReferencesMetrics;
  roleScope: string;
}

export interface SyncReferencesResponse {
  success: boolean;
  message: string;
}

export interface ObsoleteReferencesResponse {
  success: boolean;
  hasObsolete: boolean;
  obsoleteDocuments: object[];
}

export interface InboundReferencesResponse {
  success: boolean;
  isBlocked: boolean;
  referencingItems: object[];
}

/**
 * Fetch cross-document references with optional scope, status, and search filters
 */
export async function getReferences(params: ReferenceFilters = {}) {
  try {
    const response = await apiClient.get<ReferencesResponse>('/api/references', { params });
    return response.data;
  } catch (error) {
    console.error('Failed to get references:', error);
    throw error;
  }
}

/**
 * Trigger an on-demand re-index of references across documents and templates
 */
export async function syncHistoricalReferences() {
  try {
    const response = await apiClient.post<SyncReferencesResponse>('/api/references/sync');
    return response.data;
  } catch (error) {
    console.error('Failed to sync references:', error);
    throw error;
  }
}

/**
 * Check if any referenced document in the current document/template is obsolete (archived)
 */
export async function checkObsoleteReferences(
  payload: ObsoleteReferencesPayload = {}
): Promise<ObsoleteReferencesResponse> {
  try {
    const response = await apiClient.post<ObsoleteReferencesResponse>('/api/references/check-obsolete', payload);
    return response.data;
  } catch (error) {
    console.warn('Failed to check obsolete references:', error);
    return { success: false, hasObsolete: false, obsoleteDocuments: [] };
  }
}

/**
 * Check if any active document or template is currently referencing this target document
 */
export async function checkInboundReferences(targetId: EntityId): Promise<InboundReferencesResponse> {
  try {
    const response = await apiClient.post<InboundReferencesResponse>('/api/references/check-inbound', { targetId });
    return response.data;
  } catch (error) {
    console.warn('Failed to check inbound references:', error);
    return { success: false, isBlocked: false, referencingItems: [] };
  }
}

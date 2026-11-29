import apiClient from './apiClient';
import type { EntityId } from '../types';

/** One person on a trending item's team. */
export interface TrendingTeamMember {
  name: string;
  initials?: string;
  color?: string;
}

/** A document or template with its workflow timing (GET /api/trending). */
export interface TrendingItem {
  id: string | number;
  title: string;
  type: 'Template' | 'Document' | string;
  teamMembers?: TrendingTeamMember[];
  timestamp: string;
  status: string;
  is_favorite?: boolean | number;
  stageDurations?: { draft?: string; review?: string; approval?: string };
}

export const getTrendingItems = async (filters: object = {}) => {
  const response = await apiClient.get<{ data?: TrendingItem[] }>('/api/trending', { params: filters });
  return response.data;
};

export const toggleTrendingFavorite = async ({ itemType, itemId }: { itemType: string; itemId: EntityId }) => {
  const response = await apiClient.post<{ is_favorite?: boolean | number } & { data?: { is_favorite?: boolean | number } }>('/api/trending/favorite', { itemType, itemId });
  return response.data;
};

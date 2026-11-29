import type { AxiosRequestConfig } from 'axios';
import apiClient from './apiClient';

interface CacheEntry<T = unknown> {
  data: T;
  expiresAt: number;
}

const DEFAULT_TTL_MS = 20_000;
const responseCache = new Map<string, CacheEntry>();
const inFlightRequests = new Map<string, Promise<unknown>>();

function getActorScope(): string {
  try {
    const tokens = localStorage.getItem('auth_tokens') || '';
    const mock = localStorage.getItem('mock_user_override') || '';
    return `${tokens.slice(-16)}|${mock}`;
  } catch {
    return '';
  }
}

function buildCacheKey(url: string, config?: AxiosRequestConfig, customKey?: string): string {
  const headers = config?.headers as Record<string, unknown> | undefined;
  const skipMock = Boolean(headers && ('X-Skip-Mock-User' in headers || 'x-skip-mock-user' in headers));
  const actorScope = skipMock ? 'real-user' : getActorScope();
  const base = customKey || url;
  return `${actorScope}::${base}`;
}

export function invalidateCachedGet(prefix?: string): void {
  if (!prefix) {
    responseCache.clear();
    return;
  }
  for (const key of Array.from(responseCache.keys())) {
    if (key.includes(prefix)) {
      responseCache.delete(key);
    }
  }
}

export async function cachedGet<T = any>(
  url: string,
  config?: AxiosRequestConfig,
  options?: { ttlMs?: number; cacheKey?: string; forceRefresh?: boolean }
): Promise<T> {
  if (process.env.NODE_ENV === 'test') {
    const res = await apiClient.get<T>(url, config);
    return res.data;
  }

  const ttlMs = options?.ttlMs ?? DEFAULT_TTL_MS;
  const key = buildCacheKey(url, config, options?.cacheKey);

  if (!options?.forceRefresh && ttlMs > 0) {
    const hit = responseCache.get(key);
    if (hit && hit.expiresAt > Date.now()) {
      return hit.data as T;
    }
  }

  const existingInFlight = inFlightRequests.get(key);
  if (existingInFlight) {
    return existingInFlight as Promise<T>;
  }

  const requestPromise = apiClient
    .get<T>(url, config)
    .then((res) => {
      if (ttlMs > 0) {
        responseCache.set(key, {
          data: res.data,
          expiresAt: Date.now() + ttlMs,
        });
      }
      return res.data;
    })
    .finally(() => {
      if (inFlightRequests.get(key) === requestPromise) {
        inFlightRequests.delete(key);
      }
    });

  inFlightRequests.set(key, requestPromise);
  return requestPromise;
}

if (typeof window !== 'undefined') {
  window.addEventListener('auth_logout', () => invalidateCachedGet());
  window.addEventListener('auth_tokens_changed', () => invalidateCachedGet());
  window.addEventListener('storage', (event: StorageEvent) => {
    if (event.key === 'auth_tokens' || event.key === 'mock_user_override') {
      invalidateCachedGet();
    }
  });
  window.addEventListener('api_mutation', (event: Event) => {
    const detail = (event as CustomEvent<{ url?: string }>).detail;
    const url = String(detail?.url || '').toLowerCase();
    if (!url) {
      invalidateCachedGet();
      return;
    }
    if (/template|category|add_category|update_category|delete_category/.test(url)) {
      invalidateCachedGet('/api/templates');
      invalidateCachedGet('/api/template_categories');
    }
    if (/document|all-docs|my-docs|published|related|revise|approve|reject|pin|progress/.test(url)) {
      invalidateCachedGet('/api/all-docs');
      invalidateCachedGet('/api/my-docs');
      invalidateCachedGet('/api/published');
      invalidateCachedGet('/api/documents-for-related');
      invalidateCachedGet('/api/numbers');
    }
    if (/user|member|invite|department|site|rbac|role|number/.test(url)) {
      invalidateCachedGet('/api/users');
      invalidateCachedGet('/api/org_members');
      invalidateCachedGet('/api/departments');
      invalidateCachedGet('/api/sites');
      invalidateCachedGet('/api/numbers');
      invalidateCachedGet('users:real');
    }
  });
}

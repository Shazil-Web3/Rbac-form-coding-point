import apiClient from './apiClient';

/** One row of the audit trail (GET /api/logs). The user can be shown from the audit row itself or from joined user columns. */
export interface AuditLogRecord {
  id: string | number;
  created_at?: string;
  action_type?: string;
  /** The client's action (APPROVAL, PUBLISHED, LOGIN_FAILED, ...) the server mapped this row to, and its label. */
  client_action?: string;
  client_action_label?: string;
  status?: string;
  ip_address?: string;
  user_id?: number | string;
  user_name?: string;
  user_email?: string;
  name?: string;
  email?: string;
  first_name?: string;
  last_name?: string;
  resource_type?: string;
  resource_id?: string | number;
  document_id?: string;
  document_title?: string;
  /** Permanent employee number of the user (E + 9 digits). */
  employee_number?: string | null;
  /** The document's number (not the internal id). */
  document_number?: string | null;
  /** Version of the document at the time of the action (or its current version for older rows). */
  document_version?: number | string | null;
  /** Server timestamp, minute precision (preferred over created_at when present). */
  timestamp_utc?: string | null;
  /** Frozen record title / version snapshots from the audit row. */
  record_title_snapshot?: string | null;
  record_version_snapshot?: number | string | null;
  /** Frozen before -> after status snapshots from the audit row. */
  before_status?: string | null;
  after_status?: string | null;
  /** The user's role at the time of the action. */
  user_role?: string | null;
  template_name?: string;
  /** JSON text (or already parsed) with the details of the action. */
  details?: unknown;
}

/** The totals above the audit table (GET /api/summary). */
export interface AuditSummary {
  summary: {
    total_actions: number;
    actions_last_7_days: number;
    actions_last_30_days: number;
  };
  topUsers: Array<Record<string, string | number>>;
  topActions: Array<Record<string, string | number>>;
  topItems: Array<Record<string, string | number>>;
}

/** The server sends the rows as an array; older code also accepted `{ data: rows }`, so both are allowed. */
export type AuditLogsResponse = AuditLogRecord[] & { data?: AuditLogRecord[] };

/** Same for the summary: the object itself, or wrapped as `{ data: summary }`. */
export type AuditSummaryResponse = AuditSummary & { data?: AuditSummary };

export const getAuditLogs = async (filters: object) => {
  const response = await apiClient.get<AuditLogsResponse>('/api/logs', { params: filters });
  return response.data;
};

export const exportAuditCsv = async (filters: object) => {
  const response = await apiClient.get('/api/export-csv', {
    params: filters,
    responseType: 'blob',
  });
  return response.data;
};

export const getAuditSummary = async (filters: object = {}) => {
  const response = await apiClient.get<AuditSummaryResponse>('/api/summary', { params: filters });
  return response.data;
};

/** One step in a document's own history (GET /api/audit/document/:id/history). */
export interface DocumentHistoryStep {
  id: number | string;
  step: string;
  created_at: string;
  user_id?: number | null;
  user_name: string;
  user_role?: string | null;
  employee_number?: string | null;
  version?: number | string | null;
  before?: string | null;
  after?: string | null;
  department?: string | null;
}

export interface DocumentHistory {
  document: { document_id: string; title: string; document_number?: string | null; version?: number | string | null; status?: string };
  history: DocumentHistoryStep[];
  sequence: { ok: boolean; missing: string[] };
}

export const getDocumentAuditHistory = async (documentId: string) => {
  const response = await apiClient.get<{ success: boolean; data: DocumentHistory }>(`/api/audit/document/${encodeURIComponent(documentId)}/history`);
  return response.data.data;
};

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import MainLayout from '../../../components/new/tailwind/MainLayout';
import { getAuditLogs, getAuditSummary, getDocumentAuditHistory } from '../../../api/audit';
import { sanitizeCsvCell } from '../../../utils/csvUtils';
import type { AuditLogRecord, AuditSummary, DocumentHistory } from '../../../api/audit';

const ACTION_META = {
  USER_LOGIN:           { label: 'User Login', color: 'bg-cyan-100 text-cyan-800' },
  USER_LOGOUT:          { label: 'User Logout', color: 'bg-purple-100 text-purple-800' },
  LOGIN_FAILED:         { label: 'Login Failed', color: 'bg-rose-100 text-rose-800' },
  TOKEN_REUSE_DETECTED: { label: 'Token Reuse Alert', color: 'bg-red-100 text-red-800' },
  USER_REGISTERED:      { label: 'User Registered', color: 'bg-blue-100 text-blue-800' },
  USER_APPROVED:        { label: 'User Approved', color: 'bg-emerald-100 text-emerald-800' },
  USER_ADDED:           { label: 'User Added', color: 'bg-teal-100 text-teal-800' },
  USER_ROLE_CHANGED:    { label: 'Role Changed', color: 'bg-indigo-100 text-indigo-800' },
  USER_STATUS_CHANGED:  { label: 'Status Changed', color: 'bg-amber-100 text-amber-800' },
  USER_DEACTIVATED:     { label: 'User Deactivated', color: 'bg-rose-100 text-rose-800' },
  PASSWORD_RESET:       { label: 'Password Reset', color: 'bg-amber-100 text-amber-800' },
  DOCUMENT_CREATED:     { label: 'Document Created', color: 'bg-emerald-100 text-emerald-800' },
  DOCUMENT_UPDATED:     { label: 'Document Updated', color: 'bg-sky-100 text-sky-800' },
  DOCUMENT_DELETED:     { label: 'Document Deleted', color: 'bg-rose-100 text-rose-800' },
  DOCUMENT_REVIEWED:    { label: 'Document Reviewed', color: 'bg-slate-100 text-slate-800' },
  DOCUMENT_APPROVED:    { label: 'Document Approved', color: 'bg-amber-100 text-amber-800' },
  DOCUMENT_REJECTED:    { label: 'Document Rejected', color: 'bg-orange-100 text-orange-800' },
  DOCUMENT_STATUS_CHANGED: { label: 'Doc Status Changed', color: 'bg-indigo-100 text-indigo-800' },
  DOCUMENT_REASSIGNED:  { label: 'Doc Reassigned', color: 'bg-violet-100 text-violet-800' },
  DOCUMENT_PUBLISHED:   { label: 'Document Published', color: 'bg-lime-100 text-lime-800' },
  TEMPLATE_CREATED:     { label: 'Template Created', color: 'bg-emerald-100 text-emerald-800' },
  TEMPLATE_UPDATED:     { label: 'Template Updated', color: 'bg-sky-100 text-sky-800' },
  TEMPLATE_DELETED:     { label: 'Template Deleted', color: 'bg-rose-100 text-rose-800' },
  TEMPLATE_REVIEWED:    { label: 'Template Reviewed', color: 'bg-slate-100 text-slate-800' },
  TEMPLATE_APPROVED:    { label: 'Template Approved', color: 'bg-amber-100 text-amber-800' },
  TEMPLATE_REJECTED:    { label: 'Template Rejected', color: 'bg-orange-100 text-orange-800' },
  TEMPLATE_STATUS_CHANGED: { label: 'Tpl Status Changed', color: 'bg-indigo-100 text-indigo-800' },
  TEMPLATE_PUBLISHED:   { label: 'Template Published', color: 'bg-lime-100 text-lime-800' },
  AI_SUMMARY_GENERATED: { label: 'AI Summary Generated', color: 'bg-fuchsia-100 text-fuchsia-800' },
  DEPARTMENT_CREATED:   { label: 'Dept Created', color: 'bg-teal-100 text-teal-800' },
  DEPARTMENT_UPDATED:   { label: 'Dept Updated', color: 'bg-teal-100 text-teal-800' },
  SITE_CREATED:         { label: 'Site Created', color: 'bg-cyan-100 text-cyan-800' },
  SITE_UPDATED:         { label: 'Site Updated', color: 'bg-cyan-100 text-cyan-800' },
  ATTACHMENT_UPLOADED:  { label: 'Attachment Uploaded', color: 'bg-blue-100 text-blue-800' },
  FILE_DOWNLOADED:   { label: 'Downloaded', color: 'bg-blue-100 text-blue-800' },
  FILE_VIEWED:       { label: 'Viewed', color: 'bg-sky-100 text-sky-800' },
  FILE_UPLOADED:     { label: 'Uploaded', color: 'bg-cyan-100 text-cyan-800' },
  ATTACHMENT_DELETED:   { label: 'Attachment Deleted', color: 'bg-rose-100 text-rose-800' },
  ORGANIZATION_REGISTERED: { label: 'Org Registered', color: 'bg-purple-100 text-purple-800' }
};

/** The locked action list from the client (same keys as the server's CLIENT_AUDIT_ACTIONS, plus UI-only lifecycle filters below). */
const CLIENT_ACTIONS: Array<{ key: string; label: string; color: string }> = [
  { key: 'APPROVAL', label: 'Approval', color: 'bg-amber-100 text-amber-800' },
  { key: 'SENT_FOR_APPROVAL', label: 'Sent for Approval', color: 'bg-amber-100 text-amber-800' },
  { key: 'APPROVED', label: 'Approved', color: 'bg-emerald-100 text-emerald-800' },
  { key: 'UNSUBMITTED', label: 'Unsubmitted', color: 'bg-amber-100 text-amber-800' },
  { key: 'REJECTED', label: 'Rejected', color: 'bg-orange-100 text-orange-800' },
  { key: 'PUBLISHED', label: 'Published', color: 'bg-lime-100 text-lime-800' },
  { key: 'ARCHIVING', label: 'Archiving', color: 'bg-slate-100 text-slate-800' },
  { key: 'ARCHIVED', label: 'Archived', color: 'bg-slate-100 text-slate-800' },
  { key: 'OBSOLETE', label: 'Obsolete', color: 'bg-orange-100 text-orange-800' },
  { key: 'ACCESS', label: 'Access', color: 'bg-sky-100 text-sky-800' },
  { key: 'LOGIN_SUCCESS', label: 'Login Success', color: 'bg-cyan-100 text-cyan-800' },
  { key: 'LOGIN_FAILED', label: 'Login Failed', color: 'bg-rose-100 text-rose-800' },
  { key: 'PERMISSION_DENIED', label: 'Permission Denied', color: 'bg-red-100 text-red-800' },
  { key: 'ROLE_CHANGED', label: 'Role Changed', color: 'bg-indigo-100 text-indigo-800' },
  { key: 'COPY', label: 'Copy', color: 'bg-violet-100 text-violet-800' },
  { key: 'PRINTED', label: 'Printed', color: 'bg-teal-100 text-teal-800' },
  { key: 'DOWNLOADED_PDF', label: 'Downloaded PDF', color: 'bg-blue-100 text-blue-800' },
  { key: 'FILE_DOWNLOADED', label: 'Downloaded', color: 'bg-blue-100 text-blue-800' },
  { key: 'FILE_VIEWED', label: 'Viewed', color: 'bg-sky-100 text-sky-800' },
  { key: 'FILE_UPLOADED', label: 'Uploaded', color: 'bg-cyan-100 text-cyan-800' },
];

/** The action dropdown is grouped: document steps, access and security, and what was done with a document. */
const ACTION_GROUPS: Array<{ label: string; keys: string[] }> = [
  { label: 'Document Workflow', keys: ['APPROVAL', 'SENT_FOR_APPROVAL', 'APPROVED', 'UNSUBMITTED', 'REJECTED', 'PUBLISHED', 'ARCHIVING', 'ARCHIVED', 'OBSOLETE'] },
  { label: 'Access & Security', keys: ['ACCESS', 'LOGIN_SUCCESS', 'LOGIN_FAILED', 'PERMISSION_DENIED', 'ROLE_CHANGED'] },
  { label: 'Document Use', keys: ['COPY', 'PRINTED', 'DOWNLOADED_PDF', 'FILE_DOWNLOADED', 'FILE_VIEWED', 'FILE_UPLOADED'] },
];

/** The dropdown's lifecycle entries filter by stored action; badge-group entries filter by client_action. */
const matchesActionFilter = (log: AuditLogRecord, selected: string) => {
  const stored = String(log.action_type || '').toUpperCase();
  if (selected === 'SENT_FOR_APPROVAL') return stored === 'TEMPLATE_SENT_FOR_APPROVAL' || stored === 'DOCUMENT_SENT_FOR_APPROVAL';
  if (selected === 'UNSUBMITTED') return stored === 'TEMPLATE_UNSUBMITTED' || stored === 'DOCUMENT_UNSUBMITTED';
  if (selected === 'REJECTED') return stored === 'TEMPLATE_REJECTED' || stored === 'DOCUMENT_REJECTED';
  if (selected === 'ARCHIVING') return stored === 'TEMPLATE_ARCHIVING' || stored === 'DOCUMENT_ARCHIVING';
  return log.client_action === selected;
};

const getClientActionMeta = (record: AuditLogRecord) => {
  const found = CLIENT_ACTIONS.find((a) => a.key === record.client_action);
  return found || getActionMeta(record.action_type);
};

const getActionMeta = (action?: string) => {
  if (!action) return { label: 'Unknown', color: 'bg-slate-100 text-slate-800' };
  const upper = action.toUpperCase();
  return (ACTION_META as Record<string, (typeof ACTION_META)[keyof typeof ACTION_META]>)[upper] || { label: action.replace(/_/g, ' '), color: 'bg-slate-100 text-slate-800' };
};

const resolveAuditUser = (record: AuditLogRecord) => {
  const name = (record.user_name && record.user_name !== 'System' ? record.user_name : null) ||
               (record.name && record.name !== 'System' ? record.name : null) ||
               [record.first_name, record.last_name].filter(Boolean).join(' ').trim() ||
               record.user_email ||
               record.email ||
               (record.user_id ? `User #${record.user_id}` : 'System');

  const email = record.user_email || record.email || '';
  return { name, email, role: record.user_role || '', id: record.user_id ? String(record.user_id) : '' };
};

const resolveAuditItem = (record: AuditLogRecord, details: AuditDetails) => {
  const resourceType = String(record.resource_type || (record.document_id ? 'document' : 'system')).toLowerCase();
  const resourceId = record.resource_id || record.document_id;
  const title = details.title || details.name || details.templateName || details.documentTitle || details.fileName || record.document_title || record.template_name || record.record_title_snapshot;

  if (resourceType === 'document') {
    return {
      type: 'Document',
      name: title || (resourceId ? 'Document' : '—'),
      id: resourceId ? `ID: ${String(resourceId).slice(0, 8)}…` : '—',
      fullId: resourceId
    };
  }

  if (resourceType === 'template') {
    return {
      type: 'Template',
      name: title || (resourceId ? 'Template' : '—'),
      id: resourceId ? `ID: ${String(resourceId).slice(0, 8)}…` : '—',
      fullId: resourceId
    };
  }

  if (resourceType === 'user') {
    return {
      type: 'User',
      name: details.targetEmail || details.approvedEmail || details.email || (resourceId ? `User #${resourceId}` : '—'),
      id: resourceId ? `ID: ${resourceId}` : '—',
      fullId: resourceId
    };
  }

  if (resourceType === 'department') {
    return {
      type: 'Department',
      name: details.name || (resourceId ? `Department #${resourceId}` : '—'),
      id: resourceId ? `ID: ${resourceId}` : '—',
      fullId: resourceId
    };
  }

  if (resourceType === 'site') {
    return {
      type: 'Site',
      name: details.name || (resourceId ? `Site #${resourceId}` : '—'),
      id: resourceId ? `ID: ${resourceId}` : '—',
      fullId: resourceId
    };
  }

  if (resourceType === 'attachment') {
    return {
      type: 'Attachment',
      name: details.fileName || (resourceId ? `Attachment #${resourceId}` : '—'),
      id: resourceId ? `ID: ${resourceId}` : '—',
      fullId: resourceId
    };
  }

  if (resourceType === 'auth' || resourceType === 'organization') {
    return {
      type: 'Auth',
      name: details.name || details.attemptedEmail || 'Authentication',
      id: resourceId ? `ID: ${resourceId}` : '—',
      fullId: resourceId
    };
  }

  return {
    type: resourceType,
    name: title || (resourceId ? `${resourceType} #${resourceId}` : '—'),
    id: resourceId ? `ID: ${resourceId}` : '—',
    fullId: resourceId
  };
};

const getStatusBadge = (status?: string) => {
  const s = String(status || 'success').toLowerCase();
  if (s === 'failure' || s === 'failed') {
    return { label: 'FAILURE', color: 'bg-rose-100 text-rose-800 border-rose-200' };
  }
  if (s === 'denied') {
    return { label: 'DENIED', color: 'bg-amber-100 text-amber-800 border-amber-200' };
  }
  return { label: 'SUCCESS', color: 'bg-emerald-100 text-emerald-800 border-emerald-200' };
};

/** Lifecycle actions with a specific Action label and a From -> To pair in Status / Details. */
const SPECIFIC_LIFECYCLE_ACTIONS: Record<string, string> = {
  TEMPLATE_SENT_FOR_APPROVAL: 'Sent for Approval',
  DOCUMENT_SENT_FOR_APPROVAL: 'Sent for Approval',
  TEMPLATE_APPROVED: 'Approved',
  DOCUMENT_APPROVED: 'Approved',
  TEMPLATE_UNSUBMITTED: 'Unsubmitted',
  DOCUMENT_UNSUBMITTED: 'Unsubmitted',
  TEMPLATE_REJECTED: 'Rejected',
  DOCUMENT_REJECTED: 'Rejected',
  TEMPLATE_PUBLISHED: 'Published',
  DOCUMENT_PUBLISHED: 'Published',
  TEMPLATE_ARCHIVING: 'Archiving',
  DOCUMENT_ARCHIVING: 'Archiving',
};

/** Raw lifecycle status -> the display name used in the From -> To pair. */
const lifecycleStatusDisplay = (value: unknown) => {
  const v = String(value || '').toLowerCase();
  if (['draft', 'pending_review', 'reviewed', 'pending_revision', 'in_progress'].includes(v)) return 'In Progress';
  if (v === 'pending_approval') return 'Pending Approval';
  if (v === 'approved') return 'Approved';
  if (v === 'published' || v === 'active') return 'Published';
  if (['archive_draft', 'pending_archive_review', 'pending_archive_approval', 'archived'].includes(v)) return 'Archiving';
  return String(value || '—');
};

const friendlyKey = (key: string) => {
  const map = {
    title: 'Document Title',
    name: 'Template Name',
    status: 'Status',
    email: 'Email',
    userEmail: 'User Email',
    comment: 'Comment',
    templateId: 'Template ID',
    templateName: 'Template Name',
    note: 'Note',
    raw: 'Details',
  };
  return (map as Record<string, (typeof map)[keyof typeof map]>)[key] || key.replace(/([A-Z])/g, ' $1').replace(/_/g, ' ').trim();
};

/** The free-form details object stored with an audit row. */
type AuditDetails = Record<string, string | number | boolean | null | undefined>;

const parseDetails = (details: unknown): AuditDetails => {
  if (!details) return {};
  if (typeof details === 'object') return details as AuditDetails;
  try {
    return JSON.parse(details as string);
  } catch {
    return { raw: String(details) };
  }
};

/** Server time in UTC, minute precision, no seconds: "Nov 21, 2026 01:07 AM UTC". */
const formatDate = (value?: string | null) => {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const text = date.toLocaleString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  return `${text.replace(/, (\d{2}:\d{2})/, ' $1')} UTC`;
};

const headerDefinitions = [
  { key: 'created_at', label: 'Timestamp', width: 'w-[15%]' },
  { key: 'user_name', label: 'User', width: 'w-[15%]' },
  { key: 'employee_number', label: 'Employee Number', width: 'w-[11%]' },
  { key: 'action_type', label: 'Action', width: 'w-[14%]' },
  { key: 'document_number', label: 'Document Number', width: 'w-[15%]' },
  { key: 'ip_address', label: 'IP Address', width: 'w-[10%]' },
  { key: 'status', label: 'Status / Details', width: 'w-[20%]' },
];

const defaultAuditSummary: AuditSummary = {
  summary: {
    total_actions: 0,
    actions_last_7_days: 0,
    actions_last_30_days: 0,
  },
  topUsers: [],
  topActions: [],
  topItems: [],
};

const AuditTrailPage = () => {
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [actionType, setActionType] = useState('');
  const [userFilter, setUserFilter] = useState('');
  const [documentText, setDocumentText] = useState('');
  const [versionFilter, setVersionFilter] = useState('');
  const [docHistory, setDocHistory] = useState<DocumentHistory | null>(null);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  // UI state for collapsible reports and contextual filters
  const [showReports, setShowReports] = useState(false);
  const [sortField, setSortField] = useState('created_at');
  const [sortDirection, setSortDirection] = useState('desc');
  const [auditSummary, setAuditSummary] = useState(defaultAuditSummary);
  const [, setFetchError] = useState<unknown>(null);

  // The server sends the client's actions; every filter is applied here, so a change does not reload the page.
  const buildFilters = useCallback(() => ({}), []);

  const fetchAuditLogs = useCallback(async () => {
    setLoading(true);
    setFetchError(null);

    try {
      const filters = buildFilters();
      const [logsResponse, summaryResponse] = await Promise.all([
        getAuditLogs(filters),
        getAuditSummary(filters),
      ]);

      setAuditLogs((logsResponse && logsResponse.data) ? logsResponse.data : (logsResponse || []));
      setAuditSummary((summaryResponse && summaryResponse.data) ? summaryResponse.data : (summaryResponse || defaultAuditSummary));
    } catch (error) {
      console.error('Failed to fetch audit data', error);
      setAuditLogs([]);
      setAuditSummary(defaultAuditSummary);
      setFetchError(error);
    } finally {
      setLoading(false);
    }
  }, [buildFilters]);

  useEffect(() => {
    fetchAuditLogs();
  }, [fetchAuditLogs]);

  const sortedLogs = useMemo(() => {
    if (!auditLogs) return [];
    const sorted = [...auditLogs];
    sorted.sort((a, b) => {
      const aValue = (a as unknown as Record<string, string>)[sortField] || '';
      const bValue = (b as unknown as Record<string, string>)[sortField] || '';
      if (sortField === 'created_at') {
        return new Date(aValue).getTime() - new Date(bValue).getTime();
      }
      return String(aValue).localeCompare(String(bValue), undefined, { numeric: true, sensitivity: 'base' });
    });
    return sortDirection === 'asc' ? sorted : sorted.reverse();
  }, [auditLogs, sortField, sortDirection]);

  const versionOf = (log: AuditLogRecord) => {
    const fromDetails = parseDetails(log.details).version;
    const value = fromDetails ?? log.record_version_snapshot ?? log.document_version;
    return value === undefined || value === null || value === '' ? '' : String(value);
  };

  const documentOptions = useMemo(() => {
    const docs = new Map<string, string>();
    auditLogs.forEach((log) => {
      if (!log.document_id || String(log.resource_type || 'document').toLowerCase() !== 'document') return;
      const title = log.document_title || String(parseDetails(log.details).title || '') || 'Document';
      docs.set(String(log.document_id), log.document_number ? `${title} · ${log.document_number}` : `${title} · ${String(log.document_id).slice(0, 8)}`);
    });
    return Array.from(docs.entries()).map(([id, label]) => ({ id, label }));
  }, [auditLogs]);
  const documentFilter = documentOptions.find((o) => o.label === documentText)?.id || '';

  const userOptions = useMemo(() => {
    const users = new Map<string, string>();
    auditLogs.forEach((log) => {
      if (!log.user_id) return;
      const name = resolveAuditUser(log).name;
      users.set(String(log.user_id), `${name}${log.employee_number ? ` · ${log.employee_number}` : ''}`);
    });
    return Array.from(users.entries()).map(([id, label]) => ({ id, label }));
  }, [auditLogs]);
  const userIdFilter = userOptions.find((o) => o.label === userFilter)?.id || '';

  const versionOptions = useMemo(() => {
    if (!documentFilter) return [];
    const versions = new Set<string>();
    auditLogs.forEach((log) => {
      if (String(log.document_id) === documentFilter && versionOf(log)) versions.add(versionOf(log));
    });
    return Array.from(versions).sort((a, b) => Number(a) - Number(b));
  }, [auditLogs, documentFilter]);

  const visibleLogs = useMemo(() => {
    const startMs = startDate ? new Date(`${startDate}T00:00:00Z`).getTime() : null;
    const endMs = endDate ? new Date(`${endDate}T23:59:59.999Z`).getTime() : null;
    const needle = searchTerm.trim().toLowerCase();
    return sortedLogs.filter((log) => {
      if (actionType && !matchesActionFilter(log, actionType)) return false;
      if (userFilter && userIdFilter && String(log.user_id) !== userIdFilter) return false;
      if (userFilter && !userIdFilter) return false;
      if (documentText && !documentFilter) return false;
      if (documentFilter && String(log.document_id) !== documentFilter) return false;
      if (versionFilter && versionOf(log) !== versionFilter) return false;
      const when = log.created_at ? new Date(log.created_at).getTime() : NaN;
      if (startMs !== null && !(when >= startMs)) return false;
      if (endMs !== null && !(when <= endMs)) return false;
      if (needle) {
        const text = [resolveAuditUser(log).name, log.employee_number, log.client_action_label, log.document_title, log.document_number, log.user_role, typeof log.details === 'string' ? log.details : JSON.stringify(log.details || {})]
          .filter(Boolean).join(' ').toLowerCase();
        if (!text.includes(needle)) return false;
      }
      return true;
    });
  }, [sortedLogs, actionType, userFilter, userIdFilter, documentText, documentFilter, versionFilter, startDate, endDate, searchTerm]);

  // The selected document's own history (Created ... Published), shown above the table.
  useEffect(() => {
    setVersionFilter('');
    if (!documentFilter) { setDocHistory(null); return; }
    let cancelled = false;
    getDocumentAuditHistory(documentFilter).then((h) => { if (!cancelled) setDocHistory(h); }).catch(() => { if (!cancelled) setDocHistory(null); });
    return () => { cancelled = true; };
  }, [documentFilter]);

  const toggleSort = (field: string) => {
    if (sortField === field) {
      setSortDirection((current) => (current === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
  };

  const clearFilters = () => {
    setSearchTerm('');
    setActionType('');
    setUserFilter('');
    setDocumentText('');
    setVersionFilter('');
    setStartDate('');
    setEndDate('');
  };

  const handleExportCsv = async () => {
    try {
      const rows = visibleLogs || [];
      const headers = ['Timestamp', 'User', 'Employee Number', 'Action', 'Document Number', 'Item', 'IP Address', 'Status/Details'];
      const csvRows = [headers.join(',')];

      rows.forEach((r) => {
        const timestamp = formatDate(r.created_at);
        const userName = [r.first_name, r.last_name].filter(Boolean).join(' ') || 'System';
        const actionLabel = getClientActionMeta(r).label;
        const itemName = r.document_title || r.template_name || r.document_id || '';
        const ip = r.ip_address || '';
        const details = (() => {
          try {
            const d = parseDetails(r.details);
            const status = d.status || d.stage || '';
            const extra = Object.keys(d).filter((k) => k !== 'status').map((k) => `${friendlyKey(k)}: ${String(d[k])}`).join(' | ');
            return [status, extra].filter(Boolean).join(' - ');
          } catch (e) {
            return '';
          }
        })();

        const safe = [timestamp, userName, r.employee_number || '', actionLabel, r.document_number || '', itemName, ip, details].map(sanitizeCsvCell);
        csvRows.push(safe.join(','));
      });

      const csvString = csvRows.join('\n');
      const blob = new Blob([csvString], { type: 'text/csv;charset=utf-8;' });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', 'audit_trail_report.csv');
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Export CSV failed', error);
    }
  };

  return (
    <MainLayout showSearch={false}>
      <div className="max-w-container_max_width mx-auto pb-8">
        <div className="mb-6 rounded-3xl border border-outline-variant bg-surface-container-lowest p-6 shadow-sm">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div>
              <h2 className="text-2xl font-semibold text-on-surface">Audit Trail</h2>
              <p className="mt-1 text-sm text-on-surface-variant">
                Full immutable audit stream tracking who did what, when, to which resource, with what result.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setShowReports((s) => !s)}
                className="inline-flex items-center justify-center rounded-2xl border border-outline-variant bg-surface-container-high px-4 py-2 text-sm font-semibold text-on-surface hover:bg-surface-container-high/80 transition"
              >
                {showReports ? 'Hide Metrics' : 'Show Metrics'}
              </button>
              <button
                type="button"
                onClick={fetchAuditLogs}
                className="inline-flex items-center justify-center rounded-2xl bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 transition"
              >
                Refresh Stream
              </button>
            </div>
          </div>

          {showReports && (
            <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="rounded-2xl border border-outline-variant bg-surface-container-high/40 p-4">
                <div className="text-xs font-semibold uppercase tracking-wider text-on-surface-variant">Total Recorded Events</div>
                <div className="mt-2 text-2xl font-bold text-on-surface">{auditSummary.summary.total_actions}</div>
              </div>
              <div className="rounded-2xl border border-outline-variant bg-surface-container-high/40 p-4">
                <div className="text-xs font-semibold uppercase tracking-wider text-on-surface-variant">Last 7 Days</div>
                <div className="mt-2 text-2xl font-bold text-on-surface">{auditSummary.summary.actions_last_7_days}</div>
              </div>
              <div className="rounded-2xl border border-outline-variant bg-surface-container-high/40 p-4">
                <div className="text-xs font-semibold uppercase tracking-wider text-on-surface-variant">Last 30 Days</div>
                <div className="mt-2 text-2xl font-bold text-on-surface">{auditSummary.summary.actions_last_30_days}</div>
              </div>
            </div>
          )}

          <div className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
            <label className="col-span-2 block">
              <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant">Search</span>
              <input type="text" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} placeholder="Action, user, details..." className="w-full rounded-xl border border-outline-variant bg-background px-3 py-2 text-sm text-on-surface focus:border-blue-600 focus:outline-none disabled:opacity-50" />
            </label>

            <label className="col-span-2 block">
              <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant">Document</span>
              <input list="audit-document-list" value={documentText} onChange={(e) => setDocumentText(e.target.value)} placeholder="Search or pick..." className="w-full rounded-xl border border-outline-variant bg-background px-3 py-2 text-sm text-on-surface focus:border-blue-600 focus:outline-none disabled:opacity-50" />
              <datalist id="audit-document-list">
                {documentOptions.map((o) => <option key={o.id} value={o.label} />)}
              </datalist>
            </label>

            <label className="col-span-2 block">
              <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant">User</span>
              <input list="audit-user-list" value={userFilter} onChange={(e) => setUserFilter(e.target.value)} placeholder="Search or pick..." className="w-full rounded-xl border border-outline-variant bg-background px-3 py-2 text-sm text-on-surface focus:border-blue-600 focus:outline-none disabled:opacity-50" />
              <datalist id="audit-user-list">
                {userOptions.map((o) => <option key={o.id} value={o.label} />)}
              </datalist>
            </label>

            <label className="col-span-2 block">
              <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant">Action</span>
              <select value={actionType} onChange={(e) => setActionType(e.target.value)} className="w-full rounded-xl border border-outline-variant bg-background px-3 py-2 text-sm text-on-surface focus:border-blue-600 focus:outline-none disabled:opacity-50">
                <option value="">All Actions</option>
                {ACTION_GROUPS.map((group) => (
                  <optgroup key={group.label} label={group.label}>
                    {group.keys.map((key) => (
                      <option key={key} value={key}>{CLIENT_ACTIONS.find((a) => a.key === key)?.label}</option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant">Version</span>
              <select value={versionFilter} onChange={(e) => setVersionFilter(e.target.value)} disabled={!documentFilter} title={documentFilter ? '' : 'Select a document first'} className="w-full rounded-xl border border-outline-variant bg-background px-3 py-2 text-sm text-on-surface focus:border-blue-600 focus:outline-none disabled:opacity-50">
                <option value="">{documentFilter ? 'All' : 'Pick a document'}</option>
                {versionOptions.map((v) => <option key={v} value={v}>v{v}</option>)}
              </select>
            </label>

            <label className="block">
              <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant">From (UTC)</span>
              <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="w-full rounded-xl border border-outline-variant bg-background px-3 py-2 text-sm text-on-surface focus:border-blue-600 focus:outline-none disabled:opacity-50" />
            </label>

            <label className="block">
              <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant">To (UTC)</span>
              <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="w-full rounded-xl border border-outline-variant bg-background px-3 py-2 text-sm text-on-surface focus:border-blue-600 focus:outline-none disabled:opacity-50" />
            </label>

            <div className="col-span-2 flex items-end justify-end gap-2 md:col-span-1 xl:col-span-1">
              <button type="button" onClick={handleExportCsv} className="rounded-xl bg-blue-700 px-3 py-2 text-sm font-semibold text-white transition hover:bg-blue-800">Export CSV</button>
              <button type="button" onClick={clearFilters} className="rounded-xl border border-outline-variant bg-background px-3 py-2 text-sm font-semibold text-on-surface transition hover:border-blue-600 hover:text-blue-700">Clear</button>
            </div>
          </div>
        </div>

        {docHistory && (
          <div className="mb-6 rounded-3xl border border-outline-variant bg-surface-container-lowest p-6 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-on-surface-variant">Document History</div>
                <div className="mt-1 text-lg font-bold text-on-surface">
                  {docHistory.document.title}
                  {docHistory.document.document_number ? <span className="ml-2 font-mono text-sm font-semibold text-on-surface-variant">{docHistory.document.document_number}</span> : null}
                </div>
              </div>
              <span className={`inline-flex items-center rounded-md border px-3 py-1 text-xs font-bold tracking-wider ${docHistory.sequence.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-rose-200 bg-rose-50 text-rose-700'}`}>
                {docHistory.sequence.ok ? 'SEQUENCE OK' : `FAIL: missing ${docHistory.sequence.missing.join(', ')}`}
              </span>
            </div>
            {docHistory.history.length === 0 ? (
              <div className="mt-4 text-sm text-on-surface-variant">No lifecycle steps were recorded for this document yet.</div>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="min-w-full text-left text-sm">
                  <thead>
                    <tr className="text-xs uppercase tracking-wider text-on-surface-variant">
                      <th className="py-2 pr-4">Step</th>
                      <th className="py-2 pr-4">By</th>
                      <th className="py-2 pr-4">User ID</th>
                      <th className="py-2 pr-4">Role</th>
                      <th className="py-2 pr-4">Version</th>
                      <th className="py-2 pr-4">Time (UTC)</th>
                      <th className="py-2 pr-4">Before → After</th>
                    </tr>
                  </thead>
                  <tbody>
                    {docHistory.history.map((h) => (
                      <tr key={h.id} className={`border-t border-outline-variant ${h.step === 'Approved' || h.step === 'Published' ? 'bg-surface-container-high/40' : ''}`}>
                        <td className="py-2 pr-4 font-semibold">{h.step}</td>
                        <td className="py-2 pr-4">{h.user_name}</td>
                        <td className="py-2 pr-4 font-mono">{h.employee_number || (h.user_id ? `#${h.user_id}` : '—')}</td>
                        <td className="py-2 pr-4">{h.user_role || '—'}</td>
                        <td className="py-2 pr-4">{h.version ? `v${h.version}` : '—'}</td>
                        <td className="py-2 pr-4 whitespace-nowrap">{formatDate(h.created_at)}</td>
                        <td className="py-2 pr-4">{h.before || h.after ? `${h.before || '—'} → ${h.after || '—'}` : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="mt-2 text-xs text-on-surface-variant">Highlighted rows are the Approval block (Approver, User ID, Role, Version, time, Before → After) and the Publish block (Publisher, ...).</div>
              </div>
            )}
          </div>
        )}

        <div className="overflow-x-auto rounded-3xl border border-outline-variant bg-surface-container-lowest shadow-sm">
          <table className="min-w-full border-separate border-spacing-0 text-left">
            <thead className="bg-surface-container-high border-b border-outline-variant">
              <tr>
                {headerDefinitions.map((header) => (
                  <th
                    key={header.key}
                    className={`${header.width} px-4 py-4 text-xs font-semibold uppercase tracking-[0.2em] text-on-surface-variant select-none`}
                  >
                    <div className="flex items-center justify-between">
                      <span>{header.label}</span>
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); toggleSort(header.key); }}
                        aria-label={`Sort by ${header.label}`}
                        className="ml-2 inline-flex h-8 w-8 items-center justify-center rounded-md bg-surface-container-high hover:bg-surface-container-high/80 text-on-surface-variant"
                      >
                        <span className="text-sm font-bold">
                          {sortField === header.key ? (sortDirection === 'asc' ? '▲' : '▼') : '↕'}
                        </span>
                      </button>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={headerDefinitions.length} className="px-4 py-10 text-center text-sm text-on-surface-variant">Loading audit records…</td>
                </tr>
              ) : visibleLogs.length === 0 ? (
                <tr>
                  <td colSpan={headerDefinitions.length} className="px-4 py-10 text-center text-sm text-on-surface-variant">No audit records found.</td>
                </tr>
              ) : (
                visibleLogs.map((record) => {
                  const user = resolveAuditUser(record);
                  const details = parseDetails(record.details);
                  const item = resolveAuditItem(record, details);
                  const statusBadge = getStatusBadge(record.status || (details.status as string | undefined));
                  const extraKeys = Object.keys(details).filter((key) => !['status', 'password', 'token', 'secret'].includes(key));

                  return (
                    <tr key={record.id || `${record.created_at}-${record.user_id}`} className="border-b border-outline-variant last:border-none hover:bg-surface-container-high/40 transition">
                      <td className="px-4 py-4 align-top text-sm text-on-surface whitespace-nowrap">{formatDate(record.timestamp_utc || record.created_at)}</td>
                      <td className="px-4 py-4 align-top text-sm text-on-surface">
                        <div className="font-semibold text-sm text-on-surface">{user.name}</div>
                        {user.role && <div className="mt-1 text-xs text-on-surface-variant">{user.role}</div>}
                        <div className="mt-1 text-xs text-on-surface-variant font-mono">{user.id ? `User ID: ${user.id}` : ''}</div>
                      </td>
                      <td className="px-4 py-4 align-top text-sm text-on-surface font-mono whitespace-nowrap">{record.employee_number || '—'}</td>
                      <td className="px-4 py-4 align-top text-sm text-on-surface">
                        <span className={`inline-flex rounded-full px-3 py-1 text-[11px] font-semibold ${getClientActionMeta(record).color}`}>
                          {SPECIFIC_LIFECYCLE_ACTIONS[String(record.action_type || '').toUpperCase()] || getClientActionMeta(record).label}
                        </span>
                      </td>
                      <td className="px-4 py-4 align-top text-sm text-on-surface">
                        <div className="font-semibold text-sm text-on-surface">
                          {item.name}{versionOf(record) ? <span className="ml-1 text-xs font-normal text-on-surface-variant">v{versionOf(record)}</span> : null}
                        </div>
                        {record.document_number && <div className="mt-1 text-xs text-on-surface font-mono">{record.document_number}</div>}
                        <div className="mt-1 text-[11px] text-on-surface-variant font-mono break-all">{item.fullId ? String(item.fullId) : ''}</div>
                        {(details.oldStatus || details.newStatus) && (
                          <div className="mt-1 text-xs text-on-surface-variant">{String(details.oldStatus || '—')} → {String(details.newStatus || '—')}</div>
                        )}
                      </td>
                      <td className="px-4 py-4 align-top text-sm text-on-surface font-mono">{record.ip_address || '—'}</td>
                      <td className="px-4 py-4 align-top text-sm text-on-surface">
                        <div className="mb-2">
                          <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-bold tracking-wider border ${statusBadge.color}`}>
                            {statusBadge.label}
                          </span>
                        </div>
                        {SPECIFIC_LIFECYCLE_ACTIONS[String(record.action_type || '').toUpperCase()] && (record.before_status || record.after_status) && (
                          <div className="mb-2 text-xs text-on-surface">
                            {lifecycleStatusDisplay(record.before_status)} → {lifecycleStatusDisplay(record.after_status)}
                          </div>
                        )}
                        {extraKeys.length > 0 && (
                          <div className="mt-2 space-y-1 text-xs text-on-surface-variant">
                            {extraKeys.slice(0, 3).map((key) => (
                              <div key={key}>
                                <span className="font-semibold text-on-surface">{friendlyKey(key)}:</span> {String(details[key])}
                              </div>
                            ))}
                            {extraKeys.length > 3 && <div>+{extraKeys.length - 3} more...</div>}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </MainLayout>
  );
};

export default AuditTrailPage;

import apiClient from './apiClient';

export type ReportedAuditAction = 'COPY' | 'PRINTED' | 'DOWNLOADED_PDF' | 'ACCESS';

const lastSent = new Map<string, number>();

/**
 * Tells the server about something only the browser sees (copying, printing, saving a PDF, opening a document) so it
 * appears in the Audit Trail. Fire and forget: a failure never disturbs the user. The same action on the same
 * document is sent at most once every 10 seconds (copy / print can fire several times in a row).
 */
export const reportAuditEvent = (actionType: ReportedAuditAction, documentId?: string | number | null) => {
  const key = `${actionType}:${documentId || ''}`;
  const now = Date.now();
  if (now - (lastSent.get(key) || 0) < 10000) return;
  lastSent.set(key, now);
  apiClient
    .post('/api/audit/event', { actionType, documentId: documentId ? String(documentId) : undefined })
    .catch(() => undefined);
};

/**
 * Central audit logger: records who did what into the `audittrail` table.
 * Sensitive fields are stripped and huge content is shortened before anything is stored.
 * Works with the pool or with a transaction connection.
 */
import crypto from "crypto";
import type { Request } from "express";
import type { DatabaseExecutor } from "../types/databasePool";
import type { UserRow } from "../types/databaseRows";

// Keys (lowercased, letters and digits only) whose values must never be written to the audit trail.
const BANNED_SENSITIVE_KEYS = new Set([
  'password',
  'password_hash',
  'passwordhash',
  'newpassword',
  'currentpassword',
  'oldpassword',
  'confirmpassword',
  'token',
  'accesstoken',
  'refreshtoken',
  'rawrefreshtoken',
  'tokenhash',
  'secret',
  'access_secret',
  'jwt_secret',
  'encryption_key',
  'apikey',
  'authorization'
]);

/**
 * Deeply sanitizes an object or value, stripping sensitive security fields
 * and capping oversized content blocks.
 */
export function sanitizeAuditDetails(data: unknown, depth = 0): unknown {
  if (data === null || data === undefined) {
    return null;
  }

  if (depth > 5) {
    return '[MAX_DEPTH_REACHED]';
  }

  if (typeof data === 'string') {
    // If it's a string, verify if it's JSON or large content
    if (data.length > 4000) {
      return data.slice(0, 500) + `... [TRUNCATED ${data.length} bytes]`;
    }
    try {
      const parsed = JSON.parse(data);
      if (typeof parsed === 'object' && parsed !== null) {
        return sanitizeAuditDetails(parsed, depth + 1);
      }
    } catch (_) {
      // Plain string
    }
    return data;
  }

  if (Array.isArray(data)) {
    if (data.length > 50) {
      return data.slice(0, 50).map(item => sanitizeAuditDetails(item, depth + 1)).concat(`[... +${data.length - 50} more items]`);
    }
    return data.map(item => sanitizeAuditDetails(item, depth + 1));
  }

  if (typeof data === 'object') {
    const cleaned: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(data as Record<string, unknown>)) {
      const lowerKey = key.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (BANNED_SENSITIVE_KEYS.has(lowerKey)) {
        cleaned[key] = '[REDACTED]';
        continue;
      }

      // Check for large HTML / editor content payload
      if ((key === 'content' || key === 'elements' || key === 'html' || key === 'document') && typeof val === 'string' && val.length > 500) {
        cleaned[key] = `[CONTENT_METADATA: length=${val.length} chars]`;
        continue;
      }

      cleaned[key] = sanitizeAuditDetails(val, depth + 1);
    }
    return cleaned;
  }

  return data;
}

/**
 * Ensures any details input is serialized into valid, safe JSON string
 */
export function serializeAuditDetails(details: unknown): string {
  if (details === null || details === undefined) {
    return JSON.stringify({});
  }

  let sanitized: unknown;
  if (typeof details === 'string') {
    try {
      const parsed = JSON.parse(details);
      sanitized = sanitizeAuditDetails(parsed);
    } catch (_) {
      sanitized = { message: sanitizeAuditDetails(details) };
    }
  } else if (typeof details === 'object') {
    sanitized = sanitizeAuditDetails(details);
  } else {
    sanitized = { value: details };
  }

  try {
    return JSON.stringify(sanitized);
  } catch (err) {
    return JSON.stringify({ error: 'Serialization failure', fallback: String(sanitized) });
  }
}

/** Server timestamp truncated to minute precision (no seconds, server time only — client timestamps are never used). */
export function auditTimestampUtcMinute(now: Date = new Date()): Date {
  const minute = new Date(now);
  minute.setSeconds(0, 0);
  return minute;
}

/** Everything that can be passed to logAuditEvent. Only orgId (or req) and actionType are really needed. */
export interface AuditEvent {
  /** Route params arrive as strings, so a numeric string is accepted too. */
  orgId?: number | string | null;
  userId?: number | string | null;
  userEmail?: string | null;
  userName?: string | null;
  actionType: string;
  resourceType?: string;
  resourceId?: string | number | null;
  documentId?: string | number | null;
  /** Old -> new status (e.g. Approved -> Published). Auto-filled for status routes when omitted. */
  beforeStatus?: string | null;
  afterStatus?: string | null;
  /** Old -> new value (e.g. Title: Old -> New). */
  beforeValue?: string | null;
  afterValue?: string | null;
  /** "Document" | "Template". Defaults from resourceType; recordId defaults from resourceId/documentId. */
  recordType?: string | null;
  recordId?: string | number | null;
  /** Frozen at action time. When omitted, the logger reads the CURRENT title/version (== action-time value). */
  recordTitle?: string | null;
  recordVersion?: string | number | null;
  details?: unknown;
  ipAddress?: string | null;
  userAgent?: string | null;
  status?: "success" | "failure" | "denied";
  /** When given, ip, user agent and user info are read from the request. */
  req?: Request | null;
}

/**
 * Log an audit event.
 *
 * Every row freezes actor + record snapshots AT ACTION TIME (never joins at read
 * time). Pass a transaction connection whenever the caller has one so the audit
 * row commits/rolls back with the action.
 *
 * @param dbOrConnection - database pool or transaction connection
 * @param event - The audit event payload
 * @param throwOnError - Whether to throw on error (default true: a failed audit
 * must fail the action; pass false only for fire-and-forget logging after the
 * response is already sent)
 */
export async function logAuditEvent(dbOrConnection: DatabaseExecutor, {
  orgId,
  userId = null,
  userEmail = null,
  userName = null,
  actionType,
  resourceType = 'document',
  resourceId = null,
  documentId = null,
  beforeStatus = null,
  afterStatus = null,
  beforeValue = null,
  afterValue = null,
  recordType = null,
  recordId = null,
  recordTitle = null,
  recordVersion = null,
  details = {},
  ipAddress = null,
  userAgent = null,
  status = 'success',
  req = null
}: AuditEvent, throwOnError = true): Promise<void> {
  try {
    if (!dbOrConnection) {
      throw new Error('Database pool or connection required for audit logging');
    }

    if (!orgId) {
      // If orgId not directly passed, attempt extraction from req if available
      orgId = req?.user?.organization_id || req?.user?.orgId || 1;
    }

    if (!actionType) {
      throw new Error('actionType is required for audit logging');
    }

    // Extract request-level context if req object was provided
    let finalIp: string | null | undefined = ipAddress;
    let finalUserAgent: string | null | undefined = userAgent;

    if (req) {
      if (!finalIp) {
        finalIp = (req.headers?.['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() || req.ip || req.socket?.remoteAddress || null;
      }
      if (!finalUserAgent) {
        finalUserAgent = req.headers?.['user-agent'] || null;
      }
      if (userId == null && req.user) {
        userId = req.user.userId || req.user.id || null;
      }
      if (!userEmail && req.user?.email) {
        userEmail = req.user.email;
      }
      if (!userName && (req.user?.first_name || req.user?.name)) {
        userName = req.user.name || `${req.user.first_name || ''} ${req.user.last_name || ''}`.trim();
      }
    }

    // Auto-enrich user email and name from database if still missing and userId is available
    if (userId && (!userEmail || !userName)) {
      try {
        const [uRows] = await dbOrConnection.execute<Pick<UserRow, 'email' | 'first_name' | 'last_name'>[]>(
          'SELECT email, first_name, last_name FROM users WHERE id = ? LIMIT 1',
          [userId]
        );
        if (uRows && uRows.length > 0) {
          if (!userEmail) userEmail = uRows[0].email;
          if (!userName) userName = `${uRows[0].first_name || ''} ${uRows[0].last_name || ''}`.trim() || null;
        }
      } catch (_) {
        // Non-blocking fallback
      }
    }

    // The user's role at the time of the action (kept on the row, so a later role change does not rewrite history).
    let userRole: string | null = null;
    let actorEmpId: string | null = null;
    if (userId) {
      try {
        const [roleRows] = await dbOrConnection.execute<{ name: string }[]>(
          `SELECT r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id
            WHERE ur.user_id = ? AND (ur.expires_at IS NULL OR ur.expires_at > NOW())
            ORDER BY r.is_system DESC, r.name LIMIT 1`,
          [userId]
        );
        userRole = roleRows?.[0]?.name || null;
      } catch (_) {
        // Non-blocking: the row is still written without a role
      }
      // Employee ID frozen at action time (a later change must not rewrite history).
      try {
        const [empRows] = await dbOrConnection.execute<{ employee_number: string | null }[]>(
          'SELECT employee_number FROM users WHERE id = ? LIMIT 1',
          [userId]
        );
        actorEmpId = empRows?.[0]?.employee_number || null;
      } catch (_) {
        // Non-blocking
      }
    }

    // Ensure resourceId and documentId are aligned
    let finalDocId: string | number | null | undefined = documentId;
    let finalResourceId: string | number | null | undefined = resourceId;

    if (!finalResourceId && finalDocId) {
      finalResourceId = String(finalDocId);
    } else if (finalResourceId && !finalDocId && resourceType === 'document') {
      finalDocId = String(finalResourceId);
    }

    // Record identity: Document | Template (+ id). Defaults from resourceType/resourceId.
    const lowerResourceType = String(resourceType || 'document').toLowerCase();
    let finalRecordType: string | null = recordType;
    if (!finalRecordType) {
      finalRecordType = lowerResourceType === 'document' ? 'Document' : lowerResourceType === 'template' ? 'Template' : null;
    }
    let finalRecordId: string | null = recordId != null ? String(recordId) : null;
    if (!finalRecordId && finalRecordType) {
      finalRecordId = finalResourceId ? String(finalResourceId) : finalDocId ? String(finalDocId) : null;
    }

    // Record snapshots frozen at action time: use caller values, else read CURRENT
    // title/version (== action-time value, since this runs inside/just after the action).
    let finalRecordTitle: string | null = recordTitle != null ? String(recordTitle) : null;
    let finalRecordVersion: string | null = recordVersion != null ? String(recordVersion) : null;
    if (finalRecordId && finalRecordType && (finalRecordTitle == null || finalRecordVersion == null)) {
      try {
        if (finalRecordType === 'Document') {
          const [dRows] = await dbOrConnection.execute<{ title: string; version: number | string | null }[]>(
            'SELECT title, version FROM documents WHERE document_id = ? LIMIT 1',
            [finalRecordId]
          );
          if (dRows?.[0]) {
            if (finalRecordTitle == null) finalRecordTitle = dRows[0].title ?? null;
            if (finalRecordVersion == null && dRows[0].version != null) finalRecordVersion = String(dRows[0].version);
          }
        } else if (finalRecordType === 'Template') {
          const [tRows] = await dbOrConnection.execute<{ name: string; version: number | string | null }[]>(
            'SELECT name, version FROM templates WHERE id = ? LIMIT 1',
            [finalRecordId]
          );
          if (tRows?.[0]) {
            if (finalRecordTitle == null) finalRecordTitle = tRows[0].name ?? null;
            if (finalRecordVersion == null && tRows[0].version != null) finalRecordVersion = String(tRows[0].version);
          }
        }
      } catch (_) {
        // Non-blocking: the row is still written without record snapshots
      }
    }

    const safeDetailsJson = serializeAuditDetails(details);
    const normalizedAction = String(actionType).toUpperCase();

    // Hash-chain: the new row links to the previous row's current_hash.
    // A failure here throws and fails the whole operation (never a hash-less row).
    const [prevRows] = await dbOrConnection.execute<{ current_hash: string | null }[]>(
      'SELECT current_hash FROM audittrail ORDER BY id DESC LIMIT 1',
      []
    );
    const prevHash: string = prevRows?.[0]?.current_hash || 'GENESIS';

    // UTC, minute precision, no seconds — the same instant stored in timestamp_utc.
    const timestampMinute = auditTimestampUtcMinute();
    const timestampUtcMinute = timestampMinute.toISOString().slice(0, 16) + 'Z';

    const currentHash = crypto.createHash('sha256').update(
      [
        timestampUtcMinute,
        userId ? String(Number(userId)) : '',
        normalizedAction,
        finalRecordTitle ?? '',
        finalRecordVersion ?? '',
        userEmail ?? '',
        actorEmpId ?? '',
        prevHash
      ].join('|'),
      'utf8'
    ).digest('hex');

    const query = `
      INSERT INTO audittrail
      (organization_id, user_id, user_email, user_name, user_role, action_type, resource_type, resource_id, document_id, details, created_at, ip_address, user_agent, status,
       timestamp_utc, actor_user_id, actor_full_name_snapshot, actor_email_snapshot, actor_emp_id_snapshot,
       action, before_status, after_status, before_value, after_value,
       record_type, record_id, record_title_snapshot, record_version_snapshot,
       prev_hash, current_hash)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?, ?, ?,
       ?, ?, ?, ?, ?,
       ?, ?, ?, ?, ?,
       ?, ?, ?, ?,
       ?, ?)
    `;

    const params = [
      orgId,
      userId ? Number(userId) : null,
      userEmail || null,
      userName || null,
      userRole,
      normalizedAction,
      lowerResourceType,
      finalResourceId ? String(finalResourceId) : null,
      finalDocId ? String(finalDocId) : null,
      safeDetailsJson,
      finalIp ? String(finalIp).slice(0, 45) : null,
      finalUserAgent ? String(finalUserAgent).slice(0, 500) : null,
      status || 'success',
      timestampMinute,
      userId ? Number(userId) : null,
      userName || null,
      userEmail || null,
      actorEmpId,
      normalizedAction,
      beforeStatus || null,
      afterStatus || null,
      beforeValue || null,
      afterValue || null,
      finalRecordType,
      finalRecordId,
      finalRecordTitle,
      finalRecordVersion,
      prevHash,
      currentHash
    ];

    await dbOrConnection.execute(query, params);
  } catch (err) {
    console.error(`🚨 [AuditLogger] Failed to record audit event [${actionType}]:`, (err as Error).message);
    if (throwOnError) {
      throw err;
    }
  }
}

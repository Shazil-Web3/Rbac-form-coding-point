/**
 * Audit events that come from the HTTP layer instead of a single route:
 *  - POST /api/audit/event: the browser reports Copy, Printed, Downloaded PDF and Access (opening a document).
 *  - permissionDeniedAudit: every 403 answered to a signed-in user is written as PERMISSION_DENIED.
 */
import type { Express, NextFunction, Request, RequestHandler, Response } from "express";
import type { DatabaseExecutor } from "../types/databasePool";
import { CLIENT_REPORTED_ACTIONS, type ClientAuditAction } from "./auditClientActions";
import type { AuditEvent } from "./auditEventLogger";

type LogFn = (db: DatabaseExecutor, event: AuditEvent, throwOnError?: boolean) => Promise<void>;

// 403s on these paths are not "permission denied" events (login has its own LOGIN_FAILED, the audit calls would loop).
const IGNORED_DENIED_PATHS = ["/api/users/login", "/api/audit/event", "/api/logs", "/api/summary"];

export function permissionDeniedAudit(pool: DatabaseExecutor, logAuditEvent: LogFn): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    // A denied row must exist BEFORE the 403 leaves the server (not on "finish"):
    // res.send / res.json are wrapped so the audit insert (with one retry) completes
    // first. A failed audit is logged loudly and never silently dropped; the 403 itself
    // still goes out, since the denial already happened.
    let denyLogged = false;
    async function ensureDeniedLogged(): Promise<void> {
      if (denyLogged || res.statusCode !== 403 || !req.user) return;
      denyLogged = true;
      const path = req.originalUrl.split("?")[0];
      if (IGNORED_DENIED_PATHS.some((ignored) => path.startsWith(ignored))) return;
      const documentId = req.params?.documentId || (path.includes("/documents/") ? req.params?.id : undefined);
      const event: AuditEvent = {
        orgId: req.user.organization_id || req.user.orgId || 1,
        userId: req.user.userId || req.user.id,
        actionType: "PERMISSION_DENIED",
        resourceType: documentId ? "document" : "system",
        resourceId: documentId || null,
        documentId: documentId || null,
        details: { method: req.method, path },
        status: "denied",
        req,
      };
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          await logAuditEvent(pool, event, true);
          return;
        } catch (err) {
          console.error(`[audit] PERMISSION_DENIED insert failed (attempt ${attempt}/2):`, (err as Error).message);
        }
      }
      console.error(`[audit] PERMISSION_DENIED NOT RECORDED after retry: ${req.method} ${path}`);
    }
    const originalSend = res.send.bind(res);
    const originalJson = res.json.bind(res);
    (res as any).send = async function (body?: any) {
      await ensureDeniedLogged();
      return originalSend(body);
    };
    (res as any).json = async function (body?: any) {
      await ensureDeniedLogged();
      return originalJson(body);
    };
    next();
  };
}

export function registerAuditEventRoutes({ app, pool, authenticateToken, logAuditEvent }: {
  app: Express;
  pool: DatabaseExecutor;
  authenticateToken: RequestHandler;
  logAuditEvent: LogFn;
}): void {
  app.post("/api/audit/event", authenticateToken, async (req: Request, res: Response) => {
    try {
      const actionType = String(req.body?.actionType || "").toUpperCase() as ClientAuditAction;
      if (!CLIENT_REPORTED_ACTIONS.includes(actionType)) {
        return res.status(400).json({ success: false, error: "Unsupported audit action" });
      }
      const orgId = req.user!.organization_id || req.user!.orgId;
      const documentId = req.body?.documentId ? String(req.body.documentId) : null;
      let details: Record<string, unknown> = {};
      if (documentId) {
        // Only documents of the user's own organization can be written to the trail.
        const [rows] = await pool.execute<{ title: string; document_number: string | null; version: number | string | null }[]>(
          "SELECT title, document_number, version FROM documents WHERE document_id = ? AND organization_id = ?",
          [documentId, orgId]
        );
        if (!rows?.length) return res.status(404).json({ success: false, error: "Document not found" });
        details = { title: rows[0].title, version: rows[0].version ?? null, ...(rows[0].document_number ? { documentNumber: rows[0].document_number } : {}) };
      }
      await logAuditEvent(pool, {
        orgId,
        userId: req.user!.userId || req.user!.id,
        actionType,
        resourceType: documentId ? "document" : "system",
        resourceId: documentId,
        documentId,
        details,
        req,
      });
      res.json({ success: true });
    } catch (error) {
      console.error("audit event error:", error);
      res.status(500).json({ success: false, error: "Failed to record audit event" });
    }
  });
}

import assert from "node:assert/strict";
import test from "node:test";
import http from "node:http";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import jwt from "jsonwebtoken";
import rbacDefaultTemplate from "../rbac/rbac-default-template.json";
import databasePool from "../config/databasePool";
import { authenticateToken } from "../middleware/authenticateToken";
import { registerCoreDocumentRoutes } from "../documents/documentRoutes";
import { registerDocumentWorkflowRoutes } from "../documents/documentWorkflowRoutes";
import { registerCoreTemplateRoutes } from "../templates/templateRoutes";
import { registerTemplateWorkflowRoutes } from "../templates/templateWorkflowRoutes";
import { registerOrgRoutes } from "../auth/organizationRoutes";
import { registerTaskRoutes } from "../auth/taskRoutes";
import { registerRelatedDocumentsRoutes } from "../documents/relatedDocumentsRoutes";

const ACCESS_SECRET = (process.env.ACCESS_SECRET = process.env.ACCESS_SECRET || "test-access-secret");

type FakeUser = {
  id: number;
  email: string;
  role: string;
  roleKey: string;
  department: string;
  organization_id: number;
  status: string;
  token_version: number;
  first_name: string;
  last_name: string;
  temp_view_document_id: string | null;
  temp_view_expires_at: string | null;
  consultant_document_id: string | null;
};

type FakeDoc = {
  document_id: string;
  organization_id: number;
  title: string;
  status: string;
  version: number;
  current_revision: string;
  revision_parent_id: string | null;
  created_by: number;
  department: string;
  document_number: string;
  content: string;
  elements: string;
  approvers: string;
  required_approvers: string;
  notes: string;
  impact: string | null;
  progress_value: number;
  template_id: string | null;
  due_date: string | null;
  updated_at: string;
  created_at: string;
};

type FakeTemplate = {
  id: string;
  organization_id: number;
  name: string;
  description: string;
  status: string;
  version: number;
  revision_parent_id: string | null;
  created_by: number;
  category_id: number | null;
  content: string;
  comments: string;
  notes: string;
  template_approvers: string;
  required_approvers: string;
  template_structure: string;
  updated_at: string;
  created_at: string;
};

function makeState() {
  const futureExpiry = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const pastExpiry = new Date(Date.now() - 60 * 60 * 1000).toISOString();

  const users: FakeUser[] = [
    { id: 1, email: "admin@org1.com", role: "admin", roleKey: "org_admin", department: "QA", organization_id: 1, status: "active", token_version: 1, first_name: "Org", last_name: "Admin", temp_view_document_id: null, temp_view_expires_at: null, consultant_document_id: null },
    { id: 2, email: "author@org1.com", role: "author", roleKey: "author", department: "Engineering", organization_id: 1, status: "active", token_version: 1, first_name: "Doc", last_name: "Author", temp_view_document_id: null, temp_view_expires_at: null, consultant_document_id: null },
    { id: 3, email: "rev.same@org1.com", role: "reviewer", roleKey: "review_approval", department: "Engineering", organization_id: 1, status: "active", token_version: 1, first_name: "Same", last_name: "Reviewer", temp_view_document_id: null, temp_view_expires_at: null, consultant_document_id: null },
    { id: 4, email: "rev.other@org1.com", role: "reviewer", roleKey: "review_approval", department: "Finance", organization_id: 1, status: "active", token_version: 1, first_name: "Other", last_name: "Reviewer", temp_view_document_id: null, temp_view_expires_at: null, consultant_document_id: null },
    { id: 5, email: "auditor@org1.com", role: "viewer", roleKey: "temporary_view", department: "External", organization_id: 1, status: "active", token_version: 1, first_name: "Ext", last_name: "Auditor", temp_view_document_id: "doc-pub-a", temp_view_expires_at: futureExpiry, consultant_document_id: null },
    { id: 6, email: "auditor.exp@org1.com", role: "viewer", roleKey: "temporary_view", department: "External", organization_id: 1, status: "active", token_version: 1, first_name: "Exp", last_name: "Auditor", temp_view_document_id: "doc-pub-a", temp_view_expires_at: pastExpiry, consultant_document_id: null },
    { id: 7, email: "consultant@org1.com", role: "viewer", roleKey: "consultant", department: "External", organization_id: 1, status: "active", token_version: 1, first_name: "Ext", last_name: "Consultant", temp_view_document_id: null, temp_view_expires_at: null, consultant_document_id: "doc-rev-x" },
    { id: 8, email: "student@org1.com", role: "viewer", roleKey: "student", department: "Training", organization_id: 1, status: "active", token_version: 1, first_name: "Stu", last_name: "Dent", temp_view_document_id: null, temp_view_expires_at: null, consultant_document_id: null },
    { id: 9, email: "view@org1.com", role: "viewer", roleKey: "view_only", department: "Engineering", organization_id: 1, status: "active", token_version: 1, first_name: "Read", last_name: "Only", temp_view_document_id: null, temp_view_expires_at: null, consultant_document_id: null },
    { id: 10, email: "author2@org1.com", role: "author", roleKey: "author", department: "Engineering", organization_id: 1, status: "active", token_version: 1, first_name: "Other", last_name: "Author", temp_view_document_id: null, temp_view_expires_at: null, consultant_document_id: null },
  ];

  const now = new Date().toISOString();
  const docs: FakeDoc[] = [
    {
      document_id: "doc-pub-a",
      organization_id: 1,
      title: "Published Doc A",
      status: "published",
      version: 1,
      current_revision: "1.0",
      revision_parent_id: null,
      created_by: 2,
      department: "Engineering",
      document_number: "DOC-001",
      content: JSON.stringify({ content: "<p>Published content</p>", comments: [], suggestions: [] }),
      elements: JSON.stringify({ headerHTML: "", footerHTML: "" }),
      approvers: JSON.stringify({
        reviewers: [{ userId: 3, id: 3, email: "rev.same@org1.com", department: "Engineering", status: "Reviewed" }],
        approvers: [{ userId: 3, id: 3, email: "rev.same@org1.com", department: "Engineering", status: "Approved" }],
      }),
      required_approvers: "[]",
      notes: "",
      impact: null,
      progress_value: 100,
      template_id: null,
      due_date: null,
      updated_at: now,
      created_at: now,
    },
    {
      document_id: "doc-pub-b",
      organization_id: 1,
      title: "Published Doc B (Unbound)",
      status: "published",
      version: 1,
      current_revision: "1.0",
      revision_parent_id: null,
      created_by: 2,
      department: "Engineering",
      document_number: "DOC-002",
      content: JSON.stringify({ content: "<p>Unbound pub</p>", comments: [], suggestions: [] }),
      elements: JSON.stringify({ headerHTML: "", footerHTML: "" }),
      approvers: JSON.stringify({ reviewers: [], approvers: [] }),
      required_approvers: "[]",
      notes: "",
      impact: null,
      progress_value: 100,
      template_id: null,
      due_date: null,
      updated_at: now,
      created_at: now,
    },
    {
      document_id: "doc-draft",
      organization_id: 1,
      title: "Draft Doc",
      status: "draft",
      version: 1,
      current_revision: "1.0",
      revision_parent_id: null,
      created_by: 2,
      department: "Engineering",
      document_number: "DOC-003",
      content: JSON.stringify({ content: "<p>Draft</p>", comments: [], suggestions: [] }),
      elements: JSON.stringify({}),
      approvers: JSON.stringify({
        reviewers: [
          { userId: 3, id: 3, email: "rev.same@org1.com", department: "Engineering", status: "pending" },
          { userId: 4, id: 4, email: "rev.other@org1.com", department: "Finance", status: "pending" },
        ],
        approvers: [{ userId: 2, id: 2, email: "author@org1.com", department: "Engineering", status: "pending" }],
      }),
      required_approvers: "[]",
      notes: "",
      impact: null,
      progress_value: 0,
      template_id: null,
      due_date: null,
      updated_at: now,
      created_at: now,
    },
    {
      document_id: "doc-rev-x",
      organization_id: 1,
      title: "In Progress Doc X",
      status: "pending_review",
      version: 1,
      current_revision: "1.0",
      revision_parent_id: null,
      created_by: 2,
      department: "Engineering",
      document_number: "DOC-004",
      content: JSON.stringify({ content: "<p>In review X</p>", comments: [], suggestions: [] }),
      elements: JSON.stringify({}),
      approvers: JSON.stringify({
        reviewers: [
          { userId: 7, id: 7, email: "consultant@org1.com", department: "External", status: "pending" },
          { userId: 3, id: 3, email: "rev.same@org1.com", department: "Engineering", status: "pending" },
        ],
        approvers: [],
      }),
      required_approvers: "[]",
      notes: "",
      impact: null,
      progress_value: 25,
      template_id: null,
      due_date: null,
      updated_at: now,
      created_at: now,
    },
    {
      document_id: "doc-app-sole",
      organization_id: 1,
      title: "Pending Approval Sole Author",
      status: "pending_approval",
      version: 1,
      current_revision: "1.0",
      revision_parent_id: null,
      created_by: 2,
      department: "Engineering",
      document_number: "DOC-005",
      content: JSON.stringify({ content: "<p>Approval</p>", comments: [], suggestions: [] }),
      elements: JSON.stringify({}),
      approvers: JSON.stringify({
        reviewers: [],
        approvers: [{ userId: 2, id: 2, email: "author@org1.com", department: "Engineering", status: "pending" }],
      }),
      required_approvers: "[]",
      notes: "",
      impact: null,
      progress_value: 75,
      template_id: null,
      due_date: null,
      updated_at: now,
      created_at: now,
    },
    {
      document_id: "doc-approved",
      organization_id: 1,
      title: "Approved Doc",
      status: "approved",
      version: 1,
      current_revision: "1.0",
      revision_parent_id: null,
      created_by: 2,
      department: "Engineering",
      document_number: "DOC-006",
      content: JSON.stringify({ content: "<p>Approved</p>", comments: [], suggestions: [] }),
      elements: JSON.stringify({}),
      approvers: JSON.stringify({ reviewers: [], approvers: [] }),
      required_approvers: "[]",
      notes: "",
      impact: null,
      progress_value: 90,
      template_id: null,
      due_date: null,
      updated_at: now,
      created_at: now,
    },
  ];

  const templates: FakeTemplate[] = [
    {
      id: "tpl-pub-1",
      organization_id: 1,
      name: "Published Template 1",
      description: "Desc",
      status: "published",
      version: 1,
      revision_parent_id: null,
      created_by: 2,
      category_id: 10,
      content: JSON.stringify({ content: "<p>T1</p>" }),
      comments: JSON.stringify({ content: "<p>T1</p>" }),
      notes: "",
      template_approvers: JSON.stringify({
        reviewers: [{ userId: 3, id: 3, email: "rev.same@org1.com", status: "pending" }],
        approvers: [{ userId: 2, id: 2, email: "author@org1.com", status: "pending" }],
      }),
      required_approvers: "[]",
      template_structure: "{}",
      updated_at: now,
      created_at: now,
    },
    {
      id: "tpl-app-sole",
      organization_id: 1,
      name: "Template Sole Approval",
      description: "Desc",
      status: "pending_approval",
      version: 1,
      revision_parent_id: null,
      created_by: 2,
      category_id: 10,
      content: JSON.stringify({ content: "<p>TSole</p>" }),
      comments: JSON.stringify({ content: "<p>TSole</p>" }),
      notes: "",
      template_approvers: JSON.stringify({
        reviewers: [],
        approvers: [{ userId: 2, id: 2, email: "author@org1.com", status: "pending" }],
      }),
      required_approvers: "[]",
      template_structure: "{}",
      updated_at: now,
      created_at: now,
    },
    {
      id: "tpl-draft",
      organization_id: 1,
      name: "Draft Template",
      description: "Desc",
      status: "draft",
      version: 1,
      revision_parent_id: null,
      created_by: 2,
      category_id: 10,
      content: JSON.stringify({ content: "<p>TDraft</p>" }),
      comments: JSON.stringify({ content: "<p>TDraft</p>" }),
      notes: "",
      template_approvers: JSON.stringify({
        reviewers: [{ userId: 3, id: 3, email: "rev.same@org1.com", status: "pending" }],
        approvers: [],
      }),
      required_approvers: "[]",
      template_structure: "{}",
      updated_at: now,
      created_at: now,
    },
    {
      id: "tpl-draft-admin",
      organization_id: 1,
      name: "Admin Draft Template",
      description: "Desc",
      status: "draft",
      version: 1,
      revision_parent_id: null,
      created_by: 1,
      category_id: 10,
      content: JSON.stringify({ content: "<p>TDraftAdmin</p>" }),
      comments: JSON.stringify({ content: "<p>TDraftAdmin</p>" }),
      notes: "",
      template_approvers: JSON.stringify({ reviewers: [], approvers: [] }),
      required_approvers: "[]",
      template_structure: "{}",
      updated_at: now,
      created_at: now,
    },
  ];

  const categories = [
    { category_id: 10, organization_id: 1, category_name: "Legal", category_prefix: "LEG", folder_path: "/Legal", parent_category_id: null },
    { category_id: 11, organization_id: 1, category_name: "HR", category_prefix: "HR", folder_path: "/HR", parent_category_id: null },
  ];

  const auditRows = [
    {
      id: 1,
      organization_id: 1,
      user_id: 2,
      user_role: "author",
      action_type: "DOCUMENT_CREATED",
      document_id: "doc-pub-a",
      details: JSON.stringify({ title: "Published Doc A", version: 1 }),
      created_at: now,
      timestamp_utc: now,
      action: "DOCUMENT_CREATED",
      before_status: null,
      after_status: "draft",
      before_value: null,
      after_value: null,
      record_title_snapshot: "Published Doc A",
      record_version_snapshot: 1,
      actor_emp_id_snapshot: "E-2",
      employee_number: "E-2",
      user_name: "Doc Author",
    },
  ];

  return { users, docs, templates, categories, auditRows };
}

function installFakePool(state: ReturnType<typeof makeState>) {
  const handleSql = async (sqlRaw: string, params: any[] = []): Promise<any[]> => {
    const sql = sqlRaw.replace(/\s+/g, " ").trim();

    if (/FROM users\b/i.test(sql) && /WHERE\s+(u\.)?id\s*=/i.test(sql)) {
      const u = state.users.find((x) => String(x.id) === String(params[0]));
      return u ? [{ ...u, access_expires_at: u.temp_view_expires_at }] : [];
    }
    if (/FROM user_roles ur JOIN roles r/i.test(sql) && !/COUNT\(\*\)/i.test(sql)) {
      const u = state.users.find((x) => String(x.id) === String(params[0]));
      if (!u) return [];
      const rolePerms = rbacDefaultTemplate.permissionsByRole as Record<string, string[]>;
      const perms = rolePerms[u.roleKey] || [];
      const grantExpires = u.roleKey === "temporary_view" ? u.temp_view_expires_at : null;
      if (grantExpires && new Date(grantExpires).getTime() <= Date.now()) return [];
      if (perms.length === 0) return [{ role_key: u.roleKey, name: u.roleKey, permission_key: null, expires_at: grantExpires }];
      return perms.map((p: string) => ({ role_key: u.roleKey, name: u.roleKey, permission_key: p, expires_at: grantExpires }));
    }
    if (/SELECT COUNT\(\*\) AS n FROM user_roles ur/i.test(sql)) {
      return [{ n: 0 }];
    }
    if (/FROM user_scoped_documents/i.test(sql)) {
      return [];
    }
    if (/SELECT COUNT\(\*\) AS n FROM user_roles ur JOIN roles r ON r\.id = ur\.role_id WHERE/i.test(sql)) {
      return [{ n: 0 }];
    }
    if (/SELECT name FROM roles WHERE role_key =/i.test(sql)) {
      return [{ name: params[0] }];
    }
    if (/SELECT organization_id FROM users WHERE id =/i.test(sql)) {
      const u = state.users.find((x) => String(x.id) === String(params[0]));
      return u ? [u] : [];
    }
    if (/SELECT category_id, organization_id, category_name/i.test(sql)) {
      return state.categories.filter((c) => String(c.organization_id) === String(params[0]));
    }
    if (/FROM documents\b/i.test(sql) && /WHERE\s+(d\.)?document_id\s*=/i.test(sql)) {
      const targetDocId = /dp\.user_id\s*=/i.test(sql) ? params[1] : params[0];
      const doc = state.docs.find((d) => String(d.document_id) === String(targetDocId));
      if (!doc) return [];
      if (/WHERE\s+(d\.)?document_id\s*=\s*\?\s+AND\s+(d\.)?organization_id\s*=/i.test(sql) && String(doc.organization_id) !== String(params[1])) return [];
      return [doc];
    }
    if (/FROM documents WHERE revision_parent_id =/i.test(sql)) {
      return state.docs.filter((d) => d.revision_parent_id === params[0]);
    }
    if (/FROM documentpermissions/i.test(sql)) {
      return [];
    }
    if (/FROM document_related/i.test(sql) || /FROM item_references/i.test(sql)) {
      return [];
    }
    if (/FROM audittrail/i.test(sql)) {
      return state.auditRows.filter((r) => String(r.document_id) === String(params[1] ?? params[0]));
    }
    if (/INSERT INTO documents/i.test(sql)) {
      const [docId, orgId, title, templateId, content, elements, notes, status, version, currentRevision, revParentId, createdBy, approvers, requiredApprovers, docNumber] = params;
      state.docs.push({
        document_id: String(docId),
        organization_id: Number(orgId),
        title: String(title),
        template_id: templateId ? String(templateId) : null,
        content: String(content || "{}"),
        elements: String(elements || "{}"),
        notes: String(notes || ""),
        status: String(status || "draft"),
        version: Number(version || 1),
        current_revision: String(currentRevision || "1.0"),
        revision_parent_id: revParentId ? String(revParentId) : null,
        created_by: Number(createdBy),
        approvers: String(approvers || "{}"),
        required_approvers: String(requiredApprovers || "[]"),
        department: "Engineering",
        document_number: String(docNumber || "DOC-NEW"),
        impact: null,
        progress_value: 0,
        due_date: null,
        updated_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      });
      return [{ insertId: state.docs.length }];
    }
    if (/UPDATE documents SET status = 'archived'/i.test(sql) || /UPDATE documents SET status = "archived"/i.test(sql)) {
      const d = state.docs.find((x) => String(x.document_id) === String(params[0]));
      if (d) d.status = "archived";
      return [{ affectedRows: d ? 1 : 0 }];
    }
    if (/UPDATE documents SET/i.test(sql)) {
      const targetId = params[params.length - 1];
      const d = state.docs.find((x) => String(x.document_id) === String(targetId));
      if (d && /approvers = \?, status = \?/i.test(sql)) {
        d.approvers = params[0];
        d.status = params[1];
      }
      return [{ affectedRows: d ? 1 : 0 }];
    }
    if (/FROM templates.*WHERE.*id =/i.test(sql) || /FROM templates WHERE id =/i.test(sql)) {
      const tpl = state.templates.find((t) => String(t.id) === String(params[0]));
      return tpl ? [tpl] : [];
    }
    if (/UPDATE templates SET status = 'archived'/i.test(sql)) {
      const t = state.templates.find((x) => String(x.id) === String(params[0]));
      if (t) t.status = "archived";
      return [{ affectedRows: t ? 1 : 0 }];
    }
    if (/FROM attachments/i.test(sql)) {
      return [];
    }
    if (/FROM documents/i.test(sql) && /status = 'approved'/i.test(sql)) {
      return state.docs.filter((d) => d.status === "approved");
    }
    if (/FROM documents d .*status = 'published'/i.test(sql)) {
      return state.docs.filter((d) => d.status === "published");
    }
    return [];
  };

  const fakeConn = {
    execute: async (sql: string, params?: any[]) => [await handleSql(sql, params), []],
    query: async (sql: string, params?: any[]) => [await handleSql(sql, params), []],
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
  };

  const rawPool = databasePool as any;
  rawPool.execute = async (sql: string, params?: any[]) => [await handleSql(sql, params), []];
  rawPool.query = async (sql: string, params?: any[]) => [await handleSql(sql, params), []];
  rawPool.getConnection = async () => fakeConn;
  rawPool.raw = {
    query: async (sql: string, params?: any[]) => {
      const rows = await handleSql(sql, params);
      return { rows, rowCount: rows.length };
    },
  };
  return rawPool;
}

function buildTestServer(state: ReturnType<typeof makeState>) {
  const pool = installFakePool(state);
  const app = express();
  app.use(express.json());
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mango-http-test-"));
  let idSeq = 100;

  const dbOps = {
    getDocumentById: async (docId: string) => state.docs.find((d) => String(d.document_id) === String(docId)) || null,
    getUserAccessibleDocuments: async (userId: number) => {
      const u = state.users.find((x) => x.id === userId);
      if (!u) return [];
      if (u.roleKey === "temporary_view") {
        if (!u.temp_view_expires_at || new Date(u.temp_view_expires_at).getTime() <= Date.now()) return [];
        return state.docs.filter((d) => d.document_id === u.temp_view_document_id && d.status === "published");
      }
      if (u.roleKey === "consultant") {
        return state.docs.filter((d) => d.document_id === u.consultant_document_id && ["pending_review", "reviewed", "pending_approval", "pending_revision"].includes(d.status));
      }
      return state.docs;
    },
    getTemplates: async () => state.templates,
    getUserTasks: async () => [],
  } as any;

  const deps = {
    app,
    pool,
    authenticateToken,
    dbOps,
    io: { to: () => ({ emit: () => {} }), emit: () => {} } as any,
    safeJsonStringify: (v: unknown) => JSON.stringify(v),
    uploadsDir: tmpDir,
    uuidv4: () => `uuid-${++idSeq}`,
    fs,
    path,
    bcrypt: {} as any,
    jwt,
    CryptoJS: {} as any,
    ENCRYPTION_KEY: "test-key",
    ACCESS_TOKEN_EXPIRY: "15m",
    REFRESH_TOKEN_EXPIRY_DAYS: 7,
    JWT_ISSUER: "test",
    JWT_AUDIENCE: "test",
    DUMMY_BCRYPT_HASH: "$2b$10$dummy",
    generateInvitationToken: () => "inv-token",
    authLimiter: (_req: any, _res: any, next: any) => next(),
    passwordVerifyLimiter: (_req: any, _res: any, next: any) => next(),
    refreshLimiter: (_req: any, _res: any, next: any) => next(),
    inviteLimiter: (_req: any, _res: any, next: any) => next(),
    aiLimiter: (_req: any, _res: any, next: any) => next(),
    uploadLimiter: (_req: any, _res: any, next: any) => next(),
    exportLimiter: (_req: any, _res: any, next: any) => next(),
    transporter: {} as any,
    logAuditEvent: async () => {},
    calculateFolderPath: async () => "/",
    buildFolderPath: () => "/",
    checkCircularReference: async () => false,
    getCategoryAncestors: async () => [],
    updateChildrenPaths: async () => {},
    upload: { single: () => (_req: any, _res: any, next: any) => next() } as any,
    GoogleGenerativeAI: class {} as any,
  };

  registerCoreDocumentRoutes(deps as any);
  registerDocumentWorkflowRoutes(deps as any);
  registerCoreTemplateRoutes(deps as any);
  registerTemplateWorkflowRoutes(deps as any);
  registerOrgRoutes(deps as any);
  registerTaskRoutes(deps as any);
  registerRelatedDocumentsRoutes(deps as any);

  return app;
}

function tokenFor(u: FakeUser) {
  return jwt.sign({ userId: u.id, email: u.email, role: u.role, organization_id: u.organization_id, token_version: u.token_version }, ACCESS_SECRET);
}

async function reqJson(baseUrl: string, method: string, route: string, user: FakeUser, body?: unknown) {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      Authorization: `Bearer ${tokenFor(user)}`,
      "Content-Type": "application/json",
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { status: res.status, data };
}

test("Direct HTTP API Enforcement (Sections 6, 7, 8)", async () => {
  const state = makeState();
  const app = buildTestServer(state);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const [admin, author, revSame, revOther, auditor, auditorExp, consultant, student, viewOnly, otherAuthor] = state.users;

  try {
    // 1. Missing permission on list endpoints returns 403 (never 200 [])
    for (const u of [student, viewOnly, auditor, consultant]) {
      assert.equal((await reqJson(baseUrl, "GET", "/api/templates", u)).status, 403, `GET /api/templates must 403 for ${u.roleKey}`);
    }
    assert.equal((await reqJson(baseUrl, "GET", "/api/documents", student)).status, 403);
    assert.equal((await reqJson(baseUrl, "GET", "/api/all-docs", student)).status, 403);
    assert.equal((await reqJson(baseUrl, "GET", "/api/logs", author)).status, 403);
    assert.equal((await reqJson(baseUrl, "GET", "/api/documents/approved", consultant)).status, 403);
    assert.equal((await reqJson(baseUrl, "GET", "/api/published-documents", consultant)).status, 403);

    // 2. Restricted folders (Legal, HR) — only Admin allowed; Approver/Reviewer, Author, Auditor, Consultant -> 403
    assert.equal((await reqJson(baseUrl, "GET", "/api/template_categories/1", admin)).status, 200);
    for (const u of [author, revSame, auditor, consultant, viewOnly]) {
      assert.equal((await reqJson(baseUrl, "GET", "/api/template_categories/1", u)).status, 403, `Folders must 403 for ${u.roleKey}`);
    }

    // 3. Auditor: published bound Doc A only (detail, history, related, attachments -> 200; draft/in-review/approved/unbound -> 403)
    const audDocRes = await reqJson(baseUrl, "GET", "/api/get_document/doc-pub-a", auditor);
    assert.equal(audDocRes.status, 200, `Auditor doc A failed: ${JSON.stringify(audDocRes.data)}`);
    assert.equal((await reqJson(baseUrl, "GET", "/api/documents/doc-pub-a", auditor)).status, 200);
    assert.equal((await reqJson(baseUrl, "GET", "/api/audit/document/doc-pub-a/history", auditor)).status, 200);
    assert.equal((await reqJson(baseUrl, "GET", "/api/documents/doc-pub-a/related", auditor)).status, 200);
    assert.equal((await reqJson(baseUrl, "GET", "/api/attachments/document/doc-pub-a", auditor)).status, 200);

    for (const blockedDoc of ["doc-pub-b", "doc-draft", "doc-rev-x", "doc-approved"]) {
      assert.equal((await reqJson(baseUrl, "GET", `/api/get_document/${blockedDoc}`, auditor)).status, 403, `Auditor get_document ${blockedDoc} must 403`);
      assert.equal((await reqJson(baseUrl, "GET", `/api/documents/${blockedDoc}`, auditor)).status, 403, `Auditor documents/${blockedDoc} must 403`);
      assert.equal((await reqJson(baseUrl, "GET", `/api/audit/document/${blockedDoc}/history`, auditor)).status, 403, `Auditor history ${blockedDoc} must 403`);
    }
    assert.equal((await reqJson(baseUrl, "GET", "/api/get_document/doc-pub-a", auditorExp)).status, 403);
    assert.equal((await reqJson(baseUrl, "GET", "/api/audit/document/doc-pub-a/history", auditorExp)).status, 403);
    assert.equal((await reqJson(baseUrl, "POST", "/api/documents/doc-pub-a/notes", auditor, { content: "x" })).status, 403);
    assert.equal((await reqJson(baseUrl, "POST", "/api/create-document", auditor, { title: "X" })).status, 403);
    assert.equal((await reqJson(baseUrl, "GET", "/api/get_template/tpl-pub-1", auditor)).status, 403);

    // 4. Consultant: invited in-progress Doc X only, loses access once Approved/Published
    assert.equal((await reqJson(baseUrl, "GET", "/api/get_document/doc-rev-x", consultant)).status, 200);
    assert.equal((await reqJson(baseUrl, "GET", "/api/get_document/doc-pub-a", consultant)).status, 403);
    assert.equal((await reqJson(baseUrl, "GET", "/api/audit/document/doc-pub-a/history", consultant)).status, 403);
    assert.equal((await reqJson(baseUrl, "PUT", "/api/update_document/doc-rev-x", consultant, { title: "Hacked" })).status, 403);
    assert.equal((await reqJson(baseUrl, "PUT", "/api/document_review/doc-rev-x", consultant, { comment: "Looks good" })).status, 200);

    // Transition Doc X to approved, then published -> Consultant immediately loses all access (403)
    const docX = state.docs.find((d) => d.document_id === "doc-rev-x")!;
    docX.status = "approved";
    assert.equal((await reqJson(baseUrl, "GET", "/api/get_document/doc-rev-x", consultant)).status, 403);
    docX.status = "published";
    assert.equal((await reqJson(baseUrl, "GET", "/api/get_document/doc-rev-x", consultant)).status, 403);
    assert.equal((await reqJson(baseUrl, "PUT", "/api/document_review/doc-rev-x", consultant, {})).status, 403);
    assert.equal((await reqJson(baseUrl, "GET", "/api/audit/document/doc-rev-x/history", consultant)).status, 403);

    // 5. Invitation + Same Dept Edit + Sole-Author Approval rules
    // Uninvited otherAuthor cannot edit or review/approve doc-draft or tpl-draft
    assert.equal((await reqJson(baseUrl, "PUT", "/api/update_document/doc-draft", otherAuthor, { title: "Hijack" })).status, 403);
    assert.equal((await reqJson(baseUrl, "PUT", "/api/update_template/tpl-draft", otherAuthor, { name: "Hijack" })).status, 403);
    // Invited different-dept reviewer cannot edit document
    assert.equal((await reqJson(baseUrl, "PUT", "/api/update_document_content/doc-draft", revOther, { content: "<p>diff dept</p>" })).status, 403);
    // Invited same-dept reviewer CAN edit document content
    assert.equal((await reqJson(baseUrl, "PUT", "/api/update_document_content/doc-draft", revSame, { content: "<p>same dept ok</p>" })).status, 200);

    // Uninvited different-dept reviewer cannot approve/review doc-app-sole or tpl-app-sole
    assert.equal((await reqJson(baseUrl, "PUT", "/api/document_approve/doc-app-sole", revOther, {})).status, 403);
    assert.equal((await reqJson(baseUrl, "PUT", "/api/template_approve/tpl-app-sole", revOther, {})).status, 403);
    // Author alone CANNOT approve own Document or Template
    assert.equal((await reqJson(baseUrl, "PUT", "/api/document_approve/doc-app-sole", author, {})).status, 403);
    assert.equal((await reqJson(baseUrl, "PUT", "/api/template_approve/tpl-app-sole", author, {})).status, 403);

    // 6. Revision creates Rev 2 while retaining Rev 1
    const revRes = await reqJson(baseUrl, "POST", "/api/documents/doc-pub-a/revise", author, {});
    assert.equal(revRes.status, 201);
    assert.equal(revRes.data?.version, 2);
    assert.equal(revRes.data?.status, "draft");
    assert.equal(state.docs.find((d) => d.document_id === "doc-pub-a")?.status, "published");
    assert.equal(state.docs.find((d) => d.document_id === "doc-pub-a")?.version, 1);

    // 7. Deleting / Withdrawing Published item is blocked; non-published owned draft succeeds
    assert.equal((await reqJson(baseUrl, "DELETE", "/api/remove_document/doc-pub-a", author)).status, 403);
    assert.equal((await reqJson(baseUrl, "DELETE", "/api/remove_document/doc-pub-a", admin)).status, 403);
    assert.equal((await reqJson(baseUrl, "DELETE", "/api/remove_template/tpl-pub-1", admin)).status, 403);
    // Non-owner cannot delete draft
    assert.equal((await reqJson(baseUrl, "DELETE", "/api/remove_document/doc-draft", otherAuthor)).status, 403);
    // Owner author deletes own draft -> 200
    assert.equal((await reqJson(baseUrl, "DELETE", "/api/remove_document/doc-draft", author)).status, 200);
    // Author cannot create without create or delete without delete (viewOnly/reviewer -> 403)
    assert.equal((await reqJson(baseUrl, "POST", "/api/newtemplate", author, { name: "Blocked Tpl" })).status, 403);
    // Non-owner admin cannot delete author's draft template (strict ownership order); author lacks templates.delete_draft -> 403
    assert.equal((await reqJson(baseUrl, "DELETE", "/api/remove_template/tpl-draft", author)).status, 403);
    assert.equal((await reqJson(baseUrl, "DELETE", "/api/remove_template/tpl-draft", admin)).status, 403);
    // Owner admin with templates.delete_draft deleting own draft template -> 200
    assert.equal((await reqJson(baseUrl, "DELETE", "/api/remove_template/tpl-draft-admin", admin)).status, 200);
  } finally {
    server.close();
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import { checkLifecycleSequence, clientActionOf, lifecycleStepOf } from "./auditClientActions";

test("status changes map to the client's actions", () => {
  const status = (newStatus: string) => clientActionOf("DOCUMENT_STATUS_CHANGED", { newStatus });
  assert.equal(status("pending_approval"), "APPROVAL");
  assert.equal(status("approved"), "APPROVED");
  assert.equal(status("published"), "PUBLISHED");
  assert.equal(status("archived"), "ARCHIVED");
  assert.equal(status("archive_draft"), "OBSOLETE");
  assert.equal(status("draft"), null);
  assert.equal(clientActionOf("TEMPLATE_STATUS_CHANGED", { status: "archived" }), "ARCHIVED");
  assert.equal(clientActionOf("DOCUMENT_STATUS_CHANGED", JSON.stringify({ newStatus: "published" })), "PUBLISHED");
});

test("login, role and browser actions map; noise is hidden", () => {
  assert.equal(clientActionOf("USER_LOGIN"), "LOGIN_SUCCESS");
  assert.equal(clientActionOf("LOGIN_FAILED"), "LOGIN_FAILED");
  assert.equal(clientActionOf("RBAC_ROLE_ASSIGNED"), "ROLE_CHANGED");
  assert.equal(clientActionOf("PRINTED"), "PRINTED");
  assert.equal(clientActionOf("PRINT"), "PRINTED");
  assert.equal(clientActionOf("COPY"), "COPY");
  assert.equal(clientActionOf("COPIED"), "COPY");
  assert.equal(clientActionOf("DOWNLOADED_PDF"), "DOWNLOADED_PDF");
  assert.equal(clientActionOf("FILE_DOWNLOADED"), "FILE_DOWNLOADED");
  assert.equal(clientActionOf("FILE_VIEWED"), "FILE_VIEWED");
  assert.equal(clientActionOf("FILE_UPLOADED"), "FILE_UPLOADED");
  assert.equal(clientActionOf("USER_INVITED"), null);
  assert.equal(clientActionOf("TEMPLATE_REASSIGNED"), null);
  assert.equal(clientActionOf("DOCUMENT_APPROVED"), "APPROVED");
  assert.equal(clientActionOf("TEMPLATE_APPROVED"), "APPROVED");
  assert.equal(clientActionOf("TEMPLATE_PUBLISHED"), "PUBLISHED");
  assert.equal(clientActionOf("TEMPLATE_SENT_FOR_APPROVAL"), "APPROVAL");
  assert.equal(clientActionOf("TEMPLATE_UNSUBMITTED"), "APPROVAL");
  assert.equal(clientActionOf("TEMPLATE_REJECTED"), "APPROVAL");
  assert.equal(clientActionOf("TEMPLATE_ARCHIVING"), "ARCHIVED");
  assert.equal(clientActionOf("DOCUMENT_SENT_FOR_APPROVAL"), "APPROVAL");
  assert.equal(clientActionOf("DOCUMENT_UNSUBMITTED"), "APPROVAL");
  assert.equal(clientActionOf("DOCUMENT_REJECTED"), "APPROVAL");
  assert.equal(clientActionOf("DOCUMENT_ARCHIVING"), "ARCHIVED");
  assert.equal(clientActionOf("DOCUMENT_DELETED"), "ARCHIVED");
  assert.equal(clientActionOf("NUMBER_RULE_UPDATED"), null);
  assert.equal(clientActionOf("SITE_CREATED"), null);
  assert.equal(clientActionOf("TEMPLATE_UPDATED"), null);
});

test("lifecycle steps and the backwards sequence check", () => {
  assert.equal(lifecycleStepOf("DOCUMENT_SENT_FOR_APPROVAL"), "Sent for Approval");
  assert.equal(lifecycleStepOf("DOCUMENT_PUBLISHED"), "Published");
  assert.equal(lifecycleStepOf("DOCUMENT_ARCHIVING"), "Obsolete");
  assert.equal(lifecycleStepOf("DOCUMENT_CREATED"), "Created");
  assert.equal(lifecycleStepOf("DOCUMENT_STATUS_CHANGED", { newStatus: "pending_review" }), "Sent for Review");
  assert.equal(lifecycleStepOf("DOCUMENT_STATUS_CHANGED", { newStatus: "pending_approval" }), "Sent for Approval");
  assert.equal(lifecycleStepOf("DOCUMENT_UPDATED"), null);
  const full = ["Created", "Sent for Review", "Reviewed", "Sent for Approval", "Approved", "Published"];
  assert.deepEqual(checkLifecycleSequence(full), { ok: true, missing: [] });
  assert.deepEqual(checkLifecycleSequence(["Created", "Published"]).ok, false);
  assert.ok(checkLifecycleSequence(["Created", "Published"]).missing.includes("Approved"));
  assert.deepEqual(checkLifecycleSequence(["Created", "Sent for Review"]), { ok: true, missing: [] });
});

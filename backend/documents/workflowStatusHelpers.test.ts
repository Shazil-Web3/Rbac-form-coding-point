import { test } from "node:test";
import assert from "node:assert/strict";
import { resetWorkflowState, hasOtherApproverBesidesAuthor, isWorkflowApprovalComplete } from "./workflowStatusHelpers";
import { isSameDepartmentForDocumentEdit } from "./resourceAccessChecks";
import { extractWorkflowAssigneeRefs, validateWorkflowAssigneeRecords } from "./workflowAssigneeGuard";

const workflow = {
  reviewers: [
    { userId: 1, email: "gabe@x.com", status: "Reviewed", reviewedAt: "2026-11-06T10:00:00Z" },
    { userId: 2, email: "william@x.com", status: "pending" },
  ],
  approvers: [{ userId: 1, email: "gabe@x.com", status: "approved", approvedAt: "2026-11-06T11:00:00Z" }],
};

test("sending for approval keeps the reviewers' finished reviews and restarts only the approvers", () => {
  const result = resetWorkflowState(workflow, "pending_approval");
  assert.equal(result.reviewers[0].status, "Reviewed");
  assert.equal(result.reviewers[0].reviewedAt, "2026-11-06T10:00:00Z");
  assert.equal(result.approvers[0].status, "pending");
  assert.equal(result.approvers[0].approvedAt, undefined);
});

test("sending for review starts a fresh cycle: reviewers and approvers are all pending", () => {
  const result = resetWorkflowState(workflow, "pending_review");
  assert.ok(result.reviewers.every((person: { status: string }) => person.status === "pending"));
  assert.ok(result.approvers.every((person: { status: string }) => person.status === "pending"));
  assert.equal(result.reviewers[0].reviewedAt, undefined);
});

test("hasOtherApproverBesidesAuthor blocks author approving alone and allows with co-approver", () => {
  assert.equal(hasOtherApproverBesidesAuthor({ reviewers: [], approvers: [] }, 1, "gabe@x.com"), false);
  assert.equal(
    hasOtherApproverBesidesAuthor(
      { reviewers: [], approvers: [{ userId: 1, email: "gabe@x.com", status: "pending" }] },
      1,
      "gabe@x.com"
    ),
    false
  );
  assert.equal(
    hasOtherApproverBesidesAuthor(
      {
        reviewers: [],
        approvers: [
          { userId: 1, email: "gabe@x.com", status: "pending" },
          { userId: 2, email: "william@x.com", status: "pending" },
        ],
      },
      1,
      "gabe@x.com"
    ),
    true
  );
});

test("isSameDepartmentForDocumentEdit enforces matching department when document specifies one", () => {
  assert.equal(isSameDepartmentForDocumentEdit("QA", "Engineering"), false);
  assert.equal(isSameDepartmentForDocumentEdit("QA", null), false);
  assert.equal(isSameDepartmentForDocumentEdit("QA", " qa "), true);
  assert.equal(isSameDepartmentForDocumentEdit(null, "Engineering"), true);
});

test("isWorkflowApprovalComplete requires at least one non-author approver to have approved", () => {
  assert.equal(
    isWorkflowApprovalComplete(
      { reviewers: [], approvers: [{ userId: 1, email: "gabe@x.com", status: "Approved" }] },
      1,
      "gabe@x.com"
    ),
    false
  );
  assert.equal(
    isWorkflowApprovalComplete(
      {
        reviewers: [],
        approvers: [
          { userId: 1, email: "gabe@x.com", status: "Approved" },
          { userId: 2, email: "william@x.com", status: "pending" },
        ],
      },
      1,
      "gabe@x.com"
    ),
    false
  );
  assert.equal(
    isWorkflowApprovalComplete(
      {
        reviewers: [],
        approvers: [
          { userId: 1, email: "gabe@x.com", status: "Approved" },
          { userId: 2, email: "william@x.com", status: "Approved" },
        ],
      },
      1,
      "gabe@x.com"
    ),
    true
  );
});

test("validateWorkflowAssigneeRecords blocks Auditors and unbound Consultants, allows bound Consultant on target doc", () => {
  const byId = new Map([
    ["10", { id: 10, email: "auditor@x.com", is_auditor: true, is_consultant: false }],
    [
      "20",
      {
        id: 20,
        email: "consultant@x.com",
        is_auditor: false,
        is_consultant: true,
        consultant_document_id: "doc-x",
        bound_document_ids: ["doc-x"],
      },
    ],
  ]);
  const byEmail = new Map([
    ["auditor@x.com", byId.get("10")!],
    ["consultant@x.com", byId.get("20")!],
  ]);

  const auditorRefs = extractWorkflowAssigneeRefs({ reviewers: [{ userId: 10 }], approvers: [] });
  assert.equal(validateWorkflowAssigneeRecords(auditorRefs, "doc-x", byId, byEmail).allowed, false);

  const consultantRefs = extractWorkflowAssigneeRefs({ reviewers: [{ userId: 20 }], approvers: [] });
  assert.equal(validateWorkflowAssigneeRecords(consultantRefs, "doc-y", byId, byEmail).allowed, false);
  assert.equal(validateWorkflowAssigneeRecords(consultantRefs, null, byId, byEmail).allowed, false);
  assert.equal(validateWorkflowAssigneeRecords(consultantRefs, "doc-x", byId, byEmail).allowed, true);
});

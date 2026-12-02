import { test } from "node:test";
import assert from "node:assert/strict";
import { resetWorkflowState, hasOtherApproverBesidesAuthor, isWorkflowApprovalComplete } from "./workflowStatusHelpers";
import { isSameDepartmentForDocumentEdit } from "./resourceAccessChecks";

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

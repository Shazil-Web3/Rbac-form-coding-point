import { test } from "node:test";
import assert from "node:assert/strict";
import { resetWorkflowState } from "./workflowStatusHelpers";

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

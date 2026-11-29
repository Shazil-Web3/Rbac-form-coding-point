import test from "node:test";
import assert from "node:assert/strict";
import {
  canChangeContentInReview,
  commentActivitySignature,
  isAssignedReviewer
} from "./reviewStageGuards";

const workflow = {
  reviewers: [{ email: "Gabe.Test@example.com", userId: 83, status: "Reviewed" }],
  approvers: [{ email: "boss@example.com", userId: 90, status: "pending" }]
};

test("an assigned reviewer is found by e-mail (any case) or by id, also when the workflow is a JSON string", () => {
  assert.equal(isAssignedReviewer(workflow, 1, "gabe.test@example.com"), true);
  assert.equal(isAssignedReviewer(JSON.stringify(workflow), 83, null), true);
  assert.equal(isAssignedReviewer(workflow, 82, "admin@example.com"), false);
  // an approver is not a reviewer
  assert.equal(isAssignedReviewer(workflow, 90, "boss@example.com"), false);
  assert.equal(isAssignedReviewer("not json", 83, "gabe.test@example.com"), false);
});

test("in review only an assigned reviewer or the author may change the content", () => {
  const base = { workflowRaw: workflow };
  assert.equal(canChangeContentInReview({ ...base, isAuthor: false, status: "pending_review", userId: 83, email: "gabe.test@example.com" }), true);
  assert.equal(canChangeContentInReview({ ...base, isAuthor: false, status: "reviewed", userId: 83, email: "gabe.test@example.com" }), true);
  // the author keeps editing during review (as in the client's code)
  assert.equal(canChangeContentInReview({ ...base, isAuthor: true, status: "pending_review", userId: 82, email: "admin@example.com" }), true);
  assert.equal(canChangeContentInReview({ ...base, isAuthor: true, status: "reviewed", userId: 82, email: "admin@example.com" }), true);
  // anybody else (not the author, not an assigned reviewer) is locked out
  assert.equal(canChangeContentInReview({ ...base, isAuthor: false, status: "pending_review", userId: 99, email: "other@example.com" }), false);
  assert.equal(canChangeContentInReview({ ...base, isAuthor: false, status: "reviewed", userId: 90, email: "boss@example.com" }), false);
});

test("other statuses keep their own rules", () => {
  const base = { workflowRaw: workflow, isAuthor: false, userId: 99, email: "other@example.com" };
  assert.equal(canChangeContentInReview({ ...base, status: "draft" }), true);
  assert.equal(canChangeContentInReview({ ...base, status: "pending_approval" }), true);
});

test("the comment fingerprint changes for a new comment, a reply, a resolve or a suggestion, not for the same list", () => {
  const one = [{ id: "c1", status: "open", text: "hello", replies: [] }];
  const same = [{ id: "c1", status: "open", text: "hello", replies: [] }];
  assert.equal(commentActivitySignature(one, []), commentActivitySignature(same, []));
  assert.notEqual(commentActivitySignature(one, []), commentActivitySignature([...one, { id: "c2", status: "open", text: "new" }], []));
  assert.notEqual(commentActivitySignature(one, []), commentActivitySignature([{ ...one[0], replies: [{ id: "r1" }] }], []));
  assert.notEqual(commentActivitySignature(one, []), commentActivitySignature([{ ...one[0], status: "resolved" }], []));
  assert.notEqual(commentActivitySignature(one, []), commentActivitySignature(one, [{ id: "s1", status: "pending", text: "x" }]));
  assert.equal(commentActivitySignature(undefined, null), "#");
});

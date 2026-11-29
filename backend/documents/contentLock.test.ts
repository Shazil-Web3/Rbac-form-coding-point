import test from "node:test";
import assert from "node:assert/strict";
import { isArchivedStatus, isContentLocked, isNotesOnly, lockViolation } from "./contentLock";

test("published and archived items are content-locked, working ones are not", () => {
  for (const status of ["published", "active", "revised", "archived", "old", "PUBLISHED"]) assert.equal(isContentLocked(status), true);
  for (const status of ["draft", "pending_review", "reviewed", "pending_approval", "approved", "archive_draft", "pending_archive_review"]) {
    assert.equal(isContentLocked(status), false);
  }
  assert.equal(isArchivedStatus("archived"), true);
  assert.equal(isArchivedStatus("published"), false);
});

test("updates of locked items are refused unless they are a status change", () => {
  assert.ok(lockViolation("published", { content: "x" }));
  assert.ok(lockViolation("archived", { title: "x" }));
  assert.ok(lockViolation("archived", { notes: "x" }));
  assert.ok(lockViolation("published", { status: "published", content: "x" }));
  assert.equal(lockViolation("published", { notes: "x" }), null);
  assert.equal(lockViolation("published", { status: "archive_draft", content: "x" }), null);
  assert.equal(lockViolation("published", { approvers: {} }), null);
  assert.ok(lockViolation("archived", { approvers: {} }));
  assert.equal(lockViolation("draft", { content: "x" }), null);
});

test("only a pure notes save counts as notes only", () => {
  assert.equal(isNotesOnly({ notes: "x" }), true);
  assert.equal(isNotesOnly({ notes: "x", title: "y" }), false);
  assert.equal(isNotesOnly({ content: "x" }), false);
  assert.equal(isNotesOnly({}), false);
});

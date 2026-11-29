import test from "node:test";
import assert from "node:assert/strict";
import {
  BLOCKING_STATUSES,
  NOT_SELECTABLE_STATUSES,
  checkRelatedDocumentsPublishGate,
  collectPublishingGroup,
  publishGateMessage
} from "./relatedDocumentsHelpers";

// A tiny stand-in for the database: `links` are [document_id, related_document_id] pairs, `docs` the documents.
function fakeDb(links: Array<[string, string]>, docs: Record<string, { title: string; status: string }> = {}) {
  return {
    async execute(sql: string, params: string[]) {
      if (/SELECT related_document_id FROM document_related WHERE document_id/.test(sql)) {
        return [links.filter(([from]) => from === params[0]).map(([, to]) => ({ related_document_id: to }))];
      }
      if (/SELECT document_id FROM document_related WHERE related_document_id/.test(sql)) {
        return [links.filter(([, to]) => to === params[0]).map(([from]) => ({ document_id: from }))];
      }
      if (/FROM document_related dr/.test(sql)) {
        const id = params[0];
        const others = links
          .filter(([from, to]) => from === id || to === id)
          .map(([from, to]) => (from === id ? to : from));
        return [others.map((other) => ({ related_id: other, title: docs[other]?.title, status: docs[other]?.status }))];
      }
      throw new Error(`unexpected sql: ${sql}`);
    }
  } as any;
}

test("a document without links is a group of one", async () => {
  const group = await collectPublishingGroup(fakeDb([]), "a");
  assert.deepEqual([...group], ["a"]);
});

test("the group follows the links in both directions and through other documents", async () => {
  const db = fakeDb([["a", "b"], ["c", "b"], ["c", "d"]]);
  assert.deepEqual([...(await collectPublishingGroup(db, "a"))].sort(), ["a", "b", "c", "d"]);
  assert.deepEqual([...(await collectPublishingGroup(db, "d"))].sort(), ["a", "b", "c", "d"]);
});

test("a circular link does not loop forever", async () => {
  const group = await collectPublishingGroup(fakeDb([["a", "b"], ["b", "a"]]), "a");
  assert.deepEqual([...group].sort(), ["a", "b"]);
});

test("the publish gate lets a document through when all related documents are published, and names the blockers otherwise", async () => {
  const docs = { b: { title: "Doc B", status: "published" }, c: { title: "Doc C", status: "pending_review" } };
  assert.equal(await checkRelatedDocumentsPublishGate(fakeDb([], docs), "a"), null);
  assert.equal(await checkRelatedDocumentsPublishGate(fakeDb([["a", "b"]], docs), "a"), null);
  const blocked = await checkRelatedDocumentsPublishGate(fakeDb([["a", "b"], ["a", "c"]], docs), "a");
  assert.deepEqual(blocked?.blockedBy.map((b) => b.related_id), ["c"]);
  assert.match(publishGateMessage(blocked!.blockedBy), /"Doc C" \(pending_review\)/);
});

test("a database error (for example a missing table) never blocks a publish", async () => {
  const broken = { execute: async () => { throw new Error("relation document_related does not exist"); } } as any;
  assert.equal(await checkRelatedDocumentsPublishGate(broken, "a"), null);
});

test("published documents cannot be selected, in-progress ones block publishing", () => {
  for (const status of ["published", "revised", "archived", "disabled"]) assert.ok(NOT_SELECTABLE_STATUSES.includes(status));
  for (const status of ["draft", "pending_review", "reviewed", "pending_approval"]) assert.ok(BLOCKING_STATUSES.includes(status));
  assert.ok(!BLOCKING_STATUSES.includes("approved")); // approved ones are ready: they publish together
});

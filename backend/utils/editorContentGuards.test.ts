import { test } from "node:test";
import assert from "node:assert/strict";
import {
  editorContentPlainText,
  isSkeletonEditorContent,
  preferNonSkeletonEditorContent,
  unwrapStoredEditorContent
} from "./editorContentGuards";

const SKELETON = '<p data-block-id="b1"><br></p>';
const REAL_BODY = "<p>Hello <b>world</b></p>";

test("an empty paragraph is a skeleton, a paragraph with text is not", () => {
  assert.equal(isSkeletonEditorContent(SKELETON), true);
  assert.equal(isSkeletonEditorContent("<p>&nbsp;</p>"), true);
  assert.equal(isSkeletonEditorContent(""), true);
  assert.equal(isSkeletonEditorContent(null), true);
  assert.equal(isSkeletonEditorContent(REAL_BODY), false);
});

test("wrapped content is unwrapped before judging it", () => {
  assert.equal(unwrapStoredEditorContent({ content: REAL_BODY }), REAL_BODY);
  assert.equal(unwrapStoredEditorContent(JSON.stringify({ content: REAL_BODY })), REAL_BODY);
  assert.equal(editorContentPlainText(JSON.stringify({ content: REAL_BODY })), "Hello world");
});

test("block arrays (older documents) count by their visible text", () => {
  assert.equal(isSkeletonEditorContent([{ content: "<p></p>" }]), true);
  assert.equal(isSkeletonEditorContent([{ content: "<p>Text</p>" }]), false);
});

test("preferNonSkeletonEditorContent keeps the stored body when the incoming one is a skeleton", () => {
  assert.equal(preferNonSkeletonEditorContent(SKELETON, REAL_BODY), REAL_BODY);
  assert.equal(preferNonSkeletonEditorContent(REAL_BODY, SKELETON), REAL_BODY);
  assert.equal(preferNonSkeletonEditorContent("<p>New</p>", REAL_BODY), "<p>New</p>");
  // both empty: the candidate is returned so the caller can still see "empty"
  assert.equal(preferNonSkeletonEditorContent(SKELETON, ""), SKELETON);
  assert.equal(preferNonSkeletonEditorContent(undefined, undefined), "");
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { stripReviewMarkup, stripReviewMarkupFromPages } from "./reviewMarkupCleaner";

test("comment and suggestion wrappers go, the text stays", () => {
  const html = '<p>Hello <span data-comment-id="c1" data-comment-status="open">world</span> and <span data-suggestededit-id="s1">that</span></p>';
  assert.equal(stripReviewMarkup(html), "<p>Hello world and that</p>");
});

test("tracked-edit underline (admin / reviewer) and old highlight classes go", () => {
  const html = '<p><span class="admin-edit" style="text-decoration: underline">added</span> <span class="highlighted-text">old</span></p>';
  assert.equal(stripReviewMarkup(html), "<p>added old</p>");
});

test("nested wrappers are all removed", () => {
  const html = '<span class="admin-edit"><span data-comment-id="c1">both</span></span>';
  assert.equal(stripReviewMarkup(html), "both");
});

test("other markup is untouched and non-strings pass through", () => {
  assert.equal(stripReviewMarkup('<p><strong>bold</strong> <span style="color:red">red</span></p>'), '<p><strong>bold</strong> <span style="color:red">red</span></p>');
  assert.equal(stripReviewMarkup(null), null);
  assert.deepEqual(stripReviewMarkup([{ content: "x" }]), [{ content: "x" }]);
});

test("every page of pagesState is cleaned", () => {
  const pages = [{ content: '<span data-comment-id="c1">a</span>' }, { content: "<p>b</p>" }, null];
  assert.deepEqual(stripReviewMarkupFromPages(pages), [{ content: "a" }, { content: "<p>b</p>" }, null]);
});

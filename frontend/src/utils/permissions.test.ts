import {
  canApproveEntity,
  canCommentEntity,
  canEditEntity,
  canReviewEntity,
  hasSameDepartmentForDocumentEdit,
  isUserInvitedToItem,
} from "./permissions";
import type { AuthUser } from "../types";

const reviewerUser: AuthUser = {
  id: 22,
  email: "reviewer@example.com",
  role: "reviewer",
  department: "QA",
  permissions: [
    "templates.view",
    "templates.edit",
    "templates.review",
    "templates.approve",
    "documents.view",
    "documents.edit",
    "documents.review",
    "documents.approve",
    "documents.comment",
  ],
};

const adminUser: AuthUser = {
  id: 1,
  email: "admin@example.com",
  role: "admin",
  accessLevel: { key: "org_admin", name: "Admin" },
  permissions: ["templates.edit", "documents.edit"],
};

describe("per-ID invitation & Same Dept permission checks", () => {
  it("allows global edit when no item is provided, but requires per-ID invitation when item is provided", () => {
    expect(canEditEntity(reviewerUser, "template")).toBe(true);

    const uninvitedTemplate = {
      created_by: 99,
      template_approvers: JSON.stringify({ reviewers: [{ userId: 77, email: "other@example.com" }], approvers: [] }),
    };
    expect(isUserInvitedToItem(reviewerUser, uninvitedTemplate, "template")).toBe(false);
    expect(canEditEntity(reviewerUser, "template", uninvitedTemplate)).toBe(false);
    expect(canReviewEntity(reviewerUser, "template", uninvitedTemplate)).toBe(false);
    expect(canApproveEntity(reviewerUser, "template", uninvitedTemplate)).toBe(false);
    expect(canCommentEntity(reviewerUser, "template", uninvitedTemplate)).toBe(false);

    const invitedTemplate = {
      created_by: 99,
      template_approvers: JSON.stringify({ reviewers: [{ userId: 22, email: "reviewer@example.com" }], approvers: [] }),
    };
    expect(canEditEntity(reviewerUser, "template", invitedTemplate)).toBe(true);
    expect(canReviewEntity(reviewerUser, "template", invitedTemplate)).toBe(true);
  });

  it("enforces Same Dept on document edit for non-admin, non-creator users", () => {
    const invitedOtherDeptDoc = {
      created_by: 99,
      department: "Engineering",
      approvers: JSON.stringify({ reviewers: [{ userId: 22 }], approvers: [] }),
    };
    expect(hasSameDepartmentForDocumentEdit(reviewerUser, invitedOtherDeptDoc)).toBe(false);
    expect(canEditEntity(reviewerUser, "document", invitedOtherDeptDoc)).toBe(false);
    // Review/comment still allowed when invited even if different dept
    expect(canReviewEntity(reviewerUser, "document", invitedOtherDeptDoc)).toBe(true);

    const invitedSameDeptDoc = {
      created_by: 99,
      department: " qa ",
      approvers: JSON.stringify({ reviewers: [{ userId: 22 }], approvers: [] }),
    };
    expect(canEditEntity(reviewerUser, "document", invitedSameDeptDoc)).toBe(true);

    // Admin bypasses invitation and dept restrictions
    expect(canEditEntity(adminUser, "document", invitedOtherDeptDoc)).toBe(true);
  });
});

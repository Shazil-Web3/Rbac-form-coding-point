import {
  canApproveEntity,
  canCommentEntity,
  canDeleteOrPullBackEntity,
  canEditEntity,
  canReviewEntity,
  hasSameDepartmentForDocumentEdit,
  isEligibleWorkflowCandidate,
  isSoleAuthorApprover,
  isUserInvitedToItem,
} from "./permissions";

const reviewerUser = {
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

const adminUser = {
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

  it("identifies sole-author approver per document without hiding approval on other documents", () => {
    const authorOwnDocSolo = {
      created_by: 22,
      approvers: JSON.stringify({ reviewers: [], approvers: [{ userId: 22 }] }),
    };
    const authorOwnDocWithCoApprover = {
      created_by: 22,
      approvers: JSON.stringify({ reviewers: [], approvers: [{ userId: 22 }, { userId: 99 }] }),
    };
    const someoneElsesDoc = {
      created_by: 99,
      approvers: JSON.stringify({ reviewers: [], approvers: [{ userId: 22 }] }),
    };

    expect(isSoleAuthorApprover(reviewerUser, authorOwnDocSolo, "document")).toBe(true);
    expect(isSoleAuthorApprover(reviewerUser, authorOwnDocWithCoApprover, "document")).toBe(false);
    expect(isSoleAuthorApprover(reviewerUser, someoneElsesDoc, "document")).toBe(false);
    expect(canApproveEntity(reviewerUser, "document", someoneElsesDoc)).toBe(true);
  });

  it("enforces permission + non-published + ownership (no role bypass) for Delete / Withdraw", () => {
    const ownerWithPerm = {
      id: 22,
      role: "author",
      permissions: ["documents.delete", "templates.delete_draft"],
    };
    const adminNotOwnerWithPerm = {
      id: 1,
      role: "admin",
      accessLevel: { key: "org_admin", name: "Admin" },
      permissions: ["documents.delete", "templates.delete_draft"],
    };

    const authorOwnerWithDocDelete = {
      id: 22,
      role: "author",
      permissions: ["documents.delete"],
    };

    const draftDoc = { created_by: 22, status: "draft" };
    const inReviewDoc = { created_by: 22, status: "pending_review" };
    const publishedDoc = { created_by: 22, status: "published" };

    expect(canDeleteOrPullBackEntity(ownerWithPerm, "document", draftDoc)).toBe(true);
    expect(canDeleteOrPullBackEntity(ownerWithPerm, "document", inReviewDoc)).toBe(true);
    expect(canDeleteOrPullBackEntity(ownerWithPerm, "document", publishedDoc)).toBe(false);
    // Author owner can delete/withdraw own non-published Document, but NOT Template (Admin only)
    expect(canDeleteOrPullBackEntity(authorOwnerWithDocDelete, "document", draftDoc)).toBe(true);
    expect(canDeleteOrPullBackEntity(authorOwnerWithDocDelete, "template", { created_by: 22, status: "draft" })).toBe(false);
    // Admin who does NOT own the record cannot delete/withdraw
    expect(canDeleteOrPullBackEntity(adminNotOwnerWithPerm, "document", draftDoc)).toBe(false);
    expect(canDeleteOrPullBackEntity(adminNotOwnerWithPerm, "template", { created_by: 22, status: "draft" })).toBe(false);
    // Admin who DOES own the record can delete/withdraw non-published Template
    expect(canDeleteOrPullBackEntity({ ...adminNotOwnerWithPerm, id: 22 }, "template", { created_by: 22, status: "draft" })).toBe(true);
  });

  it("filters Auditors out of reviewer/approver dropdowns and scopes Consultants to their Admin-bound document", () => {
    const auditorCandidate = { id: 10, role: "viewer", rbac_role_key: "temporary_view", is_auditor: true, status: "active" };
    const consultantCandidate = {
      id: 20,
      role: "reviewer",
      rbac_role_key: "consultant",
      is_consultant: true,
      consultant_document_id: "doc-x",
      consultant_bound_doc_ids: ["doc-x"],
      status: "active",
    };

    expect(isEligibleWorkflowCandidate(auditorCandidate, "document", "doc-x")).toBe(false);
    expect(isEligibleWorkflowCandidate(auditorCandidate, "template", null)).toBe(false);
    expect(isEligibleWorkflowCandidate(consultantCandidate, "document", "doc-x")).toBe(true);
    expect(isEligibleWorkflowCandidate(consultantCandidate, "document", "doc-y")).toBe(false);
    expect(isEligibleWorkflowCandidate(consultantCandidate, "document", null)).toBe(false);
    expect(isEligibleWorkflowCandidate(consultantCandidate, "template", "doc-x")).toBe(false);
  });
});

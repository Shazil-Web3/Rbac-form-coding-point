// Turns a `documents` database row into the object the frontend expects.
// The frontend was built around the template shape, so a document is presented with
// template-like fields (name, template_approvers, template_structure, a "comments" JSON blob, ...).
import type { DocumentRow } from "../types/databaseRows";
import type { ApprovalWorkflow } from "../types/approvalWorkflow";

// Content may be missing on list queries (summary rows), so every column is optional here.
type DocumentRowInput = Partial<DocumentRow> & Record<string, any>;

// Sometimes HTML is saved as a JSON string literal ("\"<p>...</p>\""), or JSON is stored as text. Unwrap it.
const parseMaybeJsonString = (value: any): any => {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      return JSON.parse(trimmed);
    } catch (e) {
      return value;
    }
  }
  return value;
};

export function normalizeDocumentRowForClient(row: DocumentRowInput | null | undefined) {
  if (!row) return null;

  // `elements` holds comments, suggestions, header/footer, page settings (JSON text).
  let elements: Record<string, any> = {};
  try {
    elements = row.elements ? (typeof row.elements === "string" ? JSON.parse(row.elements) : row.elements) : {};
  } catch (e) {
    elements = {};
  }

  // `content` is JSON text, but very old rows hold plain HTML.
  const contentRaw: any = row.content;
  let contentObj: any = {};
  try {
    contentObj = typeof contentRaw === "string" ? JSON.parse(contentRaw || "{}") : contentRaw || {};
  } catch (e) {
    contentObj = { content: typeof contentRaw === "string" ? contentRaw : "" };
  }

  const resolvedContentObj = parseMaybeJsonString(contentObj);
  const resolvedRaw = parseMaybeJsonString(contentRaw);

  // Enforce pure JSON block array or HTML string model
  const jsonBlocksContent =
    (resolvedContentObj &&
      typeof resolvedContentObj === "object" &&
      (Array.isArray(resolvedContentObj.content) || typeof resolvedContentObj.content === "string") &&
      resolvedContentObj.content) ||
    (Array.isArray(resolvedContentObj) || typeof resolvedContentObj === "string"
      ? resolvedContentObj
      : (Array.isArray(resolvedRaw) || typeof resolvedRaw === "string" ? resolvedRaw : []));

  // List queries select no content/elements, so there is nothing to build the "comments" blob from.
  const isSummaryRow = row.content === undefined && row.elements === undefined;
  const virtualComments = isSummaryRow ? null : JSON.stringify({
    content: jsonBlocksContent,
    comments: elements.comments || [],
    suggestions: elements.suggestedEdits || elements.suggestions || [],
    references: elements.references || [],
    manualReferences: elements.manualReferences || [],
    headerHTML: elements.headerHTML || "",
    footerHTML: elements.footerHTML || "",
    logo: elements.logo ?? null,
    logoText: elements.logoText || "",
    logoTextRight: elements.logoTextRight || "",
    orientation: elements.orientation || contentObj?.orientation || "portrait",
    paperSize: elements.paperSize || contentObj?.paperSize || "A4",
    pagesState: elements.pagesState || contentObj?.pagesState || null,
  });

  const templateApprovers = readWorkflowFromRow(row.approvers);

  return {
    ...row,
    id: row.document_id,
    document_id: row.document_id,
    name: row.title,
    title: row.title,
    comments: virtualComments,
    orientation: elements.orientation || contentObj?.orientation || "portrait",
    paperSize: elements.paperSize || contentObj?.paperSize || "A4",
    pagesState: elements.pagesState || contentObj?.pagesState || null,
    template_approvers: templateApprovers,
    template_structure: {
      locked_elements: {},
      allowAttachments: false,
      includeTableOfContents: false,
    },
    description: null as string | null,
    notes: row.notes || null,
    category_id: null as number | null,
    version: row.version || row.current_revision || 1,
    required_approvers: row.required_approvers
      ? (typeof row.required_approvers === "string" ? JSON.parse(row.required_approvers) : row.required_approvers)
      : [],
  };
}

// Reads documents.approvers. Only the {reviewers, approvers} shape is accepted; the legacy array format is ignored.
function readWorkflowFromRow(approversColumn: unknown): ApprovalWorkflow {
  const workflow: ApprovalWorkflow = { reviewers: [], approvers: [] };
  try {
    if (approversColumn) {
      const parsed: any = typeof approversColumn === "string" ? JSON.parse(approversColumn) : approversColumn;
      if (parsed && !Array.isArray(parsed) && (parsed.reviewers !== undefined || parsed.approvers !== undefined)) {
        workflow.reviewers = Array.isArray(parsed.reviewers) ? parsed.reviewers : [];
        workflow.approvers = Array.isArray(parsed.approvers) ? parsed.approvers : [];
      }
    }
  } catch (e) {
    /* ignore: an unreadable workflow is shown as empty */
  }
  return workflow;
}

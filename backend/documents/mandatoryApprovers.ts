/**
 * Mandatory approver rule (client task 11, backend side of the UI popup): a department that the template marks as
 * mandatory needs at least one chosen approver from that department before a document goes to "pending_approval".
 */
interface RequiredRow { department?: string | null; mandatory?: boolean }
interface Person { department?: string | null }

const parseJson = (value: unknown): unknown => {
  if (typeof value !== "string") return value;
  try { return JSON.parse(value); } catch { return null; }
};

const sameDepartment = (a?: string | null, b?: string | null) =>
  Boolean(a && b && String(a).trim().toLowerCase() === String(b).trim().toLowerCase());

/** Names of the mandatory departments that have no chosen approver. Pure function (unit tested). */
export function missingMandatoryDepartments(requiredRaw: unknown, workflowRaw: unknown): string[] {
  const required = parseJson(requiredRaw);
  const workflow = parseJson(workflowRaw) as { approvers?: Person[] } | null;
  const people = Array.isArray(workflow?.approvers) ? workflow!.approvers! : [];
  return (Array.isArray(required) ? (required as RequiredRow[]) : [])
    .filter((row) => row && row.mandatory && row.department)
    .filter((row) => !people.some((p) => sameDepartment(p.department, row.department)))
    .map((row) => String(row.department));
}

/** Uses the values sent with the request when present, otherwise the ones saved on the document. */
export async function findMissingMandatoryDepartments(
  pool: { execute: (...args: any[]) => Promise<any> },
  documentId: string | number,
  bodyApprovers?: unknown,
  bodyRequired?: unknown
): Promise<string[]> {
  let approvers = bodyApprovers;
  let required = bodyRequired;
  if (approvers === undefined || required === undefined) {
    const [rows] = await pool.execute("SELECT approvers, required_approvers FROM documents WHERE document_id = ?", [documentId]);
    if (approvers === undefined) approvers = rows?.[0]?.approvers;
    if (required === undefined) required = rows?.[0]?.required_approvers;
  }
  return missingMandatoryDepartments(required, approvers);
}

/**
 * Mandatory approver rule (client task 11): a department that the template marks as mandatory
 * needs at least one chosen person from that department before a document is sent for approval.
 */
interface RequiredDepartmentRow {
  department?: string | null;
  mandatory?: boolean;
}

interface WorkflowPerson {
  department?: string | null;
}

const sameDepartment = (a?: string | null, b?: string | null) =>
  Boolean(a && b && String(a).trim().toLowerCase() === String(b).trim().toLowerCase());

/** Names of the mandatory departments that have no chosen person yet. */
export function getMissingMandatoryDepartments(
  required: RequiredDepartmentRow[] | null | undefined,
  people: WorkflowPerson[] | null | undefined
): string[] {
  const chosen = Array.isArray(people) ? people : [];
  return (Array.isArray(required) ? required : [])
    .filter(row => row && row.mandatory && row.department)
    .filter(row => !chosen.some(p => sameDepartment(p.department, row.department)))
    .map(row => String(row.department));
}

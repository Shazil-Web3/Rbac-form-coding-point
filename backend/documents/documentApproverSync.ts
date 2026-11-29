// Keeps a document's reviewer/approver setup in line with its template's "custom document approvers".
// Called when a document is opened: if the template's departments changed, the document's
// required_approvers (and its permission rows) are brought up to date.
import databasePool from "../config/databasePool";
import type { ApprovalWorkflow, RequiredApproverDepartment } from "../types/approvalWorkflow";
import type { DocumentPermissionRow, TemplateRow } from "../types/databaseRows";

/** One department of the template's custom approvers (new format: grouped in named sets). */
interface CustomApproverDepartment {
  department: string;
  stage?: number;
}
interface CustomApproverSet {
  id: string | number;
  name: string;
  departments?: CustomApproverDepartment[];
}

/**
 * Function that writes permission rows for a document's workflow. It is defined in documents/documentRoutes.js,
 * which cannot be imported from here without a circular import, so the routes register it with
 * `setDocumentWorkflowPermissionGranter` once they are converted.
 */
type WorkflowPermissionGranter = (documentId: string, workflow: ApprovalWorkflow, assignedByUserId: number) => Promise<void>;
let grantDocumentWorkflowPermissions: WorkflowPermissionGranter | undefined;

export function setDocumentWorkflowPermissionGranter(granter: WorkflowPermissionGranter): void {
  grantDocumentWorkflowPermissions = granter;
}

export async function syncDocumentApproversWithTemplate(document: any): Promise<any> {
  if (!document || !document.template_id) return document;
  try {
    const [templateRows] = await databasePool.execute<Pick<TemplateRow, "custom_document_approvers">[]>(
      "SELECT custom_document_approvers FROM templates WHERE id = ?",
      [document.template_id]
    );
    if (templateRows.length > 0 && templateRows[0].custom_document_approvers) {
      const customApproversRaw: any = typeof templateRows[0].custom_document_approvers === "string"
        ? JSON.parse(templateRows[0].custom_document_approvers)
        : templateRows[0].custom_document_approvers;

      if (Array.isArray(customApproversRaw) && customApproversRaw.length > 0) {
        // Parse document's current workflow to see which set was selected
        let currentWorkflow: ApprovalWorkflow = { reviewers: [], approvers: [] };
        if (document.approvers) {
          try {
            currentWorkflow = typeof document.approvers === "string"
              ? JSON.parse(document.approvers)
              : document.approvers;
          } catch (e) {}
        }

        let customApproversList: CustomApproverDepartment[] = [];
        // Check if it's the new format (array of sets)
        if (customApproversRaw[0].name !== undefined) {
          const selectedSetId = currentWorkflow.selectedSetId;
          const selectedSet: CustomApproverSet = customApproversRaw.find((set: CustomApproverSet) => set.id === selectedSetId) || customApproversRaw[0];
          customApproversList = selectedSet.departments || [];
        } else {
          // Legacy format
          customApproversList = customApproversRaw;
        }

        // The reviewer/approver lists themselves are kept as they are.
        const newReviewers = currentWorkflow.reviewers || [];
        const newApprovers = currentWorkflow.approvers || [];

        const newWorkflow: ApprovalWorkflow = {
          ...currentWorkflow,
          reviewers: newReviewers,
          approvers: newApprovers,
        };

        // Update document required_approvers departments list too
        let existingRequired: RequiredApproverDepartment[] = [];
        if (document.required_approvers) {
          try {
            existingRequired = typeof document.required_approvers === "string"
              ? JSON.parse(document.required_approvers)
              : document.required_approvers;
          } catch (e) {}
        }
        if (!Array.isArray(existingRequired)) existingRequired = [];

        // Re-map/sync required_approvers departments from the template's current custom list
        const currentDepartments = customApproversList.map((item) => item.department);
        const updatedRequired: RequiredApproverDepartment[] = currentDepartments.map((department, index) => {
          const existingDepartment = existingRequired.find((entry) => entry.department === department);
          const templateDepartment = customApproversList.find((item) => item.department === department);
          return {
            key: existingDepartment?.key ?? index,
            department,
            mandatory: true,
            stage: existingDepartment?.stage ?? templateDepartment?.stage ?? 1,
          };
        });

        const workflowJson = JSON.stringify(newWorkflow);
        const requiredJson = JSON.stringify(updatedRequired);

        // Optimization: Only write to database if workflow configuration has actually changed
        const currentWorkflowJson = typeof document.approvers === "string" ? document.approvers : JSON.stringify(document.approvers || null);
        const currentRequiredJson = typeof document.required_approvers === "string" ? document.required_approvers : JSON.stringify(document.required_approvers || null);

        if (workflowJson !== currentWorkflowJson || requiredJson !== currentRequiredJson) {
          await databasePool.execute(
            "UPDATE documents SET approvers = ?, required_approvers = ? WHERE document_id = ?",
            [workflowJson, requiredJson, document.document_id]
          );

          // Also grant/revoke permissions in documentpermissions table.
          // KNOWN BUG carried over from the JavaScript version: this function was never defined in this file,
          // so this line used to throw a ReferenceError that the catch below logged, and the permission
          // revoke step after it never ran. It still throws (now with a clear message) until
          // setDocumentWorkflowPermissionGranter is called with documentRoutes' grantDocumentWorkflowPermissions.
          if (!grantDocumentWorkflowPermissions) {
            throw new Error("grantDocumentWorkflowPermissions is not defined");
          }
          await grantDocumentWorkflowPermissions(document.document_id, newWorkflow, document.created_by);

          // Revoke permissions for users who were removed and status is still pending
          const allCurrentUniqueUserIds = new Set([
            ...newReviewers.map((reviewer) => String(reviewer.userId)),
            ...newApprovers.map((approver) => String(approver.userId)),
          ]);

          // Deactivate permission rows for users no longer in the workflow (excluding the author)
          const [permissionRows] = await databasePool.execute<Pick<DocumentPermissionRow, "user_id">[]>(
            "SELECT user_id FROM documentpermissions WHERE document_id = ? AND status = 'active' AND permission_type != 'author'",
            [document.document_id]
          );
          for (const row of permissionRows) {
            if (!allCurrentUniqueUserIds.has(String(row.user_id))) {
              await databasePool.execute(
                "UPDATE documentpermissions SET status = 'inactive' WHERE document_id = ? AND user_id = ? AND permission_type != 'author'",
                [document.document_id, row.user_id]
              );
            }
          }
        }

        // Update returned document object
        document.approvers = workflowJson;
        document.required_approvers = requiredJson;
      }
    }
  } catch (err) {
    console.error("Error syncing template custom approvers with document:", err);
  }
  return document;
}

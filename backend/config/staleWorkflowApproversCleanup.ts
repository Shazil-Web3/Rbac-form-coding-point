// Startup data repair: templates and documents that are still in draft / pending states can carry
// reviewer and approver entries with stale "already approved" flags. This resets them to a clean state.
// Safe to run on every boot: rows that are already clean are not touched.
import databasePool from "./databasePool";
import type { DatabaseExecutor } from "../types/databasePool";
import { resetWorkflowState } from "../documents/workflowStatusHelpers";

// Statuses where the approver list is still being worked on and may hold stale flags.
const OPEN_WORKFLOW_STATUSES = "'draft', 'pending_revision', 'pending_review', 'pending_approval'";

interface TemplateWorkflowRow {
  id: number;
  name: string;
  status: string;
  template_approvers: string;
}

interface DocumentWorkflowRow {
  document_id: string;
  title: string;
  status: string;
  approvers: string;
}

export async function cleanStaleWorkflowApprovers(db: DatabaseExecutor = databasePool): Promise<void> {
  try {
    console.log("🔄 Checking for templates and documents with stale workflow statuses...");

    // 1. Templates with an approver list
    const [templates] = await db.query<TemplateWorkflowRow[]>(
      `SELECT id, name, status, template_approvers
       FROM templates
       WHERE status IN (${OPEN_WORKFLOW_STATUSES})
         AND template_approvers IS NOT NULL`
    );

    let fixedTemplatesCount = 0;
    for (const template of templates) {
      if (!template.template_approvers) continue;
      const cleaned = resetWorkflowState(template.template_approvers, template.status);
      const cleanedJson = JSON.stringify(cleaned);
      if (cleanedJson !== template.template_approvers) {
        await db.query(
          "UPDATE templates SET template_approvers = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
          [cleanedJson, template.id]
        );
        console.log(`  ✓ Fixed template: ${template.id} (${template.name}) [${template.status}]`);
        fixedTemplatesCount++;
      }
    }

    // 2. Documents with an approver list
    const [documents] = await db.query<DocumentWorkflowRow[]>(
      `SELECT document_id, title, status, approvers
       FROM documents
       WHERE status IN (${OPEN_WORKFLOW_STATUSES})
         AND approvers IS NOT NULL`
    );

    let fixedDocumentsCount = 0;
    for (const document of documents) {
      if (!document.approvers) continue;
      const cleaned = resetWorkflowState(document.approvers, document.status);
      const cleanedJson = JSON.stringify(cleaned);
      if (cleanedJson !== document.approvers) {
        await db.query(
          "UPDATE documents SET approvers = ?, updated_at = CURRENT_TIMESTAMP WHERE document_id = ?",
          [cleanedJson, document.document_id]
        );
        console.log(`  ✓ Fixed document: ${document.document_id} (${document.title}) [${document.status}]`);
        fixedDocumentsCount++;
      }
    }

    console.log(`✅ Workflow cleanup finished. Cleaned ${fixedTemplatesCount} templates and ${fixedDocumentsCount} documents.`);
  } catch (err) {
    console.error("❌ Error during workflow cleanup:", err);
  }
}

// Running this file directly (npx tsx config/staleWorkflowApproversCleanup.ts) does the cleanup once and exits.
if (require.main === module) {
  cleanStaleWorkflowApprovers().then(() => databasePool.end());
}

// Startup data repair for document access rows ("documentpermissions").
// Ported from the old server.js "self-heal" steps 6 and 7, which got lost in the TypeScript move.
//
//   1. Every author permission must be 'active' (an author must never lose access to their own document).
//   2. Every reviewer / approver of a document that is currently in review must have an 'active' permission row.
//      Without it, the reviewer cannot open the document or see its comments.
//
// Safe to run on every boot: rows that are already correct are only re-written with the same values.
import databasePool from "./databasePool";
import type { DatabaseExecutor } from "../types/databasePool";

// Document statuses where reviewers / approvers are expected to have access.
const IN_REVIEW_STATUSES = "'pending_review', 'pending_approval', 'pending_archive_approval'";

interface InReviewDocumentRow {
  document_id: string;
  created_by: number;
  approvers: unknown; // JSON text or an already-parsed object, depending on the column type
}

interface WorkflowPerson {
  userId?: number | string;
  id?: number | string;
}

interface WorkflowPeopleLists {
  reviewers?: WorkflowPerson[];
  approvers?: WorkflowPerson[];
}

export async function selfHealDocumentPermissions(db: DatabaseExecutor = databasePool): Promise<void> {
  // 1. Author permissions
  try {
    await db.query("UPDATE documentpermissions SET status = 'active' WHERE permission_type = 'author'");
    console.log("✅ Self-healed active status for all author permissions");
  } catch (error) {
    // The table may not exist yet on a brand new database: nothing to heal then.
  }

  // 2. Reviewers and approvers of documents that are in review
  try {
    const [inReviewDocuments] = await db.query<InReviewDocumentRow[]>(
      `SELECT document_id, created_by, approvers FROM documents
       WHERE status IN (${IN_REVIEW_STATUSES})
         AND approvers IS NOT NULL`
    );

    for (const document of inReviewDocuments) {
      if (!document.approvers) continue;

      let workflow: WorkflowPeopleLists;
      if (typeof document.approvers === "string") {
        try {
          workflow = JSON.parse(document.approvers);
        } catch {
          continue; // unreadable approver JSON: skip this document, do not stop the whole repair
        }
      } else {
        workflow = document.approvers as WorkflowPeopleLists;
      }

      const grantActivePermissions = async (people: WorkflowPerson[] | undefined, permissionType: "reviewer" | "approver") => {
        for (const person of people || []) {
          const userId = Number(person.userId ?? person.id);
          // Skip people without an id, and the document's creator (the creator already has the author permission).
          if (!userId || userId === Number(document.created_by)) continue;
          await db.query(
            `INSERT INTO documentpermissions (document_id, user_id, permission_type, assigned_by, status)
             VALUES (?, ?, ?, ?, 'active')
             ON DUPLICATE KEY UPDATE permission_type = VALUES(permission_type), status = 'active'`,
            [document.document_id, userId, permissionType, document.created_by]
          );
        }
      };

      await grantActivePermissions(workflow.reviewers, "reviewer");
      await grantActivePermissions(workflow.approvers, "approver");
    }
    console.log("✅ Self-healed active status for pending workflow reviewers and approvers");
  } catch (error) {
    console.warn("Notice self-healing workflow permissions:", (error as Error).message);
  }
}

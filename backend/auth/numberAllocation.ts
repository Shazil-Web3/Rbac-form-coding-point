import type { DatabaseExecutor } from "../types/databasePool";

/**
 * Sequential number generation for new documents:
 * - Document Numbers (by department)
 * - Project Numbers
 * - Cost Center Numbers
 */

/**
 * Atomically claim and format the next document number for a department within a transaction.
 * Returns formatted string like "FIN-00000001" or null if no active rule exists.
 */
export async function allocateNextDocumentNumber(connection: DatabaseExecutor, orgId: number | string, departmentNameOrId: number | string): Promise<string | null> {
  if (!orgId || !departmentNameOrId) return null;

  try {
    // Every department that matches: by id, or by name (two departments can share a name, e.g. "Safety").
    // The rule may belong to any of them, so all matches are tried, lowest id first.
    let deptIds: number[] = [];
    if (typeof departmentNameOrId === 'number' || (!isNaN(departmentNameOrId as any) && !isNaN(parseFloat(departmentNameOrId)))) {
      deptIds = [parseInt(String(departmentNameOrId), 10)];
    } else {
      const [deptRows] = await connection.execute(
        'SELECT id FROM departments WHERE organization_id = ? AND LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id',
        [orgId, String(departmentNameOrId).trim()]
      );
      deptIds = deptRows.map((row: { id: number | string }) => Number(row.id));
    }

    // Try department-specific rule first, then fallback to global rule (department_id IS NULL)
    let rule = null;
    if (deptIds.length > 0) {
      const marks = deptIds.map(() => '?').join(', ');
      const [deptRules] = await connection.query(
        `SELECT * FROM number_sequences WHERE organization_id = ? AND type = "document" AND department_id IN (${marks}) AND status = "active" ORDER BY department_id, id FOR UPDATE`,
        [orgId, ...deptIds]
      );
      if (deptRules.length > 0) {
        rule = deptRules[0];
      }
    }

    if (!rule) {
      const [globalRules] = await connection.query(
        'SELECT * FROM number_sequences WHERE organization_id = ? AND type = "document" AND department_id IS NULL AND status = "active" FOR UPDATE',
        [orgId]
      );
      if (globalRules.length > 0) {
        rule = globalRules[0];
      }
    }

    if (!rule) {
      return null;
    }

    let nextNumber = (rule.current_number || 0) + 1;
    const cleanPrefix = (rule.prefix || '').replace(/-+$/, '').trim().toUpperCase();
    const digitCount = Math.max(5, Math.min(12, parseInt(rule.digit_count, 10) || 8));
    let padded = String(nextNumber).padStart(digitCount, '0');
    let formatted = `${cleanPrefix}-${padded}`;

    // Conflict prevention check: ensure the document_number is not already taken by any document in the organization
    let attempts = 0;
    while (attempts < 1000) {
      const [existingDoc] = await connection.execute(
        'SELECT document_id FROM documents WHERE organization_id = ? AND document_number = ? LIMIT 1',
        [orgId, formatted]
      );
      if (existingDoc && existingDoc.length > 0) {
        nextNumber++;
        padded = String(nextNumber).padStart(digitCount, '0');
        formatted = `${cleanPrefix}-${padded}`;
        attempts++;
      } else {
        break;
      }
    }

    await connection.execute(
      'UPDATE number_sequences SET current_number = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [nextNumber, rule.id]
    );

    return formatted;
  } catch (err) {
    console.error('Error allocating next document number:', err);
    return null;
  }
}

/**
 * Atomically claim and format the next project number within a transaction.
 * Returns formatted string like "PRJ-000002"
 */
export async function allocateNextProjectNumber(connection: DatabaseExecutor, orgId: number | string, docTitle: string): Promise<string | null> {
  if (!orgId) return null;

  try {
    const [rules] = await connection.query(
      'SELECT * FROM number_sequences WHERE organization_id = ? AND type = "project" AND status = "active" FOR UPDATE',
      [orgId]
    );

    let rule = rules.length > 0 ? rules[0] : null;
    let nextNum = 1;
    let prefix = 'PRJ';
    let digitCount = 6;

    if (rule) {
      nextNum = (rule.current_number || 0) + 1;
      prefix = (rule.prefix || 'PRJ').replace(/-+$/, '').trim().toUpperCase();
      digitCount = Math.max(4, Math.min(12, parseInt(rule.digit_count, 10) || 6));
    }

    let padded = String(nextNum).padStart(digitCount, '0');
    let formatted = `${prefix}-${padded}`;

    // Conflict prevention check: ensure project_number is not already taken by any document in the organization
    let attempts = 0;
    while (attempts < 1000) {
      const [existingDoc] = await connection.execute(
        'SELECT document_id FROM documents WHERE organization_id = ? AND project_number = ? LIMIT 1',
        [orgId, formatted]
      );
      if (existingDoc && existingDoc.length > 0) {
        nextNum++;
        padded = String(nextNum).padStart(digitCount, '0');
        formatted = `${prefix}-${padded}`;
        attempts++;
      } else {
        break;
      }
    }

    if (rule) {
      await connection.execute(
        'UPDATE number_sequences SET current_number = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [nextNum, rule.id]
      );
    } else {
      await connection.execute(
        'INSERT INTO number_sequences (organization_id, type, prefix, digit_count, current_number, status) VALUES (?, "project", ?, ?, ?, "active")',
        [orgId, prefix, digitCount, nextNum]
      );
    }

    // Also record in project_numbers table if not already present
    try {
      const [existingP] = await connection.execute(
        'SELECT id FROM project_numbers WHERE organization_id = ? AND project_number = ? LIMIT 1',
        [orgId, formatted]
      );
      if (!existingP || existingP.length === 0) {
        const projectName = docTitle ? `Project for ${docTitle}`.substring(0, 255) : `Project ${formatted}`;
        await connection.execute(
          'INSERT INTO project_numbers (organization_id, project_number, name, status) VALUES (?, ?, ?, "active")',
          [orgId, formatted, projectName]
        );
      }
    } catch (pe) {
      console.warn('Notice recording project number entry:', (pe as Error).message);
    }

    return formatted;
  } catch (err) {
    console.error('Error allocating next project number:', err);
    return null;
  }
}

/**
 * Atomically claim and format the next cost center number within a transaction.
 * Returns formatted string like "CC-000002"
 */
export async function allocateNextCostCenterNumber(connection: DatabaseExecutor, orgId: number | string, deptName: string): Promise<string | null> {
  if (!orgId) return null;

  try {
    const [rules] = await connection.query(
      'SELECT * FROM number_sequences WHERE organization_id = ? AND type = "cost_center" AND status = "active" FOR UPDATE',
      [orgId]
    );

    let rule = rules.length > 0 ? rules[0] : null;
    let nextNum = 1;
    let prefix = 'CC';
    let digitCount = 6;

    if (rule) {
      nextNum = (rule.current_number || 0) + 1;
      prefix = (rule.prefix || 'CC').replace(/-+$/, '').trim().toUpperCase();
      digitCount = Math.max(4, Math.min(12, parseInt(rule.digit_count, 10) || 6));
    }

    let padded = String(nextNum).padStart(digitCount, '0');
    let formatted = `${prefix}-${padded}`;

    // Conflict prevention check: ensure cost_center_number is not already taken by any document in the organization
    let attempts = 0;
    while (attempts < 1000) {
      const [existingDoc] = await connection.execute(
        'SELECT document_id FROM documents WHERE organization_id = ? AND cost_center_number = ? LIMIT 1',
        [orgId, formatted]
      );
      if (existingDoc && existingDoc.length > 0) {
        nextNum++;
        padded = String(nextNum).padStart(digitCount, '0');
        formatted = `${prefix}-${padded}`;
        attempts++;
      } else {
        break;
      }
    }

    if (rule) {
      await connection.execute(
        'UPDATE number_sequences SET current_number = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [nextNum, rule.id]
      );
    } else {
      await connection.execute(
        'INSERT INTO number_sequences (organization_id, type, prefix, digit_count, current_number, status) VALUES (?, "cost_center", ?, ?, ?, "active")',
        [orgId, prefix, digitCount, nextNum]
      );
    }

    // Also record in cost_center_numbers table if not already present
    try {
      const [existingC] = await connection.execute(
        'SELECT id FROM cost_center_numbers WHERE organization_id = ? AND cost_number = ? LIMIT 1',
        [orgId, formatted]
      );
      if (!existingC || existingC.length === 0) {
        const ccName = deptName ? `Cost Center for ${deptName}`.substring(0, 255) : `Cost Center ${formatted}`;
        await connection.execute(
          'INSERT INTO cost_center_numbers (organization_id, cost_number, name, department, status) VALUES (?, ?, ?, ?, "active")',
          [orgId, formatted, ccName, deptName ? String(deptName).trim() : null]
        );
      }
    } catch (ce) {
      console.warn('Notice recording cost center number entry:', (ce as Error).message);
    }

    return formatted;
  } catch (err) {
    console.error('Error allocating next cost center number:', err);
    return null;
  }
}

/**
 * Gives an existing document its number when it has none yet but has a department.
 *
 * The editor creates the document in the background as soon as the title is typed, which can be before the
 * department is chosen. That first save has no department, so no number was allocated, and later saves only
 * updated the row. Called after every document update: a document that already has a number is left alone.
 * Returns the number that was assigned, or null.
 */
export async function assignDocumentNumberIfMissing(
  pool: { getConnection: () => Promise<any> },
  documentId: string
): Promise<string | null> {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute(
      'SELECT organization_id, department, document_number FROM documents WHERE document_id = ? FOR UPDATE',
      [documentId]
    );
    const doc = rows?.[0];
    if (!doc || doc.document_number || !doc.department) {
      await connection.rollback();
      return null;
    }
    const allocated = await allocateNextDocumentNumber(connection, doc.organization_id, doc.department);
    if (!allocated) {
      await connection.rollback();
      return null;
    }
    await connection.execute('UPDATE documents SET document_number = ? WHERE document_id = ?', [allocated, documentId]);
    await connection.commit();
    return allocated;
  } catch (err) {
    try { await connection.rollback(); } catch (_) { /* nothing to roll back */ }
    console.warn('Notice assigning document number:', (err as Error).message);
    return null;
  } finally {
    connection.release();
  }
}

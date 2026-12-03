// Creates and seeds `roles`, `permissions`, `role_permissions`, `user_roles`
// in the existing Watermelon database (name from backend/.env: DB_NAME).
// Idempotent: safe on every server start. Users without an RBAC assignment
// get one from their legacy users.role value.
import path from "path";
import fs from "fs";
import { MATRIX_ROLE_ROWS, MATRIX_ROW_PERMISSIONS, MATRIX_PERMISSION_KEYS } from "./rbacCatalog";
import { RBAC_ROLES, RBAC_PERMISSIONS, BUILTIN_PERMISSIONS, LEGACY_ROLE_TO_RBAC_KEY } from "./rbacCore";

// Approved out-of-the-box default matrix. The JSON file is the source of
// truth; the catalog is the fallback when the file is unavailable.
function loadDefaultTemplate() {
  try {
    const file = path.join(__dirname, 'rbac-default-template.json');
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (parsed && parsed.permissionsByRole) return parsed.permissionsByRole;
  } catch (error) {
    console.warn('RBAC default template file unreadable, falling back to catalog:', (error as Error).message);
  }
  const fallback: any = {};
  for (const [roleKey, grants] of Object.entries(BUILTIN_PERMISSIONS)) {
    fallback[roleKey] = [...new Set<any>(grants.map(([f, a]) => `${f}.${a}`))].sort();
  }
  return fallback;
}

async function runRbacMigration(poolOrConnection: any) {
  // pg Pool and Client both expose query(); no checkout needed.
  const connection: any = poolOrConnection;
  try {
    // Temporary-access expiry per user. The role backfill below and getEffectiveAccess both read it.
    await connection.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS access_expires_at TIMESTAMP NULL');
    await connection.query(`
      CREATE TABLE IF NOT EXISTS roles (
        id SERIAL PRIMARY KEY,
        role_key VARCHAR(80) NOT NULL UNIQUE,
        name VARCHAR(120) NOT NULL,
        description TEXT NULL,
        is_system BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await connection.query(`
      CREATE TABLE IF NOT EXISTS permissions (
        id SERIAL PRIMARY KEY,
        permission_key VARCHAR(160) NOT NULL UNIQUE,
        resource VARCHAR(80) NOT NULL,
        action VARCHAR(80) NOT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (resource, action)
      )
    `);
    await connection.query(`
      CREATE TABLE IF NOT EXISTS role_permissions (
        role_id INTEGER NOT NULL REFERENCES roles (id) ON DELETE CASCADE,
        permission_id INTEGER NOT NULL REFERENCES permissions (id) ON DELETE CASCADE,
        PRIMARY KEY (role_id, permission_id)
      )
    `);
    await connection.query(`
      CREATE TABLE IF NOT EXISTS user_roles (
        user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        role_id INTEGER NOT NULL REFERENCES roles (id) ON DELETE CASCADE,
        assigned_by INTEGER NULL,
        expires_at TIMESTAMP NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, role_id)
      )
    `);
    await connection.query(
      'CREATE INDEX IF NOT EXISTS idx_user_roles_role ON user_roles (role_id)'
    );
    await connection.query(
      'CREATE INDEX IF NOT EXISTS idx_user_roles_expires ON user_roles (expires_at)'
    );

    for (const role of RBAC_ROLES) {
      await connection.query(
        `INSERT INTO roles (role_key, name, description, is_system) VALUES ($1, $2, $3, true)
         ON CONFLICT (role_key) DO UPDATE SET name = EXCLUDED.name,
           description = EXCLUDED.description, is_system = true`,
        [role.role_key, role.name, role.description]
      );
    }
    for (const permission of RBAC_PERMISSIONS) {
      await connection.query(
        `INSERT INTO permissions (permission_key, resource, action) VALUES ($1, $2, $3)
         ON CONFLICT (permission_key) DO UPDATE SET permission_key = EXCLUDED.permission_key`,
        [permission.permission_key, permission.resource, permission.action]
      );
    }

    const { rows: roleRows }: any = await connection.query('SELECT id, role_key FROM roles');
    const { rows: permissionRows }: any = await connection.query('SELECT id, permission_key FROM permissions');
    const roleIdByKey = new Map<any, any>(roleRows.map((r: any) => [r.role_key, r.id]));
    const permissionIdByKey = new Map<any, any>(permissionRows.map((p: any) => [p.permission_key, p.id]));

    // Seed built-in role_permissions from the access-matrix catalog.
    // Edits saved from the UI survive a restart, including a role saved
    // with zero permissions: "already seeded" is tracked explicitly
    // instead of inferred from row counts. Only Super Admin (platform
    // override) is always rebuilt in full.
    await connection.query(`
      CREATE TABLE IF NOT EXISTS permission_seed_state (
        seed_key VARCHAR(120) PRIMARY KEY,
        seeded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    for (const [roleKey, grants] of Object.entries(BUILTIN_PERMISSIONS)) {
      const roleId = roleIdByKey.get(roleKey);
      if (!roleId) continue;
      if (roleKey !== 'super_admin') {
        const seedKey = `rbac:${roleKey}`;
        const { rows: [marker] }: any = await connection.query(
          'SELECT seed_key FROM permission_seed_state WHERE seed_key = $1', [seedKey]
        );
        const { rows: [existing] }: any = await connection.query(
          'SELECT COUNT(*) AS n FROM role_permissions WHERE role_id = $1', [roleId]
        );
        if (marker || Number(existing.n) > 0) {
          await connection.query(
            'INSERT INTO permission_seed_state (seed_key) VALUES ($1) ON CONFLICT DO NOTHING', [seedKey]
          );
          continue;
        }
        await connection.query(
          'INSERT INTO permission_seed_state (seed_key) VALUES ($1) ON CONFLICT DO NOTHING', [seedKey]
        );
      }
      await connection.query('DELETE FROM role_permissions WHERE role_id = $1', [roleId]);
      const unique = [...new Set<any>(grants.map(([f, a]) => `${f}.${a}`))]
        .filter(key => permissionIdByKey.has(key));
      if (!unique.length) continue;
      const values = unique.map((_, i) => `($${2 * i + 1}, $${2 * i + 2})`).join(', ');
      const params = unique.flatMap(key => [roleId, permissionIdByKey.get(key)]);
      await connection.query(
        `INSERT INTO role_permissions (role_id, permission_id) VALUES ${values}`, params
      );
    }

    // Approved spreadsheet matrix v2: one-time replacement of built-in
    // role grants (the old matrix is obsolete). Each role is applied once
    // via a versioned seed marker; later UI saves are never touched.
    // Super Admin is excluded here because it is always rebuilt in full above.
    const v2Template = loadDefaultTemplate();
    for (const [roleKey, keys] of (Object.entries(v2Template) as [string, any][])) {
      if (roleKey === 'super_admin') continue;
      const roleId = roleIdByKey.get(roleKey);
      if (!roleId) continue;
      const seedKey = `rbac:v2:${roleKey}`;
      const { rows: [v2marker] }: any = await connection.query(
        'SELECT seed_key FROM permission_seed_state WHERE seed_key = $1', [seedKey]
      );
      if (v2marker) continue;
      await connection.query('DELETE FROM role_permissions WHERE role_id = $1', [roleId]);
      const unique = [...new Set<any>(keys as any[])].filter((key: any) => permissionIdByKey.has(key));
      if (unique.length) {
        const values = unique.map((_, i) => `($${2 * i + 1}, $${2 * i + 2})`).join(', ');
        const params = unique.flatMap(key => [roleId, permissionIdByKey.get(key)]);
        await connection.query(
          `INSERT INTO role_permissions (role_id, permission_id) VALUES ${values}`, params
        );
      }
      await connection.query(
        'INSERT INTO permission_seed_state (seed_key) VALUES ($1) ON CONFLICT DO NOTHING', [seedKey]
      );
    }
    console.log('RBAC v2 spreadsheet matrix reseeding checked');

    // Later client changes to the default matrix (v3): Authors and Project Managers may create templates, and the new
    // "Manage Training" / "Data Import" rows. The v2 seed above already ran on existing databases, so only these new
    // permissions are added (once per role, taken from the default template) and everything that was edited in the UI
    // stays untouched. A brand new role (Training Admin) is seeded completely by the v2 loop above.
    const V3_ADDED_PERMISSIONS = ['templates.create', 'training.assign', 'workspace.data_import'];
    for (const [roleKey, keys] of (Object.entries(v2Template) as [string, any][])) {
      if (roleKey === 'super_admin') continue;
      const roleId = roleIdByKey.get(roleKey);
      if (!roleId) continue;
      const seedKey = `rbac:v3:added-permissions:${roleKey}`;
      const { rows: [grantMarker] }: any = await connection.query(
        'SELECT seed_key FROM permission_seed_state WHERE seed_key = $1', [seedKey]
      );
      if (grantMarker) continue;
      for (const permissionKey of V3_ADDED_PERMISSIONS) {
        const permissionId = permissionIdByKey.get(permissionKey);
        if (!permissionId || !(keys as any[]).includes(permissionKey)) continue;
        await connection.query(
          'INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
          [roleId, permissionId]
        );
      }
      await connection.query(
        'INSERT INTO permission_seed_state (seed_key) VALUES ($1) ON CONFLICT DO NOTHING', [seedKey]
      );
    }

    // v4: Mango's own routes (templates list, tasks, notifications, departments, numbering, references, task comments,
    // gantt, template review...) need permissions that the client's original matrix never granted to anyone except
    // Super Admin, so every other role got 403 on them. The permissions below are added once per role (taken from the
    // default template); nothing is removed and anything already edited in the RBAC UI stays as it is.
    // (Only permissions that the RBAC dashboard matrix shows are seeded: the others are not checked by the backend.)
    const V4_ADDED_PERMISSIONS = [
      'templates.edit', 'templates.review', 'templates.comment', 'templates.approve', 'documents.edit'
    ];
    for (const [roleKey, keys] of (Object.entries(v2Template) as [string, any][])) {
      if (roleKey === 'super_admin') continue;
      const roleId = roleIdByKey.get(roleKey);
      if (!roleId) continue;
      // Marker names must be unique: an older migration already used `rbac:v4:` / `rbac:v5:` on existing databases, so
      // those seeds would be skipped silently.
      const seedKey = `rbac:mango-a:added-permissions:${roleKey}`;
      const { rows: [v4Marker] }: any = await connection.query(
        'SELECT seed_key FROM permission_seed_state WHERE seed_key = $1', [seedKey]
      );
      if (v4Marker) continue;
      for (const permissionKey of V4_ADDED_PERMISSIONS) {
        const permissionId = permissionIdByKey.get(permissionKey);
        if (!permissionId || !(keys as any[]).includes(permissionKey)) continue;
        await connection.query(
          'INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
          [roleId, permissionId]
        );
      }
      await connection.query(
        'INSERT INTO permission_seed_state (seed_key) VALUES ($1) ON CONFLICT DO NOTHING', [seedKey]
      );
    }

    // v5: opening a document's attachments (documents.file_access) was held only by Temp View, so authors, reviewers and
    // everyone else with documents.view got 403 on their own documents' files. Added once per role from the default
    // template; edits made in the RBAC UI are left alone.
    const V5_ADDED_PERMISSIONS = ['documents.file_access'];
    for (const [roleKey, keys] of (Object.entries(v2Template) as [string, any][])) {
      if (roleKey === 'super_admin') continue;
      const roleId = roleIdByKey.get(roleKey);
      if (!roleId) continue;
      const seedKey = `rbac:mango-b:added-permissions:${roleKey}`;
      const { rows: [v5Marker] }: any = await connection.query(
        'SELECT seed_key FROM permission_seed_state WHERE seed_key = $1', [seedKey]
      );
      if (v5Marker) continue;
      for (const permissionKey of V5_ADDED_PERMISSIONS) {
        const permissionId = permissionIdByKey.get(permissionKey);
        if (!permissionId || !(keys as any[]).includes(permissionKey)) continue;
        await connection.query(
          'INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
          [roleId, permissionId]
        );
      }
      await connection.query(
        'INSERT INTO permission_seed_state (seed_key) VALUES ($1) ON CONFLICT DO NOTHING', [seedKey]
      );
    }

    // v6: reviewers / approvers edit document and template content (tracked changes) and hand their own review to someone
    // else, but their role had none of documents.edit, templates.edit, tasks.reassign_own. Added once for that role only;
    // edits made in the RBAC UI are left alone.
    const V6_REVIEWER_PERMISSIONS = ['documents.edit', 'templates.edit', 'tasks.reassign_own'];
    {
      const reviewerRoleId = roleIdByKey.get('review_approval');
      const seedKey = 'rbac:v6:added-permissions:review_approval';
      const { rows: [v6Marker] }: any = reviewerRoleId
        ? await connection.query('SELECT seed_key FROM permission_seed_state WHERE seed_key = $1', [seedKey])
        : { rows: [undefined] };
      if (reviewerRoleId && !v6Marker) {
        for (const permissionKey of V6_REVIEWER_PERMISSIONS) {
          const permissionId = permissionIdByKey.get(permissionKey);
          if (!permissionId) continue;
          await connection.query(
            'INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
            [reviewerRoleId, permissionId]
          );
        }
        await connection.query(
          'INSERT INTO permission_seed_state (seed_key) VALUES ($1) ON CONFLICT DO NOTHING', [seedKey]
        );
      }
    }

    // Invitations remember the RBAC role chosen by the inviter; it is given to the person when the invitation is approved.
    await connection.query('ALTER TABLE invited_users ADD COLUMN IF NOT EXISTS rbac_role_key VARCHAR(80)');

    // v7: earlier seeds (v4) also granted permissions that the RBAC dashboard matrix does not show, so a super admin could
    // not see or change them, and the backend no longer checks them (every route is mapped to a matrix permission).
    // Remove those grants once from the built-in roles. Matrix permissions are never touched here.
    {
      const seedKey = 'rbac:v7:removed-hidden-grants';
      const { rows: [v7Marker] }: any = await connection.query(
        'SELECT seed_key FROM permission_seed_state WHERE seed_key = $1', [seedKey]
      );
      if (!v7Marker) {
        const HIDDEN_GRANTS_TO_REMOVE = [
          'templates.view', 'tasks.view', 'tasks.create', 'tasks.edit', 'workspace.view', 'organizations.view',
          'organizations.create', 'organizations.edit', 'numbering.view', 'numbering.create', 'numbering.edit',
          'references.view', 'references.create', 'calendar.create', 'calendar.edit', 'calendar.delete',
          'documents.export', 'training.create', 'training.edit', 'training.delete'
        ];
        await connection.query(
          `DELETE FROM role_permissions
           WHERE permission_id IN (SELECT id FROM permissions WHERE permission_key = ANY($1::text[]))
             AND role_id IN (SELECT id FROM roles WHERE role_key <> 'super_admin' AND is_system = TRUE)`,
          [HIDDEN_GRANTS_TO_REMOVE]
        );
        await connection.query(
          'INSERT INTO permission_seed_state (seed_key) VALUES ($1) ON CONFLICT DO NOTHING', [seedKey]
        );
      }
    }

    // v8: the template API is now guarded by templates.view itself (client notes of 2026-11-18: "Gate template API by
    // templates.view, 403 otherwise"; "Hide Templates by templates.view permission, not role key"). The v7 clean-up above had
    // removed that grant, so every role that works with templates gets it back once: Org Admin, Author, Approver/Reviewer,
    // Project Manager and People Manager (they could open templates before). View Only never gets it. Later edits in the RBAC
    // dashboard are left alone.
    {
      const seedKey = 'rbac:v8:templates-view-matrix-row';
      const { rows: [v8Marker] }: any = await connection.query(
        'SELECT seed_key FROM permission_seed_state WHERE seed_key = $1', [seedKey]
      );
      const templatesViewId = permissionIdByKey.get('templates.view');
      if (!v8Marker && templatesViewId) {
        for (const roleKey of ['org_admin', 'author', 'review_approval', 'project_manager', 'people_manager']) {
          const roleId = roleIdByKey.get(roleKey);
          if (!roleId) continue;
          await connection.query(
            'INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
            [roleId, templatesViewId]
          );
        }
        await connection.query(
          'INSERT INTO permission_seed_state (seed_key) VALUES ($1) ON CONFLICT DO NOTHING', [seedKey]
        );
      }
    }

    // v9: the client sent the RBAC matrix they want as the default (2026-11-20). The matrix-managed grants of the built-in
    // roles are set to exactly those ticks once (other grants stay); edits made later in the dashboard are left alone.
    {
      const seedKey = 'rbac:v9:client-default-matrix';
      const { rows: [v9Marker] }: any = await connection.query(
        'SELECT seed_key FROM permission_seed_state WHERE seed_key = $1', [seedKey]
      );
      if (!v9Marker) {
        for (const [roleKey, rows] of Object.entries(MATRIX_ROLE_ROWS)) {
          const roleId = roleIdByKey.get(roleKey);
          if (!roleId) continue;
          const wanted = new Set(rows.flatMap(row => MATRIX_ROW_PERMISSIONS[row]));
          const wantedIds: number[] = [];
          const unwantedIds: number[] = [];
          for (const key of MATRIX_PERMISSION_KEYS) {
            const id = permissionIdByKey.get(key);
            if (!id) continue;
            (wanted.has(key) ? wantedIds : unwantedIds).push(id);
          }
          if (unwantedIds.length) {
            await connection.query(
              'DELETE FROM role_permissions WHERE role_id = $1 AND permission_id = ANY($2::int[])', [roleId, unwantedIds]
            );
          }
          for (const id of wantedIds) {
            await connection.query(
              'INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [roleId, id]
            );
          }
        }
        await connection.query(
          'INSERT INTO permission_seed_state (seed_key) VALUES ($1) ON CONFLICT DO NOTHING', [seedKey]
        );
      }
    }

    // Align live Consultant role_permissions with the client default matrix screenshot (View Document enabled).
    {
      const seedKey = 'rbac:v10:consultant-view-document';
      const { rows: [v10Marker] }: any = await connection.query(
        'SELECT seed_key FROM permission_seed_state WHERE seed_key = $1', [seedKey]
      );
      if (!v10Marker) {
        const consultantRoleId = roleIdByKey.get('consultant');
        const docViewPermId = permissionIdByKey.get('documents.view');
        if (consultantRoleId && docViewPermId) {
          await connection.query(
            'INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
            [consultantRoleId, docViewPermId]
          );
        }
        await connection.query(
          'INSERT INTO permission_seed_state (seed_key) VALUES ($1) ON CONFLICT DO NOTHING', [seedKey]
        );
      }
    }

    // Each Training row of the RBAC matrix now guards its own part of the training module, so the roles that already used
    // those parts (Org Admin: everything; managers: reports, records, assignments) get the rows once. Later edits in the
    // RBAC dashboard are not touched.
    {
      const TRAINING_ROWS_BY_ROLE: Record<string, string[]> = {
        org_admin: ['training.curriculum', 'training.content_catalog', 'training.class_library', 'training.assignments',
          'training.training_matrix', 'training.training_reports', 'training.training_records', 'training.numbering_rule'],
        project_manager: ['training.training_reports', 'training.training_records', 'training.assignments'],
        people_manager: ['training.training_reports', 'training.training_records', 'training.assignments'],
      };
      for (const [roleKey, keys] of Object.entries(TRAINING_ROWS_BY_ROLE)) {
        const roleId = roleIdByKey.get(roleKey);
        if (!roleId) continue;
        const seedKey = `rbac:mango-c:training-rows:${roleKey}`;
        const { rows: [trainingRowsMarker] }: any = await connection.query(
          'SELECT seed_key FROM permission_seed_state WHERE seed_key = $1', [seedKey]
        );
        if (trainingRowsMarker) continue;
        for (const permissionKey of keys) {
          const permissionId = permissionIdByKey.get(permissionKey);
          if (!permissionId) continue;
          await connection.query(
            'INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
            [roleId, permissionId]
          );
        }
        await connection.query(
          'INSERT INTO permission_seed_state (seed_key) VALUES ($1) ON CONFLICT DO NOTHING', [seedKey]
        );
      }
    }

    // Temp View assignment columns on users (approved document + extra hours).
    await connection.query(
      'ALTER TABLE users ADD COLUMN IF NOT EXISTS temp_view_document_id VARCHAR(255)'
    );
    await connection.query(
      'ALTER TABLE users ADD COLUMN IF NOT EXISTS temp_view_extra_hours SMALLINT'
    );
    await connection.query(
      'ALTER TABLE users ADD COLUMN IF NOT EXISTS temp_view_expires_at TIMESTAMP'
    );

    // Consultant binding: the one in-review document this external reviewer may work on.
    await connection.query(
      'ALTER TABLE users ADD COLUMN IF NOT EXISTS consultant_document_id VARCHAR(255)'
    );

    // Consultant profile fields shown on the Approval tab. Nullable: only set for consultants.
    await connection.query(
      'ALTER TABLE users ADD COLUMN IF NOT EXISTS company VARCHAR(255)'
    );
    await connection.query(
      'ALTER TABLE users ADD COLUMN IF NOT EXISTS address VARCHAR(500)'
    );

    // Approved out-of-the-box default snapshot from
    // rbac-default-template.json. Replaced whenever the file template
    // changes (old matrices are obsolete); never written by UI saves.
    await connection.query(`
      CREATE TABLE IF NOT EXISTS rbac_default_permissions (
        role_key VARCHAR(80) NOT NULL,
        permission_key VARCHAR(160) NOT NULL,
        PRIMARY KEY (role_key, permission_key)
      )
    `);
    // Trial/permanent save history for the RBAC matrix.
    await connection.query(`
      CREATE TABLE IF NOT EXISTS rbac_matrix_saves (
        id SERIAL PRIMARY KEY,
        save_mode VARCHAR(20) NOT NULL DEFAULT 'permanent',
        expires_at TIMESTAMP NULL,
        created_by INTEGER NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    const { rows: existingDefaults }: any = await connection.query(
      'SELECT role_key, permission_key FROM rbac_default_permissions'
    );
    const template = loadDefaultTemplate();
    const sameDefaults =
      existingDefaults.length ===
        Object.values(template).reduce((sum: number, keys: any) => sum + keys.length, 0) &&
      existingDefaults.every((row: any) =>
        (template[row.role_key] || []).includes(row.permission_key)
      );
    if (!sameDefaults) {
      await connection.query('DELETE FROM rbac_default_permissions');
      const values = [];
      const params = [];
      for (const [roleKey, keys] of (Object.entries(template) as [string, any][])) {
        for (const key of keys) {
          values.push(`($${params.length + 1}, $${params.length + 2})`);
          params.push(roleKey, key);
        }
      }
      if (values.length) {
        await connection.query(
          `INSERT INTO rbac_default_permissions (role_key, permission_key) VALUES ${values.join(', ')} ON CONFLICT DO NOTHING`,
          params
        );
      }
      console.log('RBAC default template replaced: rbac_default_permissions now matches the approved spreadsheet');
    } else {
      console.log('RBAC default template already current');
    }

    // Backfill user_roles from the legacy users.role value. Never removes rows.
    // The system role is never backfilled: legacy users.role = 'system' rows are skipped entirely.
    for (const [legacyRole, roleKey] of Object.entries(LEGACY_ROLE_TO_RBAC_KEY)) {
      if (legacyRole === 'system') continue;
      const roleId = roleIdByKey.get(roleKey);
      if (!roleId) continue;
      // Only users that have no RBAC role at all get one from their legacy role. The old query added the legacy-mapped
      // role to EVERY user on every start, so a person given another RBAC role (say Training Admin, legacy "viewer")
      // silently also got View Only back. Since permissions of all of a user's roles are merged, that would be
      // privilege creep.
      await connection.query(
        `INSERT INTO user_roles (user_id, role_id, expires_at)
         SELECT u.id, $1, u.access_expires_at FROM users u
         WHERE u.role = $2
           AND NOT EXISTS (SELECT 1 FROM user_roles existing WHERE existing.user_id = u.id)
         ON CONFLICT DO NOTHING`,
        [roleId, legacyRole]
      );
    }


    console.log('RBAC migration completed: roles, permissions, role_permissions, user_roles ready');
  } finally {
    // No checkout was taken; nothing to release.
  }
}

export { runRbacMigration, loadDefaultTemplate };

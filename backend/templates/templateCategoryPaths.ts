// Template categories form a folder tree. Each category stores its path as "rootId/childId/grandchildId" in
// template_categories.folder_path. These helpers build that path, guard against cycles and fix the paths of
// all descendants when a category moves.
import databasePool from "../config/databasePool";
import type { DatabaseExecutor } from "../types/databasePool";
import type { TemplateCategoryRow } from "../types/databaseRows";

type CategoryId = number | string;

/** Path of a category = its parent's stored path + its own id. A category without a parent is just its id. */
export async function calculateFolderPath(
  categoryId: CategoryId,
  parentCategoryId: CategoryId | null | undefined,
  connection?: DatabaseExecutor | null
): Promise<string> {
  const db = connection || databasePool;

  if (!parentCategoryId) {
    return categoryId.toString();
  }

  const query = `
    SELECT folder_path FROM template_categories
    WHERE category_id = ?
  `;

  const [results] = await db.execute<Pick<TemplateCategoryRow, "folder_path">[]>(query, [parentCategoryId]);

  if (results.length === 0 || !results[0].folder_path) {
    return categoryId.toString();
  }

  return `${results[0].folder_path}/${categoryId}`;
}

/** Same path, built in memory from a list of all categories (no database call). */
export function buildFolderPath(
  category: Pick<TemplateCategoryRow, "category_id" | "parent_category_id">,
  allCategories: Pick<TemplateCategoryRow, "category_id" | "parent_category_id">[]
): string {
  if (!category.parent_category_id) {
    return category.category_id.toString();
  }

  const parentIds: CategoryId[] = [];
  let currentCategory = category;

  // Build path by traversing up the hierarchy
  while (currentCategory.parent_category_id) {
    parentIds.unshift(currentCategory.category_id);
    const nextParent = allCategories.find((c) => c.category_id === currentCategory.parent_category_id);
    if (!nextParent) break;
    currentCategory = nextParent;
  }

  // Add the root parent
  parentIds.unshift(currentCategory.category_id);

  return parentIds.join("/");
}

/** True when moving `categoryId` under `parentId` would make the category its own ancestor. */
export async function checkCircularReference(categoryId: CategoryId, parentId: CategoryId): Promise<boolean> {
  // Get all ancestors of the potential parent
  const ancestors = await getCategoryAncestors(parentId);
  // If the category ID is in the ancestors, it would create a circular reference
  return ancestors.some((ancestor) => ancestor.category_id.toString() === categoryId.toString());
}

/** All ancestors of a category, nearest first. */
export async function getCategoryAncestors(categoryId: CategoryId): Promise<{ category_id: CategoryId }[]> {
  const ancestors: { category_id: CategoryId }[] = [];
  let currentId: CategoryId | null = categoryId;

  while (currentId) {
    const query = `
      SELECT parent_category_id FROM template_categories
      WHERE category_id = ?
    `;

    // (explicit type: the loop below reassigns currentId from this very result)
    const [results]: [Pick<TemplateCategoryRow, "parent_category_id">[], unknown] =
      await databasePool.execute<Pick<TemplateCategoryRow, "parent_category_id">[]>(query, [currentId]);

    if (results.length === 0 || !results[0].parent_category_id) {
      break;
    }

    const parentId: CategoryId = results[0].parent_category_id;
    currentId = parentId;
    ancestors.push({ category_id: parentId });
  }

  return ancestors;
}

/** Update paths of all child categories when a parent's path changes (recursive). */
export async function updateChildrenPaths(parentId: CategoryId, connection?: DatabaseExecutor | null): Promise<void> {
  const db = connection || databasePool;

  // Get direct children
  const childrenQuery = `
    SELECT category_id, parent_category_id FROM template_categories
    WHERE parent_category_id = ?
  `;

  const [children] = await db.execute<Pick<TemplateCategoryRow, "category_id" | "parent_category_id">[]>(childrenQuery, [parentId]);

  for (const child of children) {
    // Calculate new path for this child
    const newPath = await calculateFolderPath(child.category_id, child.parent_category_id, db);

    // Update the child's path
    const updateQuery = `
      UPDATE template_categories
      SET folder_path = ?
      WHERE category_id = ?
    `;

    await db.execute(updateQuery, [newPath, child.category_id]);

    // Recursively update all descendants
    await updateChildrenPaths(child.category_id, db);
  }
}

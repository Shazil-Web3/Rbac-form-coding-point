// Registers the document routes: everyday CRUD first, then the review / approval workflow.
import type { ServerDependencies } from "../types/serverDependencies";
import { registerCoreDocumentRoutes } from "./documentRoutes";
import { registerDocumentWorkflowRoutes } from "./documentWorkflowRoutes";
import { registerRelatedDocumentsRoutes } from "./relatedDocumentsRoutes";

export function registerDocumentRoutes(dependencies: ServerDependencies): void {
  registerCoreDocumentRoutes(dependencies);
  registerDocumentWorkflowRoutes(dependencies);
  registerRelatedDocumentsRoutes(dependencies);
}

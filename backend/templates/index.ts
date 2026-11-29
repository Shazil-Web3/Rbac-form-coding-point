// Registers the template routes: everyday CRUD first, then the review / approval workflow.
import type { ServerDependencies } from "../types/serverDependencies";
import { registerCoreTemplateRoutes } from "./templateRoutes";
import { registerTemplateWorkflowRoutes } from "./templateWorkflowRoutes";

export function registerTemplateRoutes(dependencies: ServerDependencies): void {
  registerCoreTemplateRoutes(dependencies);
  registerTemplateWorkflowRoutes(dependencies);
}

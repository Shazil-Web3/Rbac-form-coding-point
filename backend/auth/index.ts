// Registers every account / organization route group: login & users, tasks, organization setup, numbering settings.
import type { ServerDependencies } from "../types/serverDependencies";
import { registerUserRoutes } from "./userAuthRoutes";
import { registerTaskRoutes } from "./taskRoutes";
import { registerOrgRoutes } from "./organizationRoutes";
import { registerNumberRoutes } from "./documentNumberingRoutes";

export function registerAuthRoutes(dependencies: ServerDependencies): void {
  registerUserRoutes(dependencies);
  registerTaskRoutes(dependencies);
  registerOrgRoutes(dependencies);
  registerNumberRoutes(dependencies);
}

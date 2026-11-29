// Sets up all real-time (Socket.IO) features: login check for sockets, then template and document collaboration.
import { classifySocketEvent, requireAuthenticatedSockets, requireSocketEventPermissions } from "./socketAuthentication";
import { registerTemplateCollaboration } from "./templateCollaboration";
import { registerDocumentCollaboration } from "./documentCollaboration";
import type { AuthenticatedSocket, CollaborationDependencies } from "../types/socketEvents";

export function registerCollaboration({ io, pool }: CollaborationDependencies): void {
  requireAuthenticatedSockets(io, pool);

  io.on("connection", (socket: AuthenticatedSocket) => {
    requireSocketEventPermissions(socket, pool);
    registerTemplateCollaboration(socket, { io, pool });
    registerDocumentCollaboration(socket, { io, pool });
  });
}

export { classifySocketEvent };

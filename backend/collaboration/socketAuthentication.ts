// Socket.IO login check: every connection must bring a valid access token (handshake `auth.token`
// or an `Authorization: Bearer ...` header). The same rules as the HTTP authenticateToken middleware apply:
// the user must exist, be active, and carry the current token_version. On success `socket.user` is set.
import jwt from "jsonwebtoken";
import type { Server as SocketIoServer } from "socket.io";
import type { DatabasePool } from "../types/databasePool";
import type { UserRow } from "../types/databaseRows";
import type { AccessTokenPayload, UserRole } from "../types/authenticatedUser";
import type { AuthenticatedSocket } from "../types/socketEvents";
import { canAccess, getEffectiveAccess, getEffectiveRole } from "../access/accessControl";

/** Which permission a socket event needs: template events -> templates.*, everything else -> documents.*. */
export function classifySocketEvent(eventName: unknown): { feature: string; action: string } {
  const event = String(eventName || "").toLowerCase();
  const feature = event.includes("template") ? "templates" : "documents";
  let action = "view";

  if (/comment|suggestion|review|adddocelements/.test(event)) {
    action = "review";
  } else if (/content|textchange|element|delete/.test(event)) {
    action = "edit";
  }

  return { feature, action };
}

export function requireAuthenticatedSockets(io: SocketIoServer, pool: DatabasePool): void {
  io.use(async (socket: AuthenticatedSocket, next) => {
    try {
      let token = socket.handshake.auth?.token;
      if (!token && socket.handshake.headers?.authorization) {
        const authHeader = socket.handshake.headers.authorization;
        token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : authHeader;
      }

      if (!token) {
        return next(new Error("Authentication error: Access token required"));
      }

      const decoded = jwt.verify(token, process.env.ACCESS_SECRET, {
        algorithms: ["HS256"],
      }) as AccessTokenPayload;

      const targetUserId = decoded.userId || decoded.sub;
      if (!targetUserId) {
        return next(new Error("Authentication error: Invalid token claims"));
      }

      const [users] = await pool.execute<Pick<UserRow, "id" | "email" | "organization_id" | "role" | "status" | "token_version">[]>(
        "SELECT id, email, organization_id, role, status, token_version FROM users WHERE id = ?",
        [targetUserId]
      );

      if (!users || users.length === 0) {
        return next(new Error("Authentication error: User not found"));
      }

      const user = users[0];
      if (user.status !== "active") {
        return next(new Error("Authentication error: Account is deactivated or inactive"));
      }

      // A password change / logout-everywhere bumps token_version and kills older tokens.
      if (decoded.token_version !== undefined && Number(decoded.token_version) !== Number(user.token_version)) {
        return next(new Error("Authentication error: Session invalidated"));
      }

      // RBAC: what this user may do (roles and permissions come from the rbac tables, see access/accessControl.ts).
      const access = await getEffectiveAccess(pool.raw, user);
      if (access.expired) {
        return next(new Error("Authentication error: Access assignment expired"));
      }

      socket.user = {
        userId: user.id,
        id: user.id,
        email: user.email,
        organization_id: user.organization_id,
        orgId: user.organization_id,
        role: getEffectiveRole(user.role, access.accessLevel?.key, access.isSuperAdmin) as UserRole,
        legacyRole: user.role as UserRole,
        token_version: user.token_version,
        accessLevel: access.accessLevel,
        permissions: access.permissions,
        isSuperAdmin: access.isSuperAdmin,
        accessExpiresAt: access.expiresAt,
      };

      next();
    } catch (err) {
      if ((err as Error).name === "TokenExpiredError") {
        return next(new Error("Authentication error: Access token expired"));
      }
      return next(new Error("Authentication error: Invalid or expired token"));
    }
  });
}

// Permission check on every event a connected socket sends. The permissions are read again for each event, so a role
// that was changed or expired while the socket stayed open takes effect straight away.
export function requireSocketEventPermissions(socket: AuthenticatedSocket, pool: DatabasePool): void {
  socket.use(async ([eventName, ...args], next) => {
    let access;
    try {
      access = await getEffectiveAccess(pool.raw, {
        id: socket.user?.userId,
        email: socket.user?.email,
        role: socket.user?.legacyRole,
      });
    } catch (error) {
      console.error("Failed to validate collaboration access:", error);
      return next(new Error("Socket access validation failed"));
    }

    if (access.inactive || access.expired || Number(access.tokenVersion) !== Number(socket.user?.token_version)) {
      socket.emit("accessDenied", {
        error: "Access is no longer active. Reconnect after your access has been updated.",
      });
      socket.disconnect(true);
      return next(new Error("Socket access expired or revoked"));
    }

    const requiredPermission = classifySocketEvent(eventName);
    const hasSocketPerm =
      access.isSuperAdmin ||
      canAccess(access.permissions, requiredPermission.feature, requiredPermission.action) ||
      (requiredPermission.action === "review" && canAccess(access.permissions, requiredPermission.feature, "comment"));
    if (hasSocketPerm) {
      return next();
    }

    const denial = {
      error: "Access denied: permission required",
      requiredPermission: `${requiredPermission.feature}.${requiredPermission.action}`,
    };
    const acknowledge = args.slice().reverse().find((arg) => typeof arg === "function");
    if (acknowledge) {
      acknowledge(denial);
    } else {
      socket.emit("accessDenied", denial);
    }
    return next(new Error("Socket event permission required"));
  });
}

// Creates the Socket.IO server on top of the HTTP server, with the same allowed origins as the REST API.
import { Server as SocketIoServer } from "socket.io";
import type { Server as HttpServer } from "http";
import { originResolver } from "./config/allowedOrigins";

export function createSocketServer(httpServer: HttpServer): SocketIoServer {
  return new SocketIoServer(httpServer, {
    cors: {
      origin: originResolver("Socket.IO origin resolver"),
      methods: ["GET", "POST"],
    },
  });
}

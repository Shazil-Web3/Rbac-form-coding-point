import { io } from "socket.io-client";
import { createSocketDebugger } from './SocketDebug';
import { useState, useEffect } from 'react';

// In development the debugger is also exposed on window for use in the browser console.
declare global {
  interface Window {
    socketDebugger?: ReturnType<typeof createSocketDebugger>;
  }
}

const getAccessToken = (): string => {
  try {
    const savedTokens = localStorage.getItem('auth_tokens');
    if (savedTokens) {
      const parsed = JSON.parse(savedTokens);
      if (parsed?.accessToken) return parsed.accessToken;
    }
  } catch (e) {}
  return '';
};

// Create socket connection with proper configuration
export const socket = io(process.env.REACT_APP_SERVER_URL || "http://localhost:5000", {
  transports: ["websocket", "polling"],
  timeout: 20000,
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 5000,
  forceNew: false,
  autoConnect: true,
  auth: (cb) => {
    cb({ token: getAccessToken() });
  }
});

export const useSocketStatus = () => {
  const [isConnected, setIsConnected] = useState(socket.connected);

  useEffect(() => {
    // Sync immediately with current socket state and kick off reconnect if needed
    setIsConnected(socket.connected);
    if (!socket.connected && !socket.active && getAccessToken()) {
      socket.connect();
    }

    const onConnect = () => setIsConnected(true);
    // 'reconnect' fires on the Manager (socket.io), not on the Socket: subscribing it on
    // `socket` never fires, which left the disconnect banner stuck after a backend restart.
    const onReconnect = () => setIsConnected(true);
    const onDisconnect = () => setIsConnected(false);
    const onConnectError = () => setIsConnected(false);

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('connect_error', onConnectError);
    socket.io.on('reconnect', onReconnect);

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('connect_error', onConnectError);
      socket.io.off('reconnect', onReconnect);
    };
  }, []);

  return isConnected;
};

// Helper to manually update socket auth token when user logs in or refreshes token
export const updateSocketAuth = (token?: string | null) => {
  socket.auth = (cb) => {
    cb({ token: token || getAccessToken() });
  };
  if (!socket.connected) {
    socket.connect();
  }
};

// Initialize debugger for development
export const socketDebugger = createSocketDebugger(socket);

// Add connection event listeners for debugging
socket.on('connect', () => {
  console.log('✅ Socket connected:', socket.id);
  socketDebugger.log('connect', 'Socket connection established', { 
    socketId: socket.id,
    transport: socket.io.engine?.transport?.name 
  });
});

socket.on('disconnect', (reason) => {
  console.log('❌ Socket disconnected:', reason);
  socketDebugger.log('disconnect', 'Socket disconnected', { reason });
});

socket.on('connect_error', (error) => {
  console.error('🔌 Socket connection error:', error);
  socketDebugger.log('error', 'Socket connection error', { 
    error: error.message,
    stack: error.stack 
  });
});

socket.on('reconnect', (attemptNumber: number) => {
  console.log('🔄 Socket reconnected after', attemptNumber, 'attempts');
  socketDebugger.log('success', 'Socket reconnected', { attemptNumber });
});

socket.on('reconnect_attempt', (attemptNumber: number) => {
  socket.auth = { token: getAccessToken() };
  console.log('🔄 Attempting to reconnect...', attemptNumber);
  socketDebugger.log('info', 'Attempting to reconnect', { attemptNumber });
});

// Make debugger globally available for debugging in console
if (process.env.NODE_ENV === 'development') {
  window.socketDebugger = socketDebugger;
  console.log('🔍 Socket debugger available at window.socketDebugger');
  console.log('- Use socketDebugger.getDebugInfo() to get current debug info');
  console.log('- Use socketDebugger.exportLogs() to export debug logs');
}

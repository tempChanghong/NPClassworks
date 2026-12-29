// Lightweight reusable Socket.IO client singleton
// - Uses the explicit development/build API origin, or the current origin
// - Exposes join/leave helpers and event on/off wrappers

import {io} from 'socket.io-client';
import {recordDiagnosticEvent, recordDiagnosticSnapshot} from '@/utils/localDiagnostics';
import {getServerUrl} from './serverUrl';
export {getServerUrl} from './serverUrl';

let socket = null;
let connectedDomain = null;
const listeners = new Set();
const connectionListeners = new Set();
let connectionIssueActive = false;
let credentialProvider = () => ({});

export function setSocketCredentialProvider(provider) { credentialProvider = provider; }
export function refreshSocketCredentials() {
  if (socket?.connected) socket.emit("update-credentials", credentialProvider());
}

function connectionSnapshot() {
  return {
    connected: Boolean(socket?.connected),
    reconnecting: Boolean(socket && !socket.connected),
  };
}

function notifyConnectionListeners() {
  const state = connectionSnapshot();
  connectionListeners.forEach((handler) => handler(state));
}

export function getSocket() {
  const serverUrl = getServerUrl();
  if (!socket || connectedDomain !== serverUrl) {
    if (socket) {
      try {
        socket.disconnect();
      } catch (e) {
        void e; // ignore
      }
      socket = null;
    }
    connectedDomain = serverUrl;

    socket = io(serverUrl, {transports:  ["polling","websocket"], auth: done => done(credentialProvider())});
    socket.on("connect", () => {
      notifyConnectionListeners();
      recordDiagnosticSnapshot("realtime", {connected: true, transport: socket.io.engine?.transport?.name || "unknown"});
      if (connectionIssueActive) {
        recordDiagnosticEvent({category: "REALTIME", severity: "INFO", code: "SOCKET_RECOVERED", message: "实时连接已经恢复"});
        connectionIssueActive = false;
      }
    });
    socket.on("disconnect", (reason) => {
      notifyConnectionListeners();
      recordDiagnosticSnapshot("realtime", {connected: false, reason});
      if (reason === "io client disconnect") return;
      connectionIssueActive = true;
      recordDiagnosticEvent({
        category: "REALTIME",
        severity: "WARNING",
        code: "SOCKET_DISCONNECTED",
        message: "实时连接已中断，客户端将自动重连",
        context: {reason},
      });
    });
    socket.on("connect_error", (error) => {
      notifyConnectionListeners();
      connectionIssueActive = true;
      recordDiagnosticSnapshot("realtime", {connected: false, error: error?.message || "连接失败"});
      recordDiagnosticEvent({
        category: "REALTIME",
        severity: "ERROR",
        code: "SOCKET_CONNECT_ERROR",
        message: error?.message || "实时连接失败",
        context: {serverOrigin: (() => { try { return new URL(serverUrl).origin; } catch { return ""; } })()},
      });
    });
    socket.on("workspaces-join-error", (error) => {
      recordDiagnosticEvent({category: "REALTIME", severity: "WARNING", code: "WORKSPACE_JOIN_FAILED",
        message: "实时订阅未完成，请尝试刷新页面", context: {reason: error?.reason || "unknown"}});
    });
    socket.on("workspaces-joined", (result) => {
      if (result?.rejectedWorkspaceIds?.length) recordDiagnosticEvent({category: "REALTIME", severity: "WARNING",
        code: "WORKSPACE_JOIN_REJECTED", message: "部分班级未能订阅实时更新",
        context: {rejectedCount: result.rejectedWorkspaceIds.length}});
    });

    // Re-attach previously registered event handlers on new socket instance
    listeners.forEach(({event, handler}) => {
      socket.on(event, handler);
    });
  }
  return socket;
}

export function on(event, handler) {
  const s = getSocket();
  s.on(event, handler);
  listeners.add({event, handler});
  return () => off(event, handler);
}

export function off(event, handler) {
  if (!socket) return;
  socket.off(event, handler);
  // Remove only matching entry
  for (const item of Array.from(listeners)) {
    if (item.event === event && item.handler === handler) {
      listeners.delete(item);
    }
  }
}

export function joinWorkspaces(workspaceIds, {connectedOnly = false} = {}) {
  if (!Array.isArray(workspaceIds) || workspaceIds.length === 0) return;
  const ids = [...new Set(workspaceIds.filter(id => typeof id === 'string').map(id => id.trim()).filter(Boolean))];
  if (!ids.length) return;
  const s = getSocket();
  if (connectedOnly && !s.connected) return false;
  // The server limits each join request to 20, not the total subscribed rooms.
  for (let offset = 0; offset < ids.length; offset += 20) {
    s.emit('join-workspaces', {workspaceIds: ids.slice(offset, offset + 20), credentials: credentialProvider()});
  }
  return true;
}

export function leaveWorkspaces(workspaceIds = null) {
  if (!socket) return;
  socket.emit('leave-workspaces', workspaceIds ? {workspaceIds} : {});
}

export function onConnect(handler) {
  return on("connect", handler);
}

export function onConnectionState(handler) {
  getSocket();
  connectionListeners.add(handler);
  handler(connectionSnapshot());
  return () => connectionListeners.delete(handler);
}

export function disconnect() {
  if (!socket) return;
  try {
    socket.disconnect();
  } catch (e) {
    void e; // ignore
  }
  socket = null;
  connectedDomain = null;
  connectionIssueActive = false;
  listeners.clear();
  notifyConnectionListeners();
}

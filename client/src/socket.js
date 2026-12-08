import { io } from 'socket.io-client';

let socket = null;

let currentSessionId = null;

export function connectSocket(token) {
  if (socket) return socket;

  // In the Discord activity iframe, we need to connect through the proxy
  const url = window.location.origin;
  socket = io(url, {
    transports: ['websocket', 'polling'],
    auth: { token },
  });

  socket.on('connect', () => {
    console.log('[Socket] Connected:', socket.id);
    // Rooms are lost on reconnect: rejoin the game
    if (currentSessionId !== null) socket.emit('join-session', { sessionId: currentSessionId });
  });

  socket.on('disconnect', () => {
    console.log('[Socket] Disconnected');
  });

  socket.on('connect_error', (err) => {
    console.error('[Socket] Connection error:', err.message);
  });

  return socket;
}

export function getSocket() {
  return socket;
}

export function joinSession(sessionId) {
  currentSessionId = sessionId;
  if (socket?.connected) {
    socket.emit('join-session', { sessionId });
  }
}

export function emitMarkCell(row, col) {
  if (socket) {
    socket.emit('mark-cell', { row, col });
  }
}

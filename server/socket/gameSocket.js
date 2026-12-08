/**
 * Socket.io Game Handlers
 *
 * Every socket must present a Discord access token (handshake auth); the
 * user ID comes from that token, never from the client's messages.
 */
const { verifyToken } = require('../middleware/auth');
const { getSession } = require('../db/database');
const { markCell } = require('../services/gameManager');

module.exports = function (io) {
  io.use((socket, next) => {
    verifyToken(socket.handshake.auth?.token)
      .then(user => {
        if (!user) return next(new Error('unauthorized'));
        socket.data.user = user;
        next();
      })
      .catch(err => next(err));
  });

  io.on('connection', (socket) => {
    const user = socket.data.user;
    console.log(`[Socket] ${user.id} connected: ${socket.id}`);

    // Player joins a game session room
    socket.on('join-session', ({ sessionId } = {}) => {
      const session = getSession(Number(sessionId));
      if (!session || !user.guildIds.has(session.guild_id)) return;
      socket.join(`session:${session.id}`);
      socket.data.sessionId = session.id;
      console.log(`[Socket] ${user.id} joined session ${session.id}`);
    });

    // Player marks a called cell (manual mode)
    socket.on('mark-cell', ({ row, col } = {}) => {
      const sessionId = socket.data.sessionId;
      if (!sessionId) return socket.emit('mark-error', { error: 'Not in a game' });

      const result = markCell(sessionId, user.id, row, col);
      if (result.success) {
        socket.emit('board-update', { userId: user.id, markedCells: result.markedCells });
      } else {
        socket.emit('mark-error', { error: result.error });
      }
    });

    socket.on('disconnect', () => {
      console.log(`[Socket] Client disconnected: ${socket.id}`);
    });
  });
};

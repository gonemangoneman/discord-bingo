/**
 * Game Manager
 *
 * Orchestrates game logic between the database, scoring engine, and Socket.io.
 */
const {
  getSession,
  getGuildConfig,
  getPlayerBoard,
  createPlayerBoard,
  updateMarkedCells,
  getEventsForSets,
  getSessionSets,
  getTriggeredEvents,
} = require('../db/database');
const { generateBoard } = require('./boardGenerator');
const { assignRole } = require('./discordRoles');

/**
 * Get a player's board, creating it if the session is still running.
 * Returns undefined for a session that has ended and has no board for them.
 */
function getOrCreateBoard(sessionId, userId) {
  const board = getPlayerBoard(sessionId, userId);
  if (board) return board;

  const session = getSession(sessionId);
  if (!session || session.status !== 'active') return undefined;

  const setIds = getSessionSets(sessionId).map(s => s.id);
  const events = getEventsForSets(setIds);

  const layout = generateBoard(events, sessionId, userId);
  createPlayerBoard(sessionId, userId, layout);
  return getPlayerBoard(sessionId, userId);
}

/**
 * In auto-mark mode, mark every already-called event on this board (covers
 * players who join after events were called, and bot/server timing gaps).
 * Gives the "Bingo Player" role once any square is marked.
 * Returns the up-to-date marked cells.
 */
function syncAutoMarks(session, board) {
  const config = getGuildConfig(session.guild_id);
  const markedCells = [...board.marked_cells];
  if (config && !config.auto_mark_enabled) return markedCells;

  const triggeredIds = new Set(getTriggeredEvents(session.id).map(t => t.event_id));
  let updated = false;
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 5; col++) {
      const eventId = board.board_layout[row][col];
      if (eventId !== -1 && triggeredIds.has(eventId)
        && !markedCells.some(([r, c]) => r === row && c === col)) {
        markedCells.push([row, col]);
        updated = true;
      }
    }
  }
  if (updated) updateMarkedCells(session.id, board.user_id, markedCells);
  if (markedCells.length > 0) assignRole(session.guild_id, board.user_id, 'player');
  return markedCells;
}

/**
 * Build the full board data with event texts for the client.
 */
function buildBoardData(board, events) {
  const eventMap = {};
  for (const e of events) {
    eventMap[e.id] = e;
  }

  const cells = [];
  for (let row = 0; row < 5; row++) {
    cells[row] = [];
    for (let col = 0; col < 5; col++) {
      const eventId = board.board_layout[row][col];
      if (eventId === -1) {
        cells[row][col] = { eventId: -1, text: '★ FREE ★', isFree: true };
      } else {
        const event = eventMap[eventId];
        cells[row][col] = {
          eventId,
          text: event ? event.event_text : 'Unknown',
          isFree: false,
        };
      }
    }
  }

  return {
    sessionId: board.session_id,
    userId: board.user_id,
    cells,
    markedCells: board.marked_cells,
  };
}

/**
 * Mark a cell on a player's board (manual mode). Bingos are not awarded here:
 * the player claims them with the BINGO button, the same as in auto mode.
 * Returns { success, markedCells } or { success: false, error }.
 */
function markCell(sessionId, userId, row, col) {
  if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || row > 4 || col < 0 || col > 4) {
    return { success: false, error: 'Invalid cell' };
  }
  const session = getSession(sessionId);
  if (!session || session.status !== 'active') return { success: false, error: 'This game has ended' };

  const board = getPlayerBoard(sessionId, userId);
  if (!board) return { success: false, error: 'No board found' };

  const alreadyMarked = board.marked_cells.some(([r, c]) => r === row && c === col);
  if (alreadyMarked) return { success: false, error: 'Already marked' };

  const eventId = board.board_layout[row][col];
  if (eventId === -1) return { success: false, error: 'Cannot mark free space' };

  const triggered = getTriggeredEvents(sessionId);
  if (!triggered.some(t => t.event_id === eventId)) return { success: false, error: 'Event not called yet' };

  const markedCells = [...board.marked_cells, [row, col]];
  updateMarkedCells(sessionId, userId, markedCells);
  assignRole(session.guild_id, userId, 'player');

  return { success: true, markedCells };
}

module.exports = {
  getOrCreateBoard,
  syncAutoMarks,
  buildBoardData,
  markCell,
};

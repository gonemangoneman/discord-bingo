const express = require('express');
const {
  getActiveSession,
  getSession,
  getEventsForSets,
  getSessionSets,
  getTriggeredEvents,
  getGuildConfig,
  upsertDisplayName,
  getDisplayName,
  getPlayerBingos,
  getBingoCount,
  recordBingo,
} = require('../db/database');
const { getOrCreateBoard, syncAutoMarks, buildBoardData, markCell } = require('../services/gameManager');
const { detectNewBingos, calculatePoints } = require('../services/scoringEngine');
const { assignRole } = require('../services/discordRoles');
const { requireUser, requireBridge } = require('../middleware/auth');

module.exports = function (io) {
  const router = express.Router();

  /** Load the session from :sessionId and check the caller is in its guild. */
  function loadSession(req, res) {
    const session = getSession(Number(req.params.sessionId));
    if (!session) {
      res.status(404).json({ error: 'Game not found' });
      return null;
    }
    if (!req.user.guildIds.has(session.guild_id)) {
      res.status(403).json({ error: 'You are not in this server' });
      return null;
    }
    return session;
  }

  // GET /api/game/:guildId/active — Get current active session
  router.get('/:guildId/active', requireUser, (req, res) => {
    if (!req.user.guildIds.has(req.params.guildId)) {
      return res.status(403).json({ error: 'You are not in this server' });
    }
    const session = getActiveSession(req.params.guildId);
    if (!session) {
      return res.json({ active: false });
    }

    const config = getGuildConfig(req.params.guildId);

    res.json({
      active: true,
      session: {
        id: session.id,
        guildId: session.guild_id,
        channelId: session.channel_id,
        startedAt: session.started_at,
      },
      autoMark: config ? !!config.auto_mark_enabled : true,
    });
  });

  // GET /api/game/:sessionId/board/:userId — Get or create the caller's own board
  router.get('/:sessionId/board/:userId', requireUser, (req, res) => {
    if (req.params.userId !== req.user.id) {
      return res.status(403).json({ error: 'You can only open your own board' });
    }
    const session = loadSession(req, res);
    if (!session) return;
    const userId = req.user.id;

    try {
      const board = getOrCreateBoard(session.id, userId);
      if (!board) {
        return res.status(410).json({ error: 'This game has ended' });
      }
      if (session.status === 'active') {
        board.marked_cells = syncAutoMarks(session, board);
      }

      const events = getEventsForSets(getSessionSets(session.id).map(s => s.id));
      const triggeredEventIds = new Set(getTriggeredEvents(session.id).map(t => t.event_id));

      const boardData = buildBoardData(board, events);

      for (let row = 0; row < 5; row++) {
        for (let col = 0; col < 5; col++) {
          const cell = boardData.cells[row][col];
          cell.triggered = cell.isFree || triggeredEventIds.has(cell.eventId);
        }
      }

      // Include existing bingos so the client can restore highlights
      boardData.claimedBingos = getPlayerBingos(session.id, userId).map(b => b.bingo_type);

      res.json(boardData);
    } catch (err) {
      console.error('[Game] Error getting board:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // GET /api/game/:sessionId/events — Get all triggered events
  router.get('/:sessionId/events', requireUser, (req, res) => {
    const session = loadSession(req, res);
    if (!session) return;
    res.json(getTriggeredEvents(session.id));
  });

  // POST /api/game/:sessionId/mark — Manually mark a cell on the caller's board
  router.post('/:sessionId/mark', requireUser, (req, res) => {
    const session = loadSession(req, res);
    if (!session) return;
    const { row, col } = req.body;

    const result = markCell(session.id, req.user.id, row, col);
    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }

    io.to(`session:${session.id}`).emit('board-update', {
      userId: req.user.id,
      markedCells: result.markedCells,
    });

    res.json(result);
  });

  // POST /api/game/register-name — Store the caller's Discord display name
  router.post('/register-name', requireUser, (req, res) => {
    const { guildId } = req.body;
    if (!guildId || !req.user.guildIds.has(guildId)) {
      return res.status(400).json({ error: 'Missing or invalid guildId' });
    }
    upsertDisplayName(guildId, req.user.id, req.user.displayName);
    res.json({ ok: true });
  });

  // POST /api/game/:sessionId/claim-bingo — The caller claims a bingo
  router.post('/:sessionId/claim-bingo', requireUser, (req, res) => {
    const session = loadSession(req, res);
    if (!session) return;
    if (session.status !== 'active') {
      return res.status(410).json({ claimed: [], error: 'This game has ended' });
    }
    const userId = req.user.id;

    const board = getOrCreateBoard(session.id, userId);
    if (!board) {
      return res.status(404).json({ error: 'No board found' });
    }

    // In auto mode, make sure every called event is marked (bot/server timing).
    // Everything below is synchronous, so two claims can't interleave.
    const markedCells = syncAutoMarks(session, board);

    const existingBingos = getPlayerBingos(session.id, userId);
    const newBingos = detectNewBingos(board.board_layout, markedCells, existingBingos);

    if (newBingos.length === 0) {
      return res.json({ claimed: [], error: 'No new bingos to claim!' });
    }

    const playerName = getDisplayName(session.guild_id, userId);
    const claimed = [];
    for (const bingo of newBingos) {
      const globalPos = getBingoCount(session.id) + 1;
      const playerBingoIndex = existingBingos.length + claimed.length;
      const points = calculatePoints(globalPos, playerBingoIndex);

      recordBingo(session.id, userId, bingo.type, globalPos, points);
      claimed.push({ bingoType: bingo.type, globalPosition: globalPos, points });

      console.log(`[Game] BINGO claimed! ${playerName} got ${bingo.type} (global #${globalPos}, ${points} pts)`);

      io.to(`session:${session.id}`).emit('bingo-achieved', {
        userId,
        displayName: playerName,
        bingoType: bingo.type,
        globalPosition: globalPos,
        points,
      });
    }

    assignRole(session.guild_id, userId, 'winner');
    res.json({ claimed });
  });

  // ─── Bot → Server bridge (only the bot may call these) ───

  // POST /api/game/:sessionId/event-triggered — Bot notifies server that an event was called
  router.post('/:sessionId/event-triggered', requireBridge, (req, res) => {
    const sessionId = Number(req.params.sessionId);
    const { eventId, eventText, triggeredBy, affectedPlayers } = req.body;

    console.log(`[Game] Broadcasting event-triggered: "${eventText}" to session ${sessionId}`);

    io.to(`session:${sessionId}`).emit('event-triggered', {
      eventId,
      eventText,
      triggeredBy,
      affectedPlayers,
    });

    res.json({ ok: true });
  });

  // POST /api/game/:sessionId/event-untriggered — Bot notifies server that a call was undone
  router.post('/:sessionId/event-untriggered', requireBridge, (req, res) => {
    const sessionId = Number(req.params.sessionId);
    const { eventId, eventText } = req.body;

    console.log(`[Game] Broadcasting event-untriggered: "${eventText}" to session ${sessionId}`);
    io.to(`session:${sessionId}`).emit('event-untriggered', { eventId, eventText });

    res.json({ ok: true });
  });

  // POST /api/game/:sessionId/game-ended — Bot notifies server that the game ended
  router.post('/:sessionId/game-ended', requireBridge, (req, res) => {
    const sessionId = Number(req.params.sessionId);
    const { scores } = req.body;

    console.log(`[Game] Broadcasting game-ended for session ${sessionId}`);

    io.to(`session:${sessionId}`).emit('game-ended', { sessionId, scores });

    res.json({ ok: true });
  });

  return router;
};

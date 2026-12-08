const express = require('express');
const router = express.Router();
const { getLeaderboard, getSessionScores, getSession } = require('../db/database');
const { requireUser } = require('../middleware/auth');

// GET /api/leaderboard/:guildId — All-time leaderboard
router.get('/:guildId', requireUser, (req, res) => {
  if (!req.user.guildIds.has(req.params.guildId)) {
    return res.status(403).json({ error: 'You are not in this server' });
  }
  res.json(getLeaderboard(req.params.guildId, 20));
});

// GET /api/leaderboard/:guildId/session/:sessionId — Session scores
router.get('/:guildId/session/:sessionId', requireUser, (req, res) => {
  const session = getSession(Number(req.params.sessionId));
  if (!session || session.guild_id !== req.params.guildId || !req.user.guildIds.has(session.guild_id)) {
    return res.status(404).json({ error: 'Game not found' });
  }
  res.json(getSessionScores(session.id));
});

module.exports = router;

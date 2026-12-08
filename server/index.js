require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const express = require('express');
const { createServer } = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const path = require('path');
const { initDatabase } = require('./db/database');

// Initialize database
initDatabase();

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
  },
});

app.use(cors());
app.use(express.json());

// API routes
app.use('/api', require('./routes/auth'));
app.use('/api/game', require('./routes/game')(io));
app.use('/api/leaderboard', require('./routes/leaderboard'));

// Socket.io handlers
require('./socket/gameSocket')(io);

// Unknown API paths get a 404 instead of hanging
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// API errors (e.g. Discord unreachable while checking a token)
app.use((err, req, res, next) => {
  console.error('[Server] Request error:', err);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Server error' });
});

// Serve static client files in production
const publicPath = path.join(__dirname, 'public');
app.use(express.static(publicPath));
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/socket.io')) return next();
  res.sendFile(path.join(publicPath, 'index.html'));
});

process.on('unhandledRejection', (err) => {
  console.error('[Server] Unhandled promise rejection:', err);
});

const PORT = process.env.PORT || 3001;
httpServer.listen(PORT, () => {
  console.log(`[Server] Running on http://localhost:${PORT}`);
});

// Export io for bot integration
module.exports = { io };

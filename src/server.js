require('dotenv').config();
const http = require('http');
const path = require('path');
const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
const { Server } = require('socket.io');
const createRouter = require('./routes/apiRoutes');
const createSupportRouter = require('./routes/supportRoutes');
const bannerStoryRoutes = require('./routes/bannerStoryRoutes');

const PORT = process.env.PORT || 5000;
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/cloud_kitchen_erp';
const CLIENT_URL = process.env.CLIENT_URL || 'http://localhost:5173';

const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '5mb' }));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: CLIENT_URL,
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
  },
});

app.set('io', io);

io.on('connection', (socket) => {
  socket.emit('connected', { ok: true, time: new Date().toISOString() });
});

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    service: 'Cloud Kitchen ERP API',
    dbConnected: mongoose.connection.readyState === 1,
  });
});

app.use('/api', createRouter(io));
app.use('/api', bannerStoryRoutes);
app.use('/api/support', createSupportRouter(io));

mongoose
  .connect(MONGODB_URI)
  .then(() => {
    console.log('MongoDB connected:', MONGODB_URI);
    server.listen(PORT, () => {
      console.log(`Cloud Kitchen Backend running on http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('MongoDB connection failed:', err.message);
    process.exit(1);
  });
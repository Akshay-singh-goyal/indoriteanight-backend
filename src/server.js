require('dotenv').config();
const http = require('http');
const path = require('path');
const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
const { Server } = require('socket.io');

const storeSettingsRoutes = require('./routes/storeSettingsRoutes');
const createRouter = require('./routes/apiRoutes');
const createSupportRouter = require('./routes/supportRoutes');
const bannerStoryRoutes = require('./routes/bannerStoryRoutes');
const deliveryPartnerRoutes = require('./routes/deliveryPartnerRoutes');

const { startAutoCancelJob } = createRouter;

const PORT = process.env.PORT || 5000;
const MONGODB_URI =
  process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/cloud_kitchen_erp';

const allowedOrigins = (
  process.env.CLIENT_URL ||
  'https://indoriteanight.vercel.app,http://localhost:5173,https://localhost:5173,http://127.0.0.1:5173,http://localhost:3000'
)
  .split(',')
  .map((url) => url.trim().replace(/\/+$/, ''))
  .filter(Boolean);

const isOriginAllowed = (origin) => {
  if (!origin) return true;
  const cleanedOrigin = origin.replace(/\/+$/, '');

  if (allowedOrigins.includes('*') || allowedOrigins.includes(cleanedOrigin)) {
    return true;
  }

  try {
    const { hostname, protocol } = new URL(cleanedOrigin);

    if (
      (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1') &&
      (protocol === 'http:' || protocol === 'https:')
    ) {
      return true;
    }

    if (
      protocol === 'https:' &&
      hostname.endsWith('.vercel.app') &&
      (hostname.startsWith('indoriteanight') ||
        hostname.includes('akshay-singh-goyals-projects'))
    ) {
      return true;
    }
  } catch (_) {
    return false;
  }

  return false;
};

const corsOptions = {
  origin(origin, callback) {
    if (isOriginAllowed(origin)) {
      return callback(null, true);
    }
    return callback(new Error(`HTTP CORS blocked for origin: ${origin}`));
  },
  methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
  credentials: true,
};

const app = express();

app.use(cors(corsOptions));
app.options(/.*/, cors(corsOptions));

app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true, limit: '5mb' }));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin(origin, callback) {
      if (isOriginAllowed(origin)) {
        return callback(null, true);
      }
      return callback(new Error(`Socket CORS blocked for origin: ${origin}`));
    },
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
    credentials: true,
  },
  pingTimeout: 25000,
  pingInterval: 15000,
  transports: ['websocket', 'polling'],
});

app.set('io', io);

io.on('connection', (socket) => {
  console.log('Socket connected:', socket.id);

  socket.emit('connected', {
    ok: true,
    socketId: socket.id,
    time: new Date().toISOString(),
  });

  socket.on('order:join_customer', (payload = {}) => {
    const cleanPhone = String(payload?.phone || payload || '')
      .replace(/\D/g, '')
      .slice(-10);
    if (cleanPhone.length === 10) {
      socket.join(`customer_${cleanPhone}`);
    }
  });

  socket.on('order:join', (payload = {}) => {
    const orderId = String(payload?.orderId || payload || '').trim();
    if (orderId) {
      socket.join(`order_${orderId}`);
    }
  });

  socket.on('order:subscribe', (payload = {}) => {
    const orderNumber = String(payload?.orderNumber || payload || '').trim();
    if (orderNumber) {
      socket.join(`order_number_${orderNumber.toUpperCase()}`);
    }
  });

  socket.on('orders:join_admin', () => {
    socket.join('admin_orders_room');
  });

  socket.on('delivery:join_partner', (payload = {}) => {
    const partnerId = String(payload?.partnerId || payload || '').trim();
    if (partnerId) {
      socket.join(`partner_${partnerId}`);
    }
  });

  socket.on('support:join_admin', () => {
    socket.join('admin_support_room');
  });

  const handleJoinTicket = (payload = {}) => {
    const ticketId = typeof payload === 'string' ? payload : payload.ticketId;
    if (ticketId) {
      socket.join(`ticket_${String(ticketId)}`);
    }
  };
  socket.on('support:join_ticket', handleJoinTicket);
  socket.on('join_ticket', handleJoinTicket);

  socket.on('support:leave_ticket', (payload = {}) => {
    const ticketId = typeof payload === 'string' ? payload : payload.ticketId;
    if (ticketId) {
      socket.leave(`ticket_${String(ticketId)}`);
    }
  });

  socket.on('disconnect', (reason) => {
    console.log('Socket disconnected:', socket.id, '| Reason:', reason);
  });
});

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    service: 'Cloud Kitchen ERP API',
    dbConnected: mongoose.connection.readyState === 1,
    allowedOrigins,
  });
});

// Mount routers
app.use('/api', storeSettingsRoutes);
app.use('/api', createRouter(io));
app.use('/api', bannerStoryRoutes);
app.use('/api/support', createSupportRouter(io));
app.use('/api', deliveryPartnerRoutes);

app.use('/api', (req, res) => {
  res.status(404).json({
    success: false,
    ok: false,
    message: `API route not found: ${req.method} ${req.originalUrl}`,
    error: 'API route not found',
  });
});

app.use((err, req, res, next) => {
  console.error('Server error:', err.message);
  res.status(err.status || err.statusCode || 500).json({
    success: false,
    ok: false,
    message: err.message || 'Internal Server Error',
    error: err.message || 'Internal Server Error',
  });
});

mongoose
  .connect(MONGODB_URI)
  .then(() => {
    console.log('MongoDB connected successfully');
    if (typeof startAutoCancelJob === 'function') {
      startAutoCancelJob(io, 30000);
    }
    server.listen(PORT, '0.0.0.0', () => {
      console.log(`Cloud Kitchen Backend running on port ${PORT}`);
    });
  })
  .catch((err) => {
    console.error('MongoDB connection failed:', err.message);
    process.exit(1);
  });
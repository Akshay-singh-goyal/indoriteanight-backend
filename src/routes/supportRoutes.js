const crypto = require('crypto');
const express = require('express');
const mongoose = require('mongoose');
const { SupportTicket } = require('../models/SupportModels');
const { Employee } = require('../models/Models');
const { requireAuth, authorizeRoles } = require('../middleware/auth');

const ALLOWED_STATUSES = ['Open', 'Assigned', 'Resolved', 'Closed'];
const ALLOWED_SENDERS = ['user', 'agent', 'admin', 'system'];

function escapeRegex(str = '') {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function generateTicketId() {
  const randomPart = crypto.randomBytes(2).toString('hex').toUpperCase();
  const shortTime = Date.now().toString().slice(-4);
  return `SUP-${shortTime}-${randomPart}`;
}

async function findTicketByIdentifier(identifier = '') {
  const cleanId = String(identifier || '').trim();
  if (!cleanId) return null;

  const exactRegex = new RegExp(`^${escapeRegex(cleanId)}$`, 'i');
  const query = { $or: [{ ticketId: exactRegex }] };

  if (mongoose.Types.ObjectId.isValid(cleanId)) {
    query.$or.push({ _id: cleanId });
  }

  return SupportTicket.findOne(query);
}

function createSupportRouter(io) {
  const router = express.Router();

  // 1. User starts a new chat OR resumes existing open/assigned chat by phone (+ optional trackingId)
  router.post('/tickets', async (req, res) => {
    try {
      const {
        customerName,
        phone,
        email = '',
        trackingId = '',
        subject = '',
        message,
      } = req.body || {};

      if (!String(customerName || '').trim() || !String(phone || '').trim() || !String(message || '').trim()) {
        return res.status(400).json({
          success: false,
          message: 'Name, mobile number, and initial message are required.',
        });
      }

      const cleanName = String(customerName).trim();
      const cleanPhone = String(phone).trim();
      const cleanTracking = String(trackingId || '').trim();
      const cleanMessage = String(message).trim();

      const existingFilter = {
        phone: cleanPhone,
        status: { $in: ['Open', 'Assigned'] },
      };

      if (cleanTracking) {
        existingFilter.trackingId = new RegExp(`^${escapeRegex(cleanTracking)}$`, 'i');
      }

      let ticket = await SupportTicket.findOne(existingFilter).sort({ lastMessageAt: -1 });

      if (ticket) {
        ticket.messages.push({
          senderType: 'user',
          senderName: cleanName,
          text: cleanMessage,
        });
        ticket.unreadForAdmin = Number(ticket.unreadForAdmin || 0) + 1;
        await ticket.save();

        io?.emit('support:new_message', { ticketId: ticket.ticketId, ticket });
        return res.status(200).json({ success: true, ticket });
      }

      let ticketId = generateTicketId();
      // Ensure uniqueness in rare collision cases
      while (await SupportTicket.exists({ ticketId })) {
        ticketId = generateTicketId();
      }

      ticket = await SupportTicket.create({
        ticketId,
        customerName: cleanName,
        phone: cleanPhone,
        email: String(email || '').trim().toLowerCase(),
        trackingId: cleanTracking,
        subject: String(subject || 'Order / General Support').trim(),
        status: 'Open',
        messages: [
          {
            senderType: 'user',
            senderName: cleanName,
            text: cleanMessage,
          },
        ],
        unreadForAdmin: 1,
        unreadForUser: 0,
      });

      io?.emit('support:ticket_created', ticket);
      return res.status(201).json({ success: true, ticket });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  // 2. Fetch chat ticket by ticketId or trackingId
  router.get('/tickets/:ticketId', async (req, res) => {
    try {
      const id = String(req.params.ticketId || '').trim();
      if (!id) {
        return res.status(400).json({ success: false, message: 'Ticket ID is required.' });
      }

      const exactRegex = new RegExp(`^${escapeRegex(id)}$`, 'i');
      const ticket = await SupportTicket.findOne({
        $or: [{ ticketId: exactRegex }, { trackingId: exactRegex }],
      })
        .sort({ lastMessageAt: -1 })
        .lean();

      if (!ticket) {
        return res.status(404).json({ success: false, message: 'Chat ticket not found.' });
      }

      return res.json({ success: true, ticket });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  // 3. Send message (User public; Agent/Admin requires auth token)
  router.post(
    '/tickets/:ticketId/messages',
    (req, res, next) => {
      const requestedType = String(req.body?.senderType || 'user').toLowerCase();
      if (requestedType === 'agent' || requestedType === 'admin' || requestedType === 'system') {
        return requireAuth(req, res, next);
      }
      return next();
    },
    async (req, res) => {
      try {
        const { senderType = 'user', senderName, text } = req.body || {};
        const cleanText = String(text || '').trim();

        if (!cleanText) {
          return res.status(400).json({ success: false, message: 'Message cannot be empty.' });
        }

        const ticket = await findTicketByIdentifier(req.params.ticketId);
        if (!ticket) {
          return res.status(404).json({ success: false, message: 'Ticket not found.' });
        }

        const normalizedType = ALLOWED_SENDERS.includes(senderType) ? senderType : 'user';
        const resolvedName =
          String(senderName || '').trim() ||
          (normalizedType === 'user'
            ? ticket.customerName
            : req.user?.name || 'Support Agent');

        ticket.messages.push({
          senderType: normalizedType,
          senderName: resolvedName,
          text: cleanText,
        });

        if (normalizedType === 'user') {
          ticket.unreadForAdmin = Number(ticket.unreadForAdmin || 0) + 1;
          if (ticket.status === 'Resolved' || ticket.status === 'Closed') {
            ticket.status = 'Open';
          }
        } else {
          ticket.unreadForUser = Number(ticket.unreadForUser || 0) + 1;
          ticket.unreadForAdmin = 0;
        }

        await ticket.save();
        io?.emit('support:new_message', { ticketId: ticket.ticketId, ticket });
        return res.json({ success: true, ticket });
      } catch (err) {
        return res.status(500).json({ success: false, message: err.message });
      }
    }
  );

  // 4. Admin lists & searches chats
  router.get('/admin/tickets', requireAuth, async (req, res) => {
    try {
      const { q = '', status = 'All', agentId = '' } = req.query || {};
      const filter = {};

      if (status && status !== 'All') {
        filter.status = status;
      }
      if (agentId && mongoose.Types.ObjectId.isValid(String(agentId).trim())) {
        filter['assignedAgent.agentId'] = String(agentId).trim();
      }

      const queryStr = String(q || '').trim();
      if (queryStr) {
        const regex = new RegExp(escapeRegex(queryStr), 'i');
        filter.$or = [
          { ticketId: regex },
          { trackingId: regex },
          { phone: regex },
          { customerName: regex },
          { email: regex },
          { subject: regex },
          { 'assignedAgent.name': regex },
          { 'messages.text': regex },
        ];
      }

      const tickets = await SupportTicket.find(filter)
        .sort({ lastMessageAt: -1 })
        .limit(150)
        .lean();

      return res.json({ success: true, tickets });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  // 5. Admin assigns a support agent to handle the chat
  router.patch(
    '/admin/tickets/:ticketId/assign',
    requireAuth,
    authorizeRoles('Super Admin', 'Owner', 'Manager', 'Kitchen Manager'),
    async (req, res) => {
      try {
        const { agentId, agentName, agentPhone } = req.body || {};
        const ticket = await findTicketByIdentifier(req.params.ticketId);
        if (!ticket) {
          return res.status(404).json({ success: false, message: 'Ticket not found.' });
        }

        let resolvedName = String(agentName || '').trim();
        let resolvedPhone = String(agentPhone || '').trim();
        let resolvedId =
          agentId && mongoose.Types.ObjectId.isValid(String(agentId)) ? agentId : null;

        if (resolvedId && !resolvedName) {
          const emp = await Employee.findById(resolvedId).lean();
          if (emp) {
            resolvedName = emp.name;
            resolvedPhone = emp.phone || resolvedPhone;
          }
        }

        if (!resolvedName) {
          return res.status(400).json({ success: false, message: 'Agent selection is required.' });
        }

        ticket.assignedAgent = {
          agentId: resolvedId,
          name: resolvedName,
          phone: resolvedPhone,
        };
        if (ticket.status === 'Open') {
          ticket.status = 'Assigned';
        }

        ticket.messages.push({
          senderType: 'system',
          senderName: 'System',
          text: `Chat assigned to support agent ${resolvedName}.`,
        });

        await ticket.save();
        io?.emit('support:agent_assigned', { ticketId: ticket.ticketId, ticket });
        return res.json({ success: true, ticket });
      } catch (err) {
        return res.status(500).json({ success: false, message: err.message });
      }
    }
  );

  // 6. Admin marks ticket read or updates status
  router.patch('/admin/tickets/:ticketId/status', requireAuth, async (req, res) => {
    try {
      const { status, markRead = false } = req.body || {};
      const ticket = await findTicketByIdentifier(req.params.ticketId);
      if (!ticket) {
        return res.status(404).json({ success: false, message: 'Ticket not found.' });
      }

      if (status !== undefined) {
        if (!ALLOWED_STATUSES.includes(status)) {
          return res.status(400).json({
            success: false,
            message: `Invalid status. Allowed: ${ALLOWED_STATUSES.join(', ')}`,
          });
        }
        ticket.status = status;
      }

      if (markRead) {
        ticket.unreadForAdmin = 0;
      }

      await ticket.save();
      io?.emit('support:ticket_updated', { ticketId: ticket.ticketId, ticket });
      return res.json({ success: true, ticket });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  return router;
}

module.exports = createSupportRouter;
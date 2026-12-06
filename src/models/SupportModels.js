const mongoose = require('mongoose');

const messageSchema = new mongoose.Schema(
  {
    senderType: {
      type: String,
      enum: ['user', 'agent', 'admin', 'system'],
      required: true,
    },
    senderName: {
      type: String,
      required: true,
      trim: true,
    },
    text: {
      type: String,
      required: true,
      trim: true,
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: true }
);

const supportTicketSchema = new mongoose.Schema(
  {
    ticketId: {
      type: String,
      required: true,
      unique: true, // already creates an index
      trim: true,
    },
    customerName: {
      type: String,
      required: true,
      trim: true,
    },
    phone: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    email: {
      type: String,
      default: '',
      trim: true,
      lowercase: true,
    },
    trackingId: {
      type: String,
      default: '',
      trim: true,
      index: true,
    },
    subject: {
      type: String,
      default: 'Live Chat Support',
      trim: true,
    },
    status: {
      type: String,
      enum: ['Open', 'Assigned', 'Resolved', 'Closed'],
      default: 'Open',
      index: true,
    },
    assignedAgent: {
      agentId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Employee',
        default: null,
      },
      name: {
        type: String,
        default: 'Unassigned',
        trim: true,
      },
      phone: {
        type: String,
        default: '',
        trim: true,
      },
    },
    messages: {
      type: [messageSchema],
      default: [],
    },
    lastMessageAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
    unreadForAdmin: {
      type: Number,
      default: 1,
      min: 0,
    },
    unreadForUser: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  { timestamps: true }
);

// Keep lastMessageAt synced whenever a new message is pushed
supportTicketSchema.pre('save', function syncLastMessage(next) {
  if (this.isModified('messages') && Array.isArray(this.messages) && this.messages.length > 0) {
    const latest = this.messages[this.messages.length - 1];
    this.lastMessageAt = latest?.createdAt || new Date();
  }
  next();
});

supportTicketSchema.index({
  ticketId: 'text',
  trackingId: 'text',
  customerName: 'text',
  'assignedAgent.name': 'text',
});

const SupportTicket =
  mongoose.models.SupportTicket || mongoose.model('SupportTicket', supportTicketSchema);

module.exports = { SupportTicket };
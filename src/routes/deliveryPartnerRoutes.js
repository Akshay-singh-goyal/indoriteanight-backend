const express = require('express');
const mongoose = require('mongoose');
const { DeliveryPartner, DeliveryNotice } = require('../models/DeliveryPartnerSystem');

const router = express.Router();

// Adjust path if Order model resides elsewhere
const Order = mongoose.models.Order || require('../models/Order');

const normalizePhone = (phone = '') => String(phone).replace(/\D/g, '').slice(-10);

const isValidObjectId = (id) => mongoose.Types.ObjectId.isValid(String(id || ''));

const ACTIVE_DELIVERY_STAGES = [
  'Assigned',
  'Accepted',
  'ArrivedAtRestaurant',
  'PickedUp',
  'ReachedCustomer',
];

const STAGE_LABELS = {
  Assigned: 'Order Assigned to Delivery Partner',
  Accepted: 'Delivery Partner Accepted Order',
  Rejected: 'Delivery Partner Rejected Order',
  ArrivedAtRestaurant: 'Arrived at Indori Night Tea Kitchen',
  PickedUp: 'Order Picked Up & Out for Delivery',
  ReachedCustomer: 'Reached Customer Location',
  Delivered: 'Order Delivered Successfully',
};

const ORDER_STATUS_MAP = {
  Assigned: 'Rider Assigned',
  Accepted: 'Rider Accepted',
  Rejected: 'Confirmed',
  ArrivedAtRestaurant: 'Rider at Kitchen',
  PickedUp: 'Out for Delivery',
  ReachedCustomer: 'Rider at Doorstep',
  Delivered: 'Delivered',
};

// ==================== 1. REGISTRATION & PROFILE ====================

// Register or update delivery partner profile (First time registration)
router.post('/delivery-partners/register', async (req, res) => {
  try {
    const {
      name,
      phone,
      alternatePhone,
      vehicleType,
      vehicleNumber,
      address,
      area,
      upiId,
      emergencyContactName,
      emergencyContactPhone,
    } = req.body || {};

    const cleanPhone = normalizePhone(phone);
    if (!name?.trim() || cleanPhone.length !== 10 || !address?.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Name, 10-digit mobile number, aur full address zaroori hai.',
      });
    }

    let partner = await DeliveryPartner.findOne({ phone: cleanPhone });

    if (partner) {
      partner.name = name.trim();
      partner.alternatePhone = normalizePhone(alternatePhone || '');
      partner.vehicleType = vehicleType || partner.vehicleType || 'Bike';
      partner.vehicleNumber = (vehicleNumber || '').trim().toUpperCase();
      partner.address = address.trim();
      partner.area = (area || 'Indore').trim();
      partner.upiId = (upiId || '').trim();
      partner.emergencyContactName = (emergencyContactName || '').trim();
      partner.emergencyContactPhone = normalizePhone(emergencyContactPhone || '');
      partner.isRegistered = true;
      partner.lastActiveAt = new Date();
      await partner.save();
    } else {
      partner = await DeliveryPartner.create({
        name: name.trim(),
        phone: cleanPhone,
        alternatePhone: normalizePhone(alternatePhone || ''),
        vehicleType: vehicleType || 'Bike',
        vehicleNumber: (vehicleNumber || '').trim().toUpperCase(),
        address: address.trim(),
        area: (area || 'Indore').trim(),
        upiId: (upiId || '').trim(),
        emergencyContactName: (emergencyContactName || '').trim(),
        emergencyContactPhone: normalizePhone(emergencyContactPhone || ''),
        isRegistered: true,
        isOnline: false,
      });
    }

    req.app.get('io')?.emit('delivery:partners_updated', partner);
    return res.status(201).json({ success: true, partner });
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message });
  }
});

// Login / Fetch partner by phone
router.get('/delivery-partners/by-phone/:phone', async (req, res) => {
  try {
    const cleanPhone = normalizePhone(req.params.phone);
    if (cleanPhone.length !== 10) {
      return res.status(400).json({
        success: false,
        message: 'Valid 10-digit phone number daalein.',
      });
    }

    const partner = await DeliveryPartner.findOne({ phone: cleanPhone }).lean();
    if (!partner) {
      return res.status(404).json({
        success: false,
        needsRegistration: true,
        message: 'Partner registered nahi hai. Pehle registration karein.',
      });
    }

    return res.json({ success: true, partner });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// Toggle Online / Offline status
router.patch('/delivery-partners/:id/status', async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid partner ID.' });
    }

    const nextOnline = Boolean(req.body?.isOnline);

    if (!nextOnline) {
      const activeCount = await Order.countDocuments({
        assignedPartnerId: req.params.id,
        deliveryStage: { $in: ACTIVE_DELIVERY_STAGES },
      });

      if (activeCount > 0) {
        return res.status(400).json({
          success: false,
          message: `${activeCount} active order complete karne ke baad hi OFFLINE ja sakte hain.`,
        });
      }
    }

    const partner = await DeliveryPartner.findByIdAndUpdate(
      req.params.id,
      {
        $set: {
          isOnline: nextOnline,
          lastActiveAt: new Date(),
        },
      },
      { new: true }
    );

    if (!partner) {
      return res.status(404).json({ success: false, message: 'Delivery partner not found.' });
    }

    req.app.get('io')?.emit('delivery:partners_updated', partner);
    return res.json({ success: true, partner });
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message });
  }
});

// ==================== 2. ADMIN: LIST & ASSIGN ====================

// Admin: Get all registered partners (shows Online & Offline status clearly)
router.get('/delivery-partners', async (req, res) => {
  try {
    const filter = { isRegistered: true };
    if (req.query.onlineOnly === 'true') {
      filter.isOnline = true;
    }

    const partners = await DeliveryPartner.find(filter)
      .sort({ isOnline: -1, updatedAt: -1 })
      .lean();

    return res.json({ success: true, partners });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// Admin: Assign an order to an ONLINE registered partner only
router.post('/delivery-partners/assign-order', async (req, res) => {
  try {
    const { orderId, partnerId, riderPayout } = req.body || {};
    if (!orderId || !partnerId || !isValidObjectId(orderId) || !isValidObjectId(partnerId)) {
      return res.status(400).json({
        success: false,
        message: 'Valid orderId aur partnerId dono zaroori hain.',
      });
    }

    const partner = await DeliveryPartner.findById(partnerId);
    if (!partner || !partner.isRegistered) {
      return res.status(404).json({
        success: false,
        message: 'Registered delivery partner nahi mila.',
      });
    }

    if (!partner.isOnline) {
      return res.status(400).json({
        success: false,
        message: `${partner.name} abhi OFFLINE hai. Sirf ONLINE partner ko hi order assign kar sakte hain.`,
      });
    }

    const order = await Order.findById(orderId);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found.' });
    }

    const payoutAmount =
      riderPayout !== undefined && Number(riderPayout) >= 0
        ? Number(riderPayout)
        : Number(order.riderPayout || 30);

    const logEntry = {
      stage: 'Assigned',
      label: STAGE_LABELS.Assigned,
      partnerId: String(partner._id),
      partnerName: partner.name,
      note: `Assigned to ${partner.name} (${partner.phone})`,
      timestamp: new Date(),
    };

    order.assignedPartnerId = partner._id;
    order.rider = {
      partnerId: String(partner._id),
      name: partner.name,
      phone: partner.phone,
      vehicleNumber: partner.vehicleNumber || '',
    };
    order.riderPayout = payoutAmount;
    order.deliveryStage = 'Assigned';
    order.status = ORDER_STATUS_MAP.Assigned;
    order.deliveryLogs = [...(order.deliveryLogs || []), logEntry];
    await order.save();

    partner.currentOrderId = order._id;
    partner.lastActiveAt = new Date();
    await partner.save();

    const io = req.app.get('io');
    io?.emit('delivery:order_assigned', {
      orderId: String(order._id),
      orderNumber: order.orderNumber,
      partnerId: String(partner._id),
      order,
      partner,
    });
    io?.emit('orders:updated', order);
    io?.emit('delivery:partners_updated', partner);

    return res.json({ success: true, order, partner });
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message });
  }
});

// ==================== 3. PARTNER DASHBOARD, ACTIONS & HISTORY ====================

// Partner: Get active orders, history, and noticeboard
router.get('/delivery-partners/:id/dashboard', async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid partner ID.' });
    }

    const partner = await DeliveryPartner.findById(req.params.id).lean();
    if (!partner) {
      return res.status(404).json({ success: false, message: 'Partner not found.' });
    }

    const activeOrders = await Order.find({
      assignedPartnerId: partner._id,
      deliveryStage: { $in: ACTIVE_DELIVERY_STAGES },
    })
      .sort({ createdAt: -1 })
      .lean();

    const historyOrders = await Order.find({
      $or: [
        { assignedPartnerId: partner._id, deliveryStage: 'Delivered' },
        { 'deliveryLogs.partnerId': String(partner._id) },
      ],
    })
      .sort({ updatedAt: -1 })
      .limit(50)
      .lean();

    const notices = await DeliveryNotice.find({ isActive: true })
      .sort({ createdAt: -1 })
      .lean();

    return res.json({
      success: true,
      partner,
      activeOrders,
      historyOrders,
      notices,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// Partner: Accept / Reject / ArrivedAtRestaurant / PickedUp / ReachedCustomer / Delivered
router.patch('/delivery-partners/:id/orders/:orderId/stage', async (req, res) => {
  try {
    const { id, orderId } = req.params;
    if (!isValidObjectId(id) || !isValidObjectId(orderId)) {
      return res.status(400).json({ success: false, message: 'Invalid partner or order ID.' });
    }

    const { stage, note } = req.body || {};
    const validStages = [
      'Accepted',
      'Rejected',
      'ArrivedAtRestaurant',
      'PickedUp',
      'ReachedCustomer',
      'Delivered',
    ];

    if (!validStages.includes(stage)) {
      return res.status(400).json({ success: false, message: 'Invalid delivery stage.' });
    }

    const partner = await DeliveryPartner.findById(id);
    if (!partner) {
      return res.status(404).json({ success: false, message: 'Partner not found.' });
    }

    const order = await Order.findById(orderId);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found.' });
    }

    if (String(order.assignedPartnerId) !== String(partner._id)) {
      return res.status(403).json({
        success: false,
        message: 'Yeh order aapko assigned nahi hai.',
      });
    }

    const logEntry = {
      stage,
      label: STAGE_LABELS[stage] || stage,
      partnerId: String(partner._id),
      partnerName: partner.name,
      note: (note || '').trim(),
      timestamp: new Date(),
    };

    order.deliveryLogs = [...(order.deliveryLogs || []), logEntry];

    if (stage === 'Rejected') {
      order.deliveryStage = 'Rejected';
      order.status = ORDER_STATUS_MAP.Rejected;
      order.assignedPartnerId = null;
      order.rider = { partnerId: '', name: '', phone: '', vehicleNumber: '' };
      await order.save();

      partner.currentOrderId = null;
      partner.lastActiveAt = new Date();
      await partner.save();
    } else {
      order.deliveryStage = stage;
      order.status = ORDER_STATUS_MAP[stage] || order.status;

      if (stage === 'Delivered') {
        if (order.paymentMethod === 'COD') {
          order.paymentStatus = 'Paid (COD Collected)';
        }
        partner.currentOrderId = null;
        partner.totalDeliveredCount = Number(partner.totalDeliveredCount || 0) + 1;
        partner.totalEarnings =
          Number(partner.totalEarnings || 0) + Number(order.riderPayout || 30);
      }

      partner.lastActiveAt = new Date();
      await order.save();
      await partner.save();
    }

    const io = req.app.get('io');
    io?.emit('delivery:stage_updated', {
      orderId: String(order._id),
      orderNumber: order.orderNumber,
      stage,
      label: logEntry.label,
      order,
      partner,
    });
    io?.emit('orders:updated', order);
    io?.emit('delivery:partners_updated', partner);

    return res.json({ success: true, order, partner });
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message });
  }
});

// ==================== 4. NOTICEBOARD (OFFERS & INCENTIVES) ====================

router.get('/delivery-notices', async (req, res) => {
  try {
    const notices = await DeliveryNotice.find({ isActive: true })
      .sort({ createdAt: -1 })
      .lean();
    return res.json({ success: true, notices });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

router.post('/delivery-notices', async (req, res) => {
  try {
    const { title, message, badge, bonusAmount } = req.body || {};
    if (!title?.trim() || !message?.trim()) {
      return res.status(400).json({ success: false, message: 'Title aur message required hai.' });
    }

    const notice = await DeliveryNotice.create({
      title: title.trim(),
      message: message.trim(),
      badge: (badge || 'Incentive').trim(),
      bonusAmount: Number(bonusAmount) || 0,
      isActive: true,
    });

    req.app.get('io')?.emit('delivery:notices_updated', notice);
    return res.status(201).json({ success: true, notice });
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message });
  }
});

router.delete('/delivery-notices/:id', async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid notice ID.' });
    }
    await DeliveryNotice.findByIdAndDelete(req.params.id);
    req.app.get('io')?.emit('delivery:notices_updated', { deletedId: req.params.id });
    return res.json({ success: true });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
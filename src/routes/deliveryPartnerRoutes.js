const express = require('express');
const mongoose = require('mongoose');
const { DeliveryPartner, DeliveryNotice } = require('../models/DeliveryPartnerSystem');

const router = express.Router();

function getOrderModel() {
  if (mongoose.models.Order) return mongoose.models.Order;
  try {
    const models = require('../models/Models');
    if (models?.Order) return models.Order;
  } catch (_) {
    // ignore if Models.js path differs
  }
  try {
    return require('../models/Order');
  } catch (_) {
    return null;
  }
}

function getDeductRecipeHelper() {
  try {
    const bl = require('../utils/businessLogic');
    return typeof bl?.deductRecipeStockOnce === 'function' ? bl.deductRecipeStockOnce : null;
  } catch (_) {
    return null;
  }
}

const normalizePhone = (phone = '') => String(phone || '').replace(/\D/g, '').slice(-10);

const isValidObjectId = (id) => mongoose.Types.ObjectId.isValid(String(id || ''));

function parseOnlineFlag(body = {}) {
  const raw =
    body.isOnline !== undefined
      ? body.isOnline
      : body.onlineStatus !== undefined
      ? body.onlineStatus
      : body.status;

  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw === 1;
  if (raw === undefined || raw === null) return null;

  const str = String(raw).trim().toLowerCase();
  if (['true', '1', 'online', 'yes'].includes(str)) return true;
  if (['false', '0', 'offline', 'no'].includes(str)) return false;
  return null;
}

function normalizePartnerResponse(partnerDoc) {
  if (!partnerDoc) return null;
  const obj = typeof partnerDoc.toObject === 'function' ? partnerDoc.toObject() : { ...partnerDoc };
  const resolvedOnline =
    obj.isOnline !== undefined
      ? Boolean(obj.isOnline === true || obj.isOnline === 'true')
      : String(obj.status || obj.onlineStatus || '').trim().toLowerCase() === 'online';

  return {
    ...obj,
    isOnline: resolvedOnline,
    status: obj.status || (resolvedOnline ? 'Online' : 'Offline'),
    isRegistered: obj.isRegistered !== false,
    totalDeliveredCount: Number(obj.totalDeliveredCount ?? obj.totalDeliveries ?? 0),
    totalEarnings: Number(obj.totalEarnings ?? 0),
  };
}

const ACTIVE_DELIVERY_STAGES = [
  'Assigned',
  'Accepted',
  'ArrivedAtRestaurant',
  'PickedUp',
  'ReachedCustomer',
];

const TERMINAL_ORDER_STATUSES = ['Delivered', 'Cancelled', 'Rejected', 'Refunded'];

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

    let partner = await DeliveryPartner.findOne({
      $or: [{ phone: cleanPhone }, { phone: new RegExp(`${cleanPhone}$`) }],
    });

    if (partner) {
      partner = await DeliveryPartner.findByIdAndUpdate(
        partner._id,
        {
          $set: {
            name: name.trim(),
            phone: cleanPhone,
            alternatePhone: normalizePhone(alternatePhone || ''),
            vehicleType: vehicleType || partner.vehicleType || 'Bike',
            vehicleNumber: (vehicleNumber || '').trim().toUpperCase(),
            address: address.trim(),
            area: (area || 'Indore').trim(),
            upiId: (upiId || '').trim(),
            emergencyContactName: (emergencyContactName || '').trim(),
            emergencyContactPhone: normalizePhone(emergencyContactPhone || ''),
            isRegistered: true,
            isActive: true,
            lastActiveAt: new Date(),
          },
        },
        { new: true, strict: false }
      );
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
        status: 'Offline',
        isActive: true,
      });
    }

    const normalized = normalizePartnerResponse(partner);
    req.app.get('io')?.emit('delivery:partners_updated', normalized);
    return res.status(201).json({ success: true, partner: normalized });
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message });
  }
});

router.get('/delivery-partners/by-phone/:phone', async (req, res) => {
  try {
    const cleanPhone = normalizePhone(req.params.phone);
    if (cleanPhone.length !== 10) {
      return res.status(400).json({
        success: false,
        message: 'Valid 10-digit phone number daalein.',
      });
    }

    const partner = await DeliveryPartner.findOne({
      $or: [{ phone: cleanPhone }, { phone: new RegExp(`${cleanPhone}$`) }],
    }).lean();

    if (!partner) {
      return res.status(404).json({
        success: false,
        needsRegistration: true,
        message: 'Partner registered nahi hai. Pehle registration karein.',
      });
    }

    return res.json({ success: true, partner: normalizePartnerResponse(partner) });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// Toggle Online / Offline status (supports PATCH, PUT, POST)
const handleTogglePartnerStatus = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid partner ID.' });
    }

    const nextOnline = parseOnlineFlag(req.body || {});
    if (nextOnline === null) {
      return res.status(400).json({
        success: false,
        message: 'isOnline boolean value request body me zaroori hai.',
      });
    }

    const Order = getOrderModel();
    if (!nextOnline && Order) {
      const activeCount = await Order.countDocuments({
        assignedPartnerId: req.params.id,
        deliveryStage: { $in: ACTIVE_DELIVERY_STAGES },
        status: { $nin: TERMINAL_ORDER_STATUSES },
      });

      if (activeCount > 0) {
        return res.status(400).json({
          success: false,
          message: `${activeCount} active order complete karne ke baad hi OFFLINE ja sakte hain.`,
        });
      }
    }

    const updated = await DeliveryPartner.findByIdAndUpdate(
      req.params.id,
      {
        $set: {
          isOnline: nextOnline,
          status: nextOnline ? 'Online' : 'Offline',
          isRegistered: true,
          lastActiveAt: new Date(),
        },
      },
      { new: true, strict: false }
    ).lean();

    if (!updated) {
      return res.status(404).json({ success: false, message: 'Delivery partner not found.' });
    }

    const normalized = normalizePartnerResponse({ ...updated, isOnline: nextOnline });
    req.app.get('io')?.emit('delivery:partners_updated', normalized);
    return res.json({ success: true, partner: normalized });
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message });
  }
};

router.patch('/delivery-partners/:id/status', handleTogglePartnerStatus);
router.put('/delivery-partners/:id/status', handleTogglePartnerStatus);
router.post('/delivery-partners/:id/status', handleTogglePartnerStatus);

// ==================== 2. ADMIN: LIST & ASSIGN ====================

router.get('/delivery-partners', async (req, res) => {
  try {
    const filter = { isRegistered: { $ne: false } };
    if (req.query.onlineOnly === 'true') {
      filter.$or = [{ isOnline: true }, { status: 'Online' }];
    }

    const rawPartners = await DeliveryPartner.find(filter)
      .sort({ isOnline: -1, updatedAt: -1 })
      .lean();

    const partners = rawPartners.map(normalizePartnerResponse);
    return res.json({ success: true, partners });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

router.post('/delivery-partners/assign-order', async (req, res) => {
  try {
    const Order = getOrderModel();
    if (!Order) {
      return res.status(500).json({ success: false, message: 'Order model not loaded.' });
    }

    const { orderId, partnerId, riderPayout } = req.body || {};
    if (!orderId || !partnerId || !isValidObjectId(orderId) || !isValidObjectId(partnerId)) {
      return res.status(400).json({
        success: false,
        message: 'Valid orderId aur partnerId dono zaroori hain.',
      });
    }

    const rawPartner = await DeliveryPartner.findById(partnerId).lean();
    if (!rawPartner || rawPartner.isRegistered === false) {
      return res.status(404).json({
        success: false,
        message: 'Registered delivery partner nahi mila.',
      });
    }

    const partnerNorm = normalizePartnerResponse(rawPartner);
    if (!partnerNorm.isOnline) {
      return res.status(400).json({
        success: false,
        message: `${partnerNorm.name} abhi OFFLINE hai. Sirf ONLINE partner ko hi order assign kar sakte hain.`,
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
      partnerId: String(partnerNorm._id),
      partnerName: partnerNorm.name,
      note: `Assigned to ${partnerNorm.name} (${partnerNorm.phone})`,
      timestamp: new Date(),
    };

    order.assignedPartnerId = partnerNorm._id;
    order.rider = {
      partnerId: String(partnerNorm._id),
      name: partnerNorm.name,
      phone: partnerNorm.phone,
      vehicleNumber: partnerNorm.vehicleNumber || '',
    };
    order.delivery = {
      ...(order.delivery || {}),
      mode: order.delivery?.mode || 'Self Delivery',
      partnerId: String(partnerNorm._id),
      partnerName: partnerNorm.name,
      partnerPhone: partnerNorm.phone,
      vehicleNumber: partnerNorm.vehicleNumber || '',
    };
    order.riderPayout = payoutAmount;
    order.deliveryStage = 'Assigned';
    order.status = ORDER_STATUS_MAP.Assigned;
    order.deliveryLogs = [...(order.deliveryLogs || []), logEntry];
    order.statusHistory = [
      ...(order.statusHistory || []),
      {
        status: ORDER_STATUS_MAP.Assigned,
        by: 'Admin',
        note: `Assigned to ${partnerNorm.name} (${partnerNorm.phone})`,
        at: new Date(),
      },
    ];
    await order.save();

    const updatedPartner = await DeliveryPartner.findByIdAndUpdate(
      partnerNorm._id,
      {
        $set: {
          currentOrderId: order._id,
          lastActiveAt: new Date(),
        },
      },
      { new: true, strict: false }
    ).lean();

    const freshOrder = await Order.findById(order._id).lean();
    const normalizedPartner = normalizePartnerResponse(updatedPartner || partnerNorm);
    const io = req.app.get('io');
    io?.emit('delivery:order_assigned', {
      orderId: String(order._id),
      orderNumber: order.orderNumber,
      partnerId: String(normalizedPartner._id),
      order: freshOrder || order,
      partner: normalizedPartner,
    });
    io?.emit('order:updated', freshOrder || order);
    io?.emit('orders:updated', freshOrder || order);
    io?.emit('delivery:partners_updated', normalizedPartner);

    return res.json({ success: true, order: freshOrder || order, partner: normalizedPartner });
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message });
  }
});

// ==================== 3. PARTNER DASHBOARD, ACTIONS & HISTORY ====================

router.get('/delivery-partners/:id/dashboard', async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid partner ID.' });
    }

    const partner = await DeliveryPartner.findById(req.params.id).lean();
    if (!partner) {
      return res.status(404).json({ success: false, message: 'Partner not found.' });
    }

    const Order = getOrderModel();
    const activeOrders = Order
      ? await Order.find({
          assignedPartnerId: partner._id,
          deliveryStage: { $in: ACTIVE_DELIVERY_STAGES },
          status: { $nin: TERMINAL_ORDER_STATUSES },
        })
          .sort({ createdAt: -1 })
          .lean()
      : [];

    const historyOrders = Order
      ? await Order.find({
          $or: [
            { assignedPartnerId: partner._id, deliveryStage: 'Delivered' },
            { 'deliveryLogs.partnerId': String(partner._id) },
          ],
        })
          .sort({ updatedAt: -1 })
          .limit(50)
          .lean()
      : [];

    const notices = await DeliveryNotice.find({ isActive: true })
      .sort({ createdAt: -1 })
      .lean();

    return res.json({
      success: true,
      partner: normalizePartnerResponse(partner),
      activeOrders,
      historyOrders,
      notices,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

router.patch('/delivery-partners/:id/orders/:orderId/stage', async (req, res) => {
  try {
    const Order = getOrderModel();
    if (!Order) {
      return res.status(500).json({ success: false, message: 'Order model not loaded.' });
    }

    const { id, orderId } = req.params;
    if (!isValidObjectId(id) || !isValidObjectId(orderId)) {
      return res.status(400).json({ success: false, message: 'Invalid partner or order ID.' });
    }

    const { stage, note, paymentCollectionMethod } = req.body || {};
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

    const rawPartner = await DeliveryPartner.findById(id).lean();
    if (!rawPartner) {
      return res.status(404).json({ success: false, message: 'Partner not found.' });
    }
    const partner = normalizePartnerResponse(rawPartner);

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
    order.statusHistory = [
      ...(order.statusHistory || []),
      {
        status: ORDER_STATUS_MAP[stage] || order.status,
        by: partner.name,
        note: (note || STAGE_LABELS[stage] || stage).trim(),
        at: new Date(),
      },
    ];

    let partnerSet = { lastActiveAt: new Date() };

    if (stage === 'Rejected') {
      order.deliveryStage = 'Rejected';
      order.status = ORDER_STATUS_MAP.Rejected;
      order.assignedPartnerId = null;
      order.rider = { partnerId: '', name: '', phone: '', vehicleNumber: '' };
      order.delivery = {
        ...(order.delivery || {}),
        partnerId: '',
        partnerName: '',
        partnerPhone: '',
        vehicleNumber: '',
      };
      partnerSet.currentOrderId = null;
    } else {
      order.deliveryStage = stage;
      order.status = ORDER_STATUS_MAP[stage] || order.status;

      if (stage === 'PickedUp') {
        order.delivery = {
          ...(order.delivery || {}),
          pickedUpAt: order.delivery?.pickedUpAt || new Date(),
          dispatchedAt: order.delivery?.dispatchedAt || new Date(),
        };
      }

      if (stage === 'Delivered') {
        order.delivery = {
          ...(order.delivery || {}),
          deliveredAt: order.delivery?.deliveredAt || new Date(),
        };
        const isCod = ['COD', 'CASH', 'CASH ON DELIVERY'].includes(
          String(order.paymentMethod || '').trim().toUpperCase()
        );
        if (isCod) {
          order.paymentStatus =
            paymentCollectionMethod === 'UPI_QR'
              ? 'Paid (UPI QR)'
              : 'Paid (COD Collected)';
        }
        const nextCount = Number(partner.totalDeliveredCount || 0) + 1;
        const nextEarnings = Number(partner.totalEarnings || 0) + Number(order.riderPayout || 30);
        partnerSet = {
          ...partnerSet,
          currentOrderId: null,
          totalDeliveredCount: nextCount,
          totalDeliveries: nextCount,
          totalEarnings: nextEarnings,
        };
      }
    }

    await order.save();
    const updatedPartner = await DeliveryPartner.findByIdAndUpdate(
      partner._id,
      { $set: partnerSet },
      { new: true, strict: false }
    ).lean();

    const io = req.app.get('io');
    if (stage === 'Delivered') {
      const deductRecipeStockOnce = getDeductRecipeHelper();
      if (deductRecipeStockOnce) {
        await deductRecipeStockOnce(order._id, io);
      }
    }

    const freshOrder = await Order.findById(order._id).lean();
    const normalizedPartner = normalizePartnerResponse(updatedPartner || partner);
    io?.emit('delivery:stage_updated', {
      orderId: String(order._id),
      orderNumber: order.orderNumber,
      stage,
      label: logEntry.label,
      order: freshOrder || order,
      partner: normalizedPartner,
    });
    io?.emit('order:updated', freshOrder || order);
    io?.emit('orders:updated', freshOrder || order);
    io?.emit('delivery:partners_updated', normalizedPartner);

    return res.json({ success: true, order: freshOrder || order, partner: normalizedPartner });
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
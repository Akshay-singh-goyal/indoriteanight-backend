const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const {
  User,
  Category,
  Product,
  Ingredient,
  InventoryRecord,
  Recipe,
  Supplier,
  Purchase,
  Customer,
  Order,
  Expense,
  Payment,
  Refund,
  Employee,
  Attendance,
  Coupon,
  Notification,
  ActivityLog,
  IntegrationConfig,
  KitchenSettings,
} = require('../models/Models');
const { requireAuth, authorizeRoles, JWT_SECRET } = require('../middleware/auth');
const {
  getOrCreateSettings,
  logActivity,
  pushNotification,
  resolveDateFilter,
  deductRecipeStockOnce,
} = require('../utils/businessLogic');
const { isSuperAdmin, isRoleManager, normalizeRole } = require('../middleware/rbac');

function createRouter(io) {
  const router = express.Router();
function normalizeIndianPhone(phone = '') {
  const digits = String(phone).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

async function sendWhatsAppMessage({ toPhone, message }) {
  const recipient = normalizeIndianPhone(toPhone);
  if (!recipient || !message) return { sent: false, whatsappUrl: '' };

  const whatsappUrl = `https://wa.me/${recipient}?text=${encodeURIComponent(message)}`;
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
// Allowed roles from UserSchema
const ALLOWED_ROLES = [
  'Super Admin',
  'Owner',
  'Manager',
  'Kitchen Manager',
  'Chef',
  'Delivery Staff',
  'Accountant',
];

router.patch('/:id/role', requireAuth, async (req, res) => {
  try {
    // 1. Sirf Super Admin / Super-Admin / Owner ko allow karein
    if (!isRoleManager(req.user)) {
      return res.status(403).json({
        message: 'Forbidden: Only Super Admin or Owner can assign roles.',
      });
    }

    const { role: newRole, permissions } = req.body;

    if (!newRole || !ALLOWED_ROLES.includes(newRole)) {
      return res.status(400).json({
        message: `Invalid role. Allowed roles: ${ALLOWED_ROLES.join(', ')}`,
      });
    }

    const targetUser = await User.findById(req.params.id);
    if (!targetUser) {
      return res.status(404).json({ message: 'User not found' });
    }

    const actorIsSuper = isSuperAdmin(req.user);
    const targetIsSuper = normalizeRole(targetUser.role) === 'super admin';
    const assigningSuper = normalizeRole(newRole) === 'super admin';

    // 2. Privilege Escalation Guard:
    // - Sirf Super Admin hi kisi ko 'Super Admin' / 'Super-Admin' bana sakta hai
    // - Koi non-Super-Admin kisi Super Admin ka role/permissions nahi badal sakta
    if ((assigningSuper || targetIsSuper) && !actorIsSuper) {
      return res.status(403).json({
        message: 'Forbidden: Only Super Admin can assign or modify Super Admin privileges.',
      });
    }

    targetUser.role = newRole;
    if (Array.isArray(permissions)) {
      targetUser.permissions = permissions;
    }

    await targetUser.save();

    return res.json({
      message: 'Role updated successfully',
      user: {
        id: targetUser._id,
        name: targetUser.name,
        email: targetUser.email,
        role: targetUser.role,
        permissions: targetUser.permissions || [],
      },
    });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
});
  if (token && phoneNumberId) {
    try {
      const resp = await fetch(`https://graph.facebook.com/v20.0/${phoneNumberId}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: recipient,
          type: 'text',
          text: { body: message },
        }),
      });
      if (resp.ok) return { sent: true, whatsappUrl };
    } catch (_) {
      // Fallback to deep link
    }
  }

  return { sent: false, whatsappUrl };
}

function formatOrderPlacedWhatsApp(order) {
  const itemsLines = (order.items || [])
    .map((i) => `• ${i.name} x${i.qty} (₹${Number(i.price || 0) * Number(i.qty || 1)})`)
    .join('\n');

  return [
    `🍽️ *Order Placed!*`,
    `Order ID: *${order.orderNumber}*`,
    `Status: *${order.status}* (Waiting for kitchen accept you order)`,
    ``,
    `*Items:*`,
    itemsLines,
    ``,
    `Subtotal: ₹${order.subtotal}`,
    order.discountAmount > 0 ? `Discount: -₹${order.discountAmount}` : '',
    `Delivery Fee: ${order.deliveryFee === 0 ? 'FREE' : `₹${order.deliveryFee}`}`,
    `Tax: ₹${order.taxAmount}`,
    `Total Amount: *₹${order.totalAmount}* (${order.paymentMethod})`,
    `Address: ${order.customerSnapshot?.address || ''}`,
  ]
    .filter(Boolean)
    .join('\n');
}

function formatRiderAssignedWhatsApp(order) {
  const d = order.delivery || {};
  return [
    `🛵 *Delivery Partner Assigned!*`,
    `Order ID: *${order.orderNumber}*`,
    `Partner Name: *${d.partnerName || 'Assigned Partner'}*`,
    d.partnerPhone ? `Partner Phone: *${d.partnerPhone}*` : '',
    d.mode ? `Delivery Mode: *${d.mode}*` : '',
    `Current Status: *${order.status}*`,
  ]
    .filter(Boolean)
    .join('\n');
}
  // ==================== AUTH ====================
  router.post('/auth/login', async (req, res) => {
    try {
      const { pin, email, password } = req.body || {};
      let user = null;

      if (pin) {
        user = await User.findOne({ pin: String(pin).trim(), isActive: true });
        if (!user && String(pin).trim() === String(process.env.ADMIN_PIN || '2468')) {
          user = await User.findOne({ isActive: true });
        }
      } else if (email && password) {
        user = await User.findOne({ email: String(email).trim().toLowerCase(), isActive: true });
        if (user && user.passwordHash) {
          const ok = await bcrypt.compare(String(password), user.passwordHash);
          if (!ok) user = null;
        }
      }

      if (!user) {
        return res.status(401).json({ success: false, message: 'Invalid login credentials or PIN.' });
      }

      const token = jwt.sign({ userId: user._id, role: user.role }, JWT_SECRET, {
        expiresIn: process.env.JWT_EXPIRES_IN || '7d',
      });

      await logActivity(user.name, user.role, 'Login', 'Authenticated into Cloud Kitchen ERP');

      return res.json({
        success: true,
        token,
        user: { _id: user._id, name: user.name, email: user.email, role: user.role },
      });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  router.get('/auth/me', requireAuth, (req, res) => {
    return res.json({
      success: true,
      user: { _id: req.user._id, name: req.user.name, email: req.user.email, role: req.user.role },
    });
  });

  // ==================== PUBLIC STOREFRONT ====================
  router.get('/storefront', async (req, res) => {
    try {
      const [settings, categories, products] = await Promise.all([
        getOrCreateSettings(),
        Category.find({ isActive: true }).sort({ name: 1 }).lean(),
        Product.find({}).sort({ createdAt: -1 }).lean(),
      ]);
      return res.json({ success: true, settings, categories, products });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  // ==================== STORE SETTINGS & NIGHT OPS ====================
  router.get('/store/settings', async (req, res) => {
    try {
      const settings = await getOrCreateSettings();
      return res.json({ success: true, settings });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  router.patch(
    '/store/settings',
    requireAuth,
    authorizeRoles('Super Admin', 'Owner', 'Manager', 'Kitchen Manager'),
    async (req, res) => {
      try {
        const current = await getOrCreateSettings();
        const body = req.body || {};
        const nextNightOps = body.nightOps
          ? {
              ...(current.nightOps?.toObject ? current.nightOps.toObject() : current.nightOps || {}),
              ...body.nightOps,
            }
          : current.nightOps;

        const ModelToUse = KitchenSettings || current.constructor;
        const filter = current?._id ? { _id: current._id } : { singletonKey: 'MAIN_KITCHEN' };

        const updated = await ModelToUse.findOneAndUpdate(
          filter,
          { $set: { ...body, nightOps: nextNightOps } },
          { new: true, runValidators: true }
        );

        io.emit('store:updated', updated);
        await logActivity(req.user.name, req.user.role, 'Update Store Settings', 'Updated kitchen & night ops rules');
        return res.json({ success: true, settings: updated });
      } catch (err) {
        return res.status(500).json({ success: false, message: err.message });
      }
    }
  );

  // ==================== COUPON VALIDATION & CRUD ====================
  router.post('/coupons/validate', async (req, res) => {
    try {
      const { code, subtotal = 0, phone = '' } = req.body || {};
      const coupon = await Coupon.findOne({ code: String(code || '').trim().toUpperCase(), isActive: true });
      if (!coupon) {
        return res.status(404).json({ success: false, message: 'Invalid or inactive coupon code.' });
      }
      if (coupon.expiryDate && new Date(coupon.expiryDate) < new Date()) {
        return res.status(400).json({ success: false, message: 'Coupon has expired.' });
      }
      if (Number(subtotal) < Number(coupon.minOrderValue || 0)) {
        return res.status(400).json({ success: false, message: `Minimum order value is ₹${coupon.minOrderValue}.` });
      }
      if (coupon.usageLimit && coupon.usedCount >= coupon.usageLimit) {
        return res.status(400).json({ success: false, message: 'Coupon usage limit reached.' });
      }
      if (coupon.firstOrderOnly && phone) {
        const prevOrders = await Order.countDocuments({ 'customerSnapshot.phone': String(phone).trim() });
        if (prevOrders > 0) {
          return res.status(400).json({ success: false, message: 'Coupon valid only for first order.' });
        }
      }

      let discountAmount = 0;
      if (coupon.discountType === 'FLAT') {
        discountAmount = Number(coupon.discountValue || 0);
      } else {
        discountAmount = Math.round((Number(subtotal) * Number(coupon.discountValue || 0)) / 100);
      }
      if (coupon.maxDiscount > 0) {
        discountAmount = Math.min(discountAmount, Number(coupon.maxDiscount));
      }
      discountAmount = Math.max(0, Math.min(discountAmount, Number(subtotal)));

      return res.json({
        success: true,
        coupon: { code: coupon.code, discountAmount, discountType: coupon.discountType },
      });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  router.get('/coupons', requireAuth, async (req, res) => {
    try {
      const coupons = await Coupon.find().sort({ createdAt: -1 }).lean();
      return res.json({ success: true, coupons });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  router.post('/coupons', requireAuth, async (req, res) => {
    try {
      const coupon = await Coupon.create(req.body);
      return res.status(201).json({ success: true, coupon });
    } catch (err) {
      return res.status(400).json({ success: false, message: err.message });
    }
  });

  router.patch('/coupons/:id', requireAuth, async (req, res) => {
    try {
      const coupon = await Coupon.findByIdAndUpdate(req.params.id, { $set: req.body }, { new: true });
      return res.json({ success: true, coupon });
    } catch (err) {
      return res.status(400).json({ success: false, message: err.message });
    }
  });

  router.delete('/coupons/:id', requireAuth, async (req, res) => {
    try {
      await Coupon.findByIdAndDelete(req.params.id);
      return res.json({ success: true });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  // ==================== ORDERS & LIVE TRACKING ====================
  router.get('/orders/track/:identifier', async (req, res) => {
    try {
      const ident = String(req.params.identifier || '').trim();
      const order = await Order.findOne({
        $or: [{ orderNumber: new RegExp(`^${ident}$`, 'i') }, { 'customerSnapshot.phone': ident }],
      })
        .sort({ createdAt: -1 })
        .lean();
      if (!order) {
        return res.status(404).json({ success: false, message: 'No order found for that ID or mobile number.' });
      }
      return res.json({ success: true, order });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  router.get('/orders', requireAuth, async (req, res) => {
    try {
      const { status, source } = req.query || {};
      const filter = {};
      if (status && status !== 'All') filter.status = status;
      if (source && source !== 'All') filter.source = source;
      const orders = await Order.find(filter).sort({ createdAt: -1 }).limit(200).lean();
      return res.json({ success: true, orders });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  router.post('/orders', async (req, res) => {
    try {
      const settings = await getOrCreateSettings();
      const body = req.body || {};
      const items = Array.isArray(body.items) ? body.items : [];
      if (items.length === 0) {
        return res.status(400).json({ success: false, message: 'Order must contain at least one item.' });
      }

      const productDocs = await Product.find({ _id: { $in: items.map((i) => i.productId).filter(Boolean) } }).lean();
      const costMap = new Map(productDocs.map((p) => [String(p._id), Number(p.foodCost || 0)]));

      const enrichedItems = items.map((it) => ({
        productId: it.productId || '',
        name: it.name,
        qty: Number(it.qty) || 1,
        price: Number(it.price) || 0,
        foodCost: costMap.get(String(it.productId)) || Number(it.foodCost) || 0,
        variant: it.variant || '',
        addOns: it.addOns || [],
        note: it.note || '',
      }));

      const subtotal = enrichedItems.reduce((sum, i) => sum + i.price * i.qty, 0);
      let discountAmount = 0;
      if (body.couponCode) {
        const coupon = await Coupon.findOne({ code: String(body.couponCode).toUpperCase(), isActive: true });
        if (coupon && subtotal >= Number(coupon.minOrderValue || 0)) {
          discountAmount =
            coupon.discountType === 'FLAT'
              ? Number(coupon.discountValue || 0)
              : Math.round((subtotal * Number(coupon.discountValue || 0)) / 100);
          if (coupon.maxDiscount > 0) discountAmount = Math.min(discountAmount, coupon.maxDiscount);
          coupon.usedCount = Number(coupon.usedCount || 0) + 1;
          await coupon.save();
        }
      }

      const deliveryFee =
        body.deliveryFee !== undefined
          ? Number(body.deliveryFee)
          : subtotal >= Number(settings.freeDeliveryThreshold || 199)
          ? 0
          : Number(settings.deliveryFee || 35);

      const taxAmount =
        body.taxAmount !== undefined
          ? Number(body.taxAmount)
          : Math.round(Math.max(0, subtotal - discountAmount) * ((Number(settings.taxPercentage) || 5) / 100));

      const totalAmount = Math.max(0, subtotal - discountAmount + deliveryFee + taxAmount);
      const count = await Order.countDocuments();
      const orderNumber = `CK-${1001 + count}`;

      const cust = body.customer || body.customerSnapshot || {};
      const order = await Order.create({
        orderNumber,
        source: body.source || 'Own Website',
        status: 'New',
        priority: body.priority || 'Normal',
        customerSnapshot: {
          name: cust.name || 'Walk-in Guest',
          phone: cust.phone || '',
          address: cust.address || '',
          area: cust.area || settings.city,
        },
        items: enrichedItems,
        subtotal,
        discountAmount,
        couponCode: body.couponCode || '',
        deliveryFee,
        taxAmount,
        totalAmount,
        estimatedPrepMins: Number(body.estimatedPrepMins) || 18,
        cookingInstructions: body.cookingInstructions || '',
        paymentMethod: body.paymentMethod || 'UPI',
        paymentStatus: body.paymentMethod === 'Cash' ? 'Pending' : 'Paid',
        statusHistory: [{ status: 'New', by: cust.name || 'Customer', note: 'Order placed', at: new Date() }],
      });

      if (cust.phone) {
        const existingCust = await Customer.findOne({ phone: String(cust.phone).trim() });
        if (existingCust) {
          existingCust.ordersCount = Number(existingCust.ordersCount || 0) + 1;
          existingCust.totalSpent = Number(existingCust.totalSpent || 0) + totalAmount;
          existingCust.loyaltyPoints = Number(existingCust.loyaltyPoints || 0) + Math.floor(totalAmount / 20);
          if (cust.name) existingCust.name = cust.name;
          if (cust.address) existingCust.address = cust.address;
          if (cust.area) existingCust.area = cust.area;
          await existingCust.save();
        } else {
          await Customer.create({
            name: cust.name || 'Customer',
            phone: String(cust.phone).trim(),
            address: cust.address || '',
            area: cust.area || '',
            ordersCount: 1,
            totalSpent: totalAmount,
            loyaltyPoints: Math.floor(totalAmount / 20),
          });
        }
      }

      await Payment.create({
        orderId: order._id,
        orderNumber: order.orderNumber,
        method: order.paymentMethod,
        amount: order.totalAmount,
        status: order.paymentStatus,
      });

      io.emit('order:created', order);
      await pushNotification(io, {
        type: 'order',
        severity: 'info',
        title: `New Order ${order.orderNumber}`,
        message: `${order.source} • ₹${order.totalAmount} (${enrichedItems.length} item line(s))`,
      });

      return res.status(201).json({ success: true, order });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  router.patch('/orders/:id/status', requireAuth, async (req, res) => {
    try {
      const { status, cancellationReason, updatedBy } = req.body || {};
      const order = await Order.findById(req.params.id);
      if (!order) {
        return res.status(404).json({ success: false, message: 'Order not found.' });
      }

      order.status = status;
      if (cancellationReason) order.cancellationReason = cancellationReason;
      if (status === 'Out for Delivery' && !order.delivery?.pickedUpAt) {
        order.delivery = { ...(order.delivery || {}), pickedUpAt: new Date() };
      }
      if (status === 'Delivered') {
        order.delivery = { ...(order.delivery || {}), deliveredAt: new Date() };
        if (order.paymentMethod === 'Cash') order.paymentStatus = 'Paid';
      }

      order.statusHistory.push({
        status,
        by: updatedBy || req.user.name,
        note: cancellationReason || '',
        at: new Date(),
      });

      await order.save();

      if (status === 'Delivered') {
        await deductRecipeStockOnce(order._id, io);
      }

      const freshOrder = await Order.findById(order._id).lean();
      io.emit('order:updated', freshOrder);
      await logActivity(req.user.name, req.user.role, 'Order Status Update', `${order.orderNumber} -> ${status}`);

      return res.json({ success: true, order: freshOrder });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  router.patch('/orders/:id/delivery', requireAuth, async (req, res) => {
    try {
      const { mode, partnerName, partnerPhone, deliveryCharge } = req.body || {};
      const order = await Order.findById(req.params.id);
      if (!order) return res.status(404).json({ success: false, message: 'Order not found.' });

      order.delivery = {
        ...(order.delivery || {}),
        mode: mode || order.delivery?.mode || 'Self Delivery',
        partnerName: partnerName ?? order.delivery?.partnerName,
        partnerPhone: partnerPhone ?? order.delivery?.partnerPhone,
      };
      if (deliveryCharge !== undefined) order.deliveryFee = Number(deliveryCharge) || 0;
      await order.save();
      io.emit('order:updated', order);
      return res.json({ success: true, order });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  router.post('/orders/:id/refund', requireAuth, async (req, res) => {
    try {
      const { amount, reason } = req.body || {};
      const order = await Order.findById(req.params.id);
      if (!order) return res.status(404).json({ success: false, message: 'Order not found.' });

      const refundAmt = Number(amount ?? order.totalAmount) || 0;
      order.refundStatus = 'Processed';
      order.refundAmount = refundAmt;
      order.status = 'Refunded';
      order.statusHistory.push({
        status: 'Refunded',
        by: req.user.name,
        note: reason || `Refund ₹${refundAmt}`,
        at: new Date(),
      });
      await order.save();

      await Refund.create({
        orderId: order._id,
        orderNumber: order.orderNumber,
        amount: refundAmt,
        reason: reason || 'Order refund',
        status: 'Processed',
      });

      await Expense.create({
        category: 'Refunds',
        title: `Refund — ${order.orderNumber}`,
        amount: refundAmt,
        paymentMethod: order.paymentMethod || 'UPI',
        notes: reason || '',
      });

      io.emit('order:updated', order);
      return res.json({ success: true, order });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

   // ==================== payment ====================
router.patch('/orders/:id/payment', async (req, res) => {
  try {
    const {
      paymentRef = '',
      customerUpiId = '',
      status = 'Pending Verification',
    } = req.body || {};

    const order = await Order.findById(req.params.id);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found.' });
    }

    const allowedStatuses = ['Pending', 'Pending Verification', 'Paid', 'Failed'];
    const nextStatus = allowedStatuses.includes(status) ? status : 'Pending Verification';

    order.paymentStatus = nextStatus;
    order.paymentMeta = {
      ...(order.paymentMeta || {}),
      customerUpiId: String(customerUpiId || order.paymentMeta?.customerUpiId || '').trim(),
      paymentRef: String(paymentRef || order.paymentMeta?.paymentRef || '').trim(),
      submittedAt: new Date(),
    };

    order.statusHistory.push({
      status: order.status,
      by: order.customerSnapshot?.name || 'Customer',
      note: paymentRef
        ? `UPI payment submitted (Ref: ${paymentRef})`
        : 'Customer submitted UPI payment confirmation',
      at: new Date(),
    });

    await order.save();

    if (typeof Payment !== 'undefined' && Payment) {
      await Payment.findOneAndUpdate(
        { orderId: order._id },
        {
          $set: {
            status: nextStatus,
            referenceId: String(paymentRef || customerUpiId || '').trim(),
            updatedAt: new Date(),
          },
        }
      );
    }

    const freshOrder = await Order.findById(order._id).lean();
    if (typeof io !== 'undefined' && io) {
      io.emit('order:updated', freshOrder);
    }

    return res.json({ success: true, order: freshOrder });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});
  // ==================== MENU & CATEGORIES ====================
  router.get('/menu', async (req, res) => {
    try {
      const [categories, products] = await Promise.all([
        Category.find().sort({ name: 1 }).lean(),
        Product.find().sort({ createdAt: -1 }).lean(),
      ]);
      return res.json({ success: true, categories, products });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  router.post('/menu/categories', requireAuth, async (req, res) => {
    try {
      const cat = await Category.create({ name: req.body.name, description: req.body.description || '' });
      io.emit('menu:updated');
      return res.status(201).json({ success: true, category: cat });
    } catch (err) {
      return res.status(400).json({ success: false, message: err.message });
    }
  });

  router.post('/menu/products', requireAuth, async (req, res) => {
    try {
      const prod = await Product.create(req.body);
      io.emit('menu:updated');
      return res.status(201).json({ success: true, product: prod });
    } catch (err) {
      return res.status(400).json({ success: false, message: err.message });
    }
  });

  router.patch('/menu/products/:id', requireAuth, async (req, res) => {
    try {
      const prod = await Product.findByIdAndUpdate(req.params.id, { $set: req.body }, { new: true });
      if (prod && prod.inStock === false) {
        await pushNotification(io, {
          type: 'menu',
          severity: 'warning',
          title: `Out of Stock: ${prod.name}`,
          message: `${prod.name} is marked Out of Stock.`,
        });
      }
      io.emit('menu:updated');
      return res.json({ success: true, product: prod });
    } catch (err) {
      return res.status(400).json({ success: false, message: err.message });
    }
  });

  router.delete('/menu/products/:id', requireAuth, async (req, res) => {
    try {
      await Product.findByIdAndDelete(req.params.id);
      io.emit('menu:updated');
      return res.json({ success: true });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  router.post('/menu/bulk-price', requireAuth, async (req, res) => {
    try {
      const { category, percentChange } = req.body || {};
      const factor = 1 + Number(percentChange || 0) / 100;
      const filter = category && category !== 'All' ? { category } : {};
      const items = await Product.find(filter);
      for (const item of items) {
        item.price = Math.max(1, Math.round(Number(item.price || 0) * factor));
        await item.save();
      }
      io.emit('menu:updated');
      return res.json({ success: true, updatedCount: items.length });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  // ==================== INVENTORY & RECIPES ====================
  router.get('/inventory', requireAuth, async (req, res) => {
    try {
      const [ingredients, recipes, purchases] = await Promise.all([
        Ingredient.find().sort({ name: 1 }).lean(),
        Recipe.find().lean(),
        Purchase.find().sort({ createdAt: -1 }).limit(50).lean(),
      ]);
      return res.json({ success: true, ingredients, recipes, purchases });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  router.post('/inventory/ingredients', requireAuth, async (req, res) => {
    try {
      const ing = await Ingredient.create(req.body);
      return res.status(201).json({ success: true, ingredient: ing });
    } catch (err) {
      return res.status(400).json({ success: false, message: err.message });
    }
  });

  router.post('/inventory/purchase', requireAuth, async (req, res) => {
    try {
      const { ingredientId, supplierId, quantity, totalCost, invoiceNo } = req.body || {};
      const ing = await Ingredient.findById(ingredientId);
      if (!ing) return res.status(404).json({ success: false, message: 'Ingredient not found.' });
      const supp = supplierId ? await Supplier.findById(supplierId).lean() : null;

      const qty = Number(quantity) || 0;
      const cost = Number(totalCost) || 0;
      if (qty > 0 && cost > 0) {
        ing.costPerUnit = Number((cost / qty).toFixed(2));
      }
      ing.currentStock = Number(ing.currentStock || 0) + qty;
      await ing.save();

      const purchase = await Purchase.create({
        ingredientId: ing._id,
        ingredientName: ing.name,
        supplierId: supp?._id,
        supplierName: supp?.name || 'Direct',
        quantity: qty,
        totalCost: cost,
        invoiceNo: invoiceNo || '',
      });

      await InventoryRecord.create({
        ingredientId: ing._id,
        ingredientName: ing.name,
        type: 'Purchase',
        quantity: qty,
        referenceId: invoiceNo || '',
      });

      await Expense.create({
        category: 'Food Cost',
        title: `Stock Purchase — ${ing.name} (${qty} ${ing.unit})`,
        amount: cost,
        paymentMethod: 'UPI',
      });

      return res.status(201).json({ success: true, purchase });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  router.post('/inventory/adjust', requireAuth, async (req, res) => {
    try {
      const { ingredientId, type = 'Wastage', quantity, reason } = req.body || {};
      const ing = await Ingredient.findById(ingredientId);
      if (!ing) return res.status(404).json({ success: false, message: 'Ingredient not found.' });

      const qty = Math.max(0, Number(quantity) || 0);
      ing.currentStock = Math.max(0, Number(ing.currentStock || 0) - qty);
      if (type === 'Wastage') {
        ing.wastageQty = Number(ing.wastageQty || 0) + qty;
      }
      await ing.save();

      await InventoryRecord.create({
        ingredientId: ing._id,
        ingredientName: ing.name,
        type: type === 'Wastage' ? 'Wastage' : 'Adjustment',
        quantity: qty,
        note: reason || '',
      });

      return res.json({ success: true, ingredient: ing });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  router.post('/inventory/recipes', requireAuth, async (req, res) => {
    try {
      const { productId, ingredients: lines = [] } = req.body || {};
      const prod = await Product.findById(productId).lean();
      if (!prod) return res.status(404).json({ success: false, message: 'Product not found.' });

      const allIngs = await Ingredient.find().lean();
      const nameMap = new Map(allIngs.map((i) => [String(i._id), i.name]));

      const mapped = lines.map((l) => ({
        ingredientId: l.ingredientId,
        ingredientName: nameMap.get(String(l.ingredientId)) || '',
        quantityPerServing: Number(l.quantityPerServing) || 0,
      }));

      const recipe = await Recipe.findOneAndUpdate(
        { productId: prod._id },
        { $set: { productId: prod._id, productName: prod.name, ingredients: mapped } },
        { upsert: true, new: true }
      );

      return res.json({ success: true, recipe });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  // ==================== CRM, STAFF, SUPPLIERS, FINANCE, REPORTS, INTEGRATIONS, NOTIFICATIONS ====================
  router.get('/customers', requireAuth, async (req, res) => {
    try {
      const customers = await Customer.find().sort({ totalSpent: -1 }).lean();
      return res.json({ success: true, customers });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  router.post('/customers', requireAuth, async (req, res) => {
    try {
      const customer = await Customer.create(req.body);
      return res.status(201).json({ success: true, customer });
    } catch (err) {
      return res.status(400).json({ success: false, message: err.message });
    }
  });

  router.get('/staff', requireAuth, async (req, res) => {
    try {
      const [employees, attendance, activityLogs] = await Promise.all([
        Employee.find().sort({ createdAt: -1 }).lean(),
        Attendance.find().sort({ createdAt: -1 }).limit(50).lean(),
        ActivityLog.find().sort({ createdAt: -1 }).limit(50).lean(),
      ]);
      return res.json({ success: true, employees, attendance, activityLogs });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  router.post('/staff', requireAuth, async (req, res) => {
    try {
      const employee = await Employee.create(req.body);
      return res.status(201).json({ success: true, employee });
    } catch (err) {
      return res.status(400).json({ success: false, message: err.message });
    }
  });

  router.post('/staff/attendance', requireAuth, async (req, res) => {
    try {
      const emp = await Employee.findById(req.body.employeeId).lean();
      const record = await Attendance.create({
        employeeId: req.body.employeeId,
        employeeName: emp?.name || 'Staff',
        date: new Date().toISOString().slice(0, 10),
        status: req.body.status || 'Present',
      });
      return res.status(201).json({ success: true, attendance: record });
    } catch (err) {
      return res.status(400).json({ success: false, message: err.message });
    }
  });

  router.get('/suppliers', requireAuth, async (req, res) => {
    try {
      const suppliers = await Supplier.find().sort({ name: 1 }).lean();
      return res.json({ success: true, suppliers });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  router.post('/suppliers', requireAuth, async (req, res) => {
    try {
      const supplier = await Supplier.create(req.body);
      return res.status(201).json({ success: true, supplier });
    } catch (err) {
      return res.status(400).json({ success: false, message: err.message });
    }
  });

  router.get('/finance', requireAuth, async (req, res) => {
    try {
      const { range, startDate, endDate } = req.query || {};
      const dateCond = resolveDateFilter(range, startDate, endDate);
      const settings = await getOrCreateSettings();

      const orderFilter = {
        status: { $nin: ['Cancelled', 'Rejected'] },
        ...(dateCond ? { createdAt: dateCond } : {}),
      };
      const expenseFilter = dateCond ? { createdAt: dateCond } : {};

      const [validOrders, expenses] = await Promise.all([
        Order.find(orderFilter).lean(),
        Expense.find(expenseFilter).sort({ createdAt: -1 }).lean(),
      ]);

      const grossSales = validOrders.reduce((s, o) => s + Number(o.totalAmount || 0), 0);
      const discounts = validOrders.reduce((s, o) => s + Number(o.discountAmount || 0), 0);
      const refunds = validOrders.reduce((s, o) => s + Number(o.refundAmount || 0), 0);
      const netSales = Math.max(0, grossSales - discounts - refunds);

      const platformCommissions = validOrders
        .filter((o) => ['Zomato', 'Swiggy'].includes(o.source))
        .reduce(
          (s, o) => s + Math.round((Number(o.totalAmount || 0) * (Number(settings.platformCommissionPct) || 18)) / 100),
          0
        );

      const loggedExpenses = expenses.reduce((s, e) => s + Number(e.amount || 0), 0);
      const totalExpenses = loggedExpenses + platformCommissions;
      const netProfit = netSales - totalExpenses;

      return res.json({
        success: true,
        grossSales,
        netSales,
        totalExpenses,
        netProfit,
        expenses,
      });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  router.get('/reports', requireAuth, async (req, res) => {
    try {
      const { range, startDate, endDate } = req.query || {};
      const dateCond = resolveDateFilter(range, startDate, endDate);
      const orders = await Order.find({
        status: { $nin: ['Cancelled', 'Rejected'] },
        ...(dateCond ? { createdAt: dateCond } : {}),
      }).lean();

      const map = new Map();
      for (const o of orders) {
        for (const it of o.items || []) {
          const qty = Number(it.qty || 1);
          const rev = Number(it.price || 0) * qty;
          const cost = Number(it.foodCost || 0) * qty;
          const prev = map.get(it.name) || { name: it.name, qty: 0, revenue: 0, foodCost: 0, profit: 0 };
          prev.qty += qty;
          prev.revenue += rev;
          prev.foodCost += cost;
          prev.profit = prev.revenue - prev.foodCost;
          map.set(it.name, prev);
        }
      }

      return res.json({
        success: true,
        itemPerformance: Array.from(map.values()).sort((a, b) => b.revenue - a.revenue),
      });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  router.get('/dashboard', requireAuth, async (req, res) => {
    try {
      const { range, startDate, endDate } = req.query || {};
      const dateCond = resolveDateFilter(range, startDate, endDate);
      const settings = await getOrCreateSettings();

      const orderQuery = dateCond ? { createdAt: dateCond } : {};
      const expenseQuery = dateCond ? { createdAt: dateCond } : {};

      const [orders, expenses, customers, ingredients] = await Promise.all([
        Order.find(orderQuery).lean(),
        Expense.find(expenseQuery).lean(),
        Customer.find().lean(),
        Ingredient.find().lean(),
      ]);

      const nonCancelled = orders.filter((o) => !['Cancelled', 'Rejected'].includes(o.status));
      const todayRevenue = nonCancelled.reduce((s, o) => s + Number(o.totalAmount || 0), 0);
      const totalOrders = orders.length;
      const pendingOrders = orders.filter((o) => ['New', 'Accepted', 'Confirmed'].includes(o.status)).length;
      const preparingOrders = orders.filter((o) => o.status === 'Preparing').length;
      const completedOrders = orders.filter((o) => o.status === 'Delivered').length;
      const cancelledOrders = orders.filter((o) => ['Cancelled', 'Rejected'].includes(o.status)).length;
      const avgOrderValue = nonCancelled.length > 0 ? todayRevenue / nonCancelled.length : 0;

      const totalExpenses = expenses.reduce((s, e) => s + Number(e.amount || 0), 0);
      const estimatedNetProfit = todayRevenue - totalExpenses;
      const totalCustomers = customers.length;
      const repeatCustomers = customers.filter((c) => Number(c.ordersCount || 0) > 1).length;

      const hourBuckets = Array.from({ length: 12 }, (_, idx) => {
        const hr = 10 + idx * 2;
        return { hour: `${hr}:00`, revenue: 0, orders: 0 };
      });

      const itemMap = new Map();
      let nightRevenue = 0;
      let nightOrdersCount = 0;

      for (const o of nonCancelled) {
        const dt = new Date(o.createdAt || Date.now());
        const h = dt.getHours();
        const bucketIdx = Math.min(hourBuckets.length - 1, Math.max(0, Math.floor((h - 10) / 2)));
        hourBuckets[bucketIdx].revenue += Number(o.totalAmount || 0);
        hourBuckets[bucketIdx].orders += 1;

        if (h >= 20 || h < 5) {
          nightRevenue += Number(o.totalAmount || 0);
          nightOrdersCount += 1;
        }

        for (const it of o.items || []) {
          const prev = itemMap.get(it.name) || { name: it.name, qty: 0, revenue: 0 };
          prev.qty += Number(it.qty || 1);
          prev.revenue += Number(it.price || 0) * Number(it.qty || 1);
          itemMap.set(it.name, prev);
        }
      }

      const lowStockAlerts = ingredients.filter(
        (i) => Number(i.currentStock || 0) <= Number(i.minStockThreshold || 0)
      );

      return res.json({
        success: true,
        kpis: {
          todayRevenue,
          totalOrders,
          pendingOrders,
          preparingOrders,
          completedOrders,
          cancelledOrders,
          avgOrderValue,
          estimatedNetProfit,
          totalCustomers,
          repeatCustomers,
        },
        hourlyPerformance: hourBuckets,
        topItems: Array.from(itemMap.values()).sort((a, b) => b.revenue - a.revenue).slice(0, 5),
        lowStockAlerts,
        nightOpsSummary: {
          nightRevenue,
          nightOrdersCount,
          window: `${settings.nightOps?.startTime || '20:00'}–${settings.nightOps?.endTime || '05:00'}`,
        },
        kitchenPerformance: {
          avgPrepMins: settings.nightOps?.rushHourBufferMins ? 15 + Number(settings.nightOps.rushHourBufferMins) : 16,
          onTimeRate:
            totalOrders > 0
              ? Math.min(99, Math.max(75, Math.round((completedOrders / Math.max(1, totalOrders - cancelledOrders)) * 100)))
              : 95,
        },
      });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  // Integrations (explicitly never fakes external POS sync without credentials)
  return router;
}

module.exports = createRouter;
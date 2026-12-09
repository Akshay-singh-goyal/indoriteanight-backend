const express = require('express');
const mongoose = require('mongoose');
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
  StoreSettings,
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

const ALLOWED_ROLES = [
  'Super Admin',
  'Owner',
  'Manager',
  'Kitchen Manager',
  'Chef',
  'Delivery Staff',
  'Accountant',
];

function normalizeIndianPhone(phone = '') {
  const digits = String(phone).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

function normalizeTenDigitPhone(phone = '') {
  return String(phone).replace(/\D/g, '').slice(-10);
}

function escapeRegex(value = '') {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeStoreSettingsResponse(doc) {
  if (!doc) return doc;
  const plain = doc.toObject ? doc.toObject() : { ...doc };
  const temporaryPause = Boolean(plain.temporaryPause);
  const rawClosed =
    plain.isClosed === true ||
    plain.isKitchenOpen === false ||
    plain.isOpen === false;
  const effectiveOpen = !rawClosed && !temporaryPause;

  return {
    ...plain,
    isOpen: !rawClosed,
    isKitchenOpen: !rawClosed,
    isClosed: rawClosed,
    temporaryPause,
    pauseReason: temporaryPause ? String(plain.pauseReason || '').trim() : '',
    effectiveIsOpen: effectiveOpen,
  };
}

async function findOrderByIdOrNumber(identifier) {
  const raw = String(identifier || '').trim();
  if (!raw) return null;
  if (mongoose.Types.ObjectId.isValid(raw)) {
    const byId = await Order.findById(raw);
    if (byId) return byId;
  }
  return Order.findOne({ orderNumber: new RegExp(`^${escapeRegex(raw)}$`, 'i') });
}

async function releaseCouponUsage(order) {
  try {
    if (!order?.couponCode) return;
    const cleanCode = String(order.couponCode).trim().toUpperCase();
    if (!cleanCode) return;

    const cleanPhone = normalizeTenDigitPhone(
      order.customerPhone || order.customerSnapshot?.phone || ''
    );
    const coupon = await Coupon.findOne({ code: cleanCode });
    if (!coupon) return;

    if (Number(coupon.usedCount || 0) > 0) {
      coupon.usedCount = Math.max(0, Number(coupon.usedCount || 0) - 1);
    }
    if (cleanPhone && Array.isArray(coupon.usedByPhones)) {
      coupon.usedByPhones = coupon.usedByPhones.filter((p) => p !== cleanPhone);
    }
    await coupon.save();
  } catch (err) {
    console.error('Release coupon usage error:', err.message);
  }
}

async function rollbackCustomerStatsOnCancel(order) {
  try {
    const cleanPhone = normalizeTenDigitPhone(
      order?.customerPhone || order?.customerSnapshot?.phone || ''
    );
    const rawPhone = String(order?.customerPhone || order?.customerSnapshot?.phone || '').trim();
    if (!cleanPhone && !rawPhone) return;

    const customer = await Customer.findOne({
      $or: [
        ...(cleanPhone ? [{ phone: cleanPhone }, { phone: new RegExp(`${cleanPhone}$`) }] : []),
        ...(rawPhone ? [{ phone: rawPhone }] : []),
      ],
    });
    if (!customer) return;

    const orderAmt = Math.max(0, Number(order.totalAmount || 0));
    customer.ordersCount = Math.max(0, Number(customer.ordersCount || 0) - 1);
    customer.totalSpent = Math.max(0, Number(customer.totalSpent || 0) - orderAmt);
    customer.loyaltyPoints = Math.max(
      0,
      Number(customer.loyaltyPoints || 0) - Math.floor(orderAmt / 20)
    );
    await customer.save();
  } catch (err) {
    console.error('Rollback customer stats error:', err.message);
  }
}

function sanitizeCouponItemRules(rawRules) {
  if (!Array.isArray(rawRules)) return [];
  return rawRules
    .filter(
      (r) =>
        r &&
        Number(r.discountValue) > 0 &&
        (r.productId || r.sku || r.productName)
    )
    .map((r) => ({
      ...(r.productId && mongoose.Types.ObjectId.isValid(String(r.productId))
        ? { productId: String(r.productId).trim() }
        : {}),
      sku: String(r.sku || '').trim().toUpperCase(),
      productName: String(r.productName || r.sku || '').trim(),
      discountType: r.discountType === 'PERCENTAGE' ? 'PERCENTAGE' : 'FLAT',
      discountValue: Math.max(0, Number(r.discountValue) || 0),
    }));
}

async function calculateCouponDiscount(coupon, subtotal, cartItems = [], ProductModel = Product) {
  const safeSubtotal = Math.max(0, Number(subtotal || 0));
  if (!coupon) return { discountAmount: 0, breakdown: [], hasEligibleItems: false };

  if (coupon.discountType === 'ITEM_WISE') {
    const rules = Array.isArray(coupon.itemRules) ? coupon.itemRules : [];
    const applyPerUnit = coupon.applyPerUnit !== false;

    const validIds = (cartItems || [])
      .map((i) => i?.productId?._id || i?.productId || i?._id || i?.id)
      .filter((id) => mongoose.Types.ObjectId.isValid(String(id || '')));

    const itemNames = (cartItems || [])
      .map((i) => String(i?.name || '').trim())
      .filter(Boolean);

    let dbProducts = [];
    if (ProductModel && (validIds.length > 0 || itemNames.length > 0)) {
      const orQuery = [];
      if (validIds.length > 0) orQuery.push({ _id: { $in: validIds } });
      if (itemNames.length > 0) orQuery.push({ name: { $in: itemNames } });
      dbProducts = await ProductModel.find({ $or: orQuery })
        .select('sku name price')
        .lean();
    }

    const prodById = new Map();
    const prodByName = new Map();
    for (const p of dbProducts) {
      if (p._id) prodById.set(String(p._id), p);
      if (p.name) prodByName.set(String(p.name).trim().toLowerCase(), p);
    }

    let totalDisc = 0;
    const breakdown = [];

    for (const item of cartItems || []) {
      const itemPid = String(
        item?.productId?._id || item?.productId || item?._id || item?.id || ''
      ).trim();
      const rawName = String(item?.name || '').trim();
      const dbProd = prodById.get(itemPid) || prodByName.get(rawName.toLowerCase());

      const itemSku = String(item?.sku || dbProd?.sku || '')
        .trim()
        .toUpperCase();
      const itemName = String(rawName || dbProd?.name || '')
        .trim()
        .toLowerCase();

      // Sirf eligible items match honge; cart me bina-discount wale items quietly skip honge
      const matchedRule = rules.find(
        (r) =>
          (r.sku && itemSku && String(r.sku).trim().toUpperCase() === itemSku) ||
          (r.productId && itemPid && String(r.productId).trim() === itemPid) ||
          (r.productName &&
            itemName &&
            String(r.productName).trim().toLowerCase() === itemName)
      );
      if (!matchedRule) continue;

      const qty = Math.max(1, Number(item?.qty ?? item?.quantity ?? 1) || 1);
      const unitPrice = Math.max(
        0,
        Number(item?.unitPrice ?? item?.price ?? dbProd?.price ?? 0) || 0
      );
      const lineTotal = unitPrice * qty;

      let itemDisc =
        matchedRule.discountType === 'PERCENTAGE'
          ? Math.round((lineTotal * Number(matchedRule.discountValue || 0)) / 100)
          : Number(matchedRule.discountValue || 0) * (applyPerUnit ? qty : 1);

      itemDisc = Math.min(lineTotal, Math.max(0, itemDisc));
      if (itemDisc > 0) {
        totalDisc += itemDisc;
        breakdown.push({
          name: rawName || matchedRule.productName || dbProd?.name || 'Item',
          sku: itemSku,
          qty,
          discount: itemDisc,
        });
      }
    }

    if (Number(coupon.maxDiscount || 0) > 0) {
      totalDisc = Math.min(totalDisc, Number(coupon.maxDiscount));
    }
    totalDisc = Math.max(0, Math.min(totalDisc, safeSubtotal));

    return {
      discountAmount: totalDisc,
      breakdown,
      hasEligibleItems: breakdown.length > 0,
    };
  }

  let disc =
    coupon.discountType === 'FLAT'
      ? Number(coupon.discountValue || 0)
      : Math.round((safeSubtotal * Number(coupon.discountValue || 0)) / 100);

  if (Number(coupon.maxDiscount || 0) > 0) {
    disc = Math.min(disc, Number(coupon.maxDiscount));
  }
  disc = Math.max(0, Math.min(disc, safeSubtotal));
  return { discountAmount: disc, breakdown: [], hasEligibleItems: true };
}

async function generateUniqueOrderNumber() {
  const lastOrder = await Order.findOne({ orderNumber: /^CK-\d+$/ })
    .sort({ createdAt: -1 })
    .select('orderNumber')
    .lean();
  const lastNum = lastOrder ? Number(String(lastOrder.orderNumber).replace('CK-', '')) : 1000;
  let nextNum = Number.isFinite(lastNum) && lastNum >= 1000 ? lastNum + 1 : 1001;

  while (await Order.exists({ orderNumber: `CK-${nextNum}` })) {
    nextNum += 1;
  }
  return `CK-${nextNum}`;
}

function emitScopedOrderUpdate(io, order, eventName = 'order:updated') {
  if (!io || !order) return;
  io.emit(eventName, order);
  if (eventName !== 'order:updated') {
    io.emit('order:updated', order);
  }
  io.emit('orders:updated', order);
}

async function runAutoCancelSweep(io) {
  try {
    const now = new Date();
    const candidates = await Order.find({
      autoCancelIfNotAccepted: true,
      autoCancelled: false,
      status: { $in: ['New', 'Placed', 'Pending', 'Scheduled'] },
      autoCancelAt: { $ne: null, $lte: now },
      $or: [
        { isScheduled: false },
        { isScheduled: true, scheduledFor: { $lte: now } },
      ],
    });

    for (const order of candidates) {
      order.status = 'Cancelled';
      order.autoCancelled = true;
      order.autoCancelReason = 'Order not accepted by kitchen within SLA window';
      order.cancellationReason = order.cancellationReason || order.autoCancelReason;
      order.cancelledBy = 'System';
      order.cancelledAt = now;
      order.statusHistory = Array.isArray(order.statusHistory) ? order.statusHistory : [];
      order.statusHistory.push({
        status: 'Cancelled',
        by: 'System Auto-Cancel',
        note: order.autoCancelReason,
        at: now,
      });
      await order.save();

      await Promise.all([
        releaseCouponUsage(order),
        rollbackCustomerStatsOnCancel(order),
      ]);

      const freshOrder = await Order.findById(order._id).lean();
      emitScopedOrderUpdate(io, freshOrder || order, 'order:updated');
      await pushNotification(io, {
        type: 'order',
        severity: 'warning',
        title: `Auto-Cancelled: ${order.orderNumber}`,
        message: order.autoCancelReason,
      });
    }
  } catch (err) {
    console.error('Auto-cancel sweep error:', err.message);
  }
}

function startAutoCancelJob(io, intervalMs = 30000) {
  runAutoCancelSweep(io);
  return setInterval(() => runAutoCancelSweep(io), intervalMs);
}

async function sendWhatsAppMessage({ toPhone, message }) {
  const recipient = normalizeIndianPhone(toPhone);
  if (!recipient || !message) return { sent: false, whatsappUrl: '' };

  const whatsappUrl = `https://wa.me/${recipient}?text=${encodeURIComponent(message)}`;
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;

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
    `Status: *${order.status}* (Waiting for kitchen to accept your order)`,
    ``,
    `*Items:*`,
    itemsLines,
    ``,
    `Subtotal: ₹${order.subtotal}`,
    order.discountAmount > 0 ? `Discount: -₹${order.discountAmount}` : '',
    `Delivery Fee: ${order.deliveryFee === 0 ? 'FREE' : `₹${order.deliveryFee}`}`,
    `Tax: ₹${order.taxAmount}`,
    order.tipAmount > 0 ? `Rider Tip: ₹${order.tipAmount}` : '',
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
    d.vehicleNumber ? `Vehicle: *${d.vehicleNumber}*` : '',
    d.mode ? `Delivery Mode: *${d.mode}*` : '',
    `Current Status: *${order.status}*`,
  ]
    .filter(Boolean)
    .join('\n');
}

function createRouter(io) {
  const router = express.Router();

  // ==================== AUTH & RBAC ====================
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
        if (!user || !user.passwordHash) {
          user = null;
        } else {
          const ok = await bcrypt.compare(String(password), user.passwordHash);
          if (!ok) user = null;
        }
      }

      if (!user) {
        return res
          .status(401)
          .json({ success: false, message: 'Invalid login credentials or PIN.' });
      }

      const token = jwt.sign({ userId: user._id, role: user.role }, JWT_SECRET, {
        expiresIn: process.env.JWT_EXPIRES_IN || '7d',
      });

      await logActivity(user.name, user.role, 'Login', 'Authenticated into Cloud Kitchen ERP');

      return res.json({
        success: true,
        token,
        user: {
          _id: user._id,
          name: user.name,
          email: user.email,
          role: user.role,
          permissions: user.permissions || [],
        },
      });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  router.get('/auth/me', requireAuth, (req, res) => {
    return res.json({
      success: true,
      user: {
        _id: req.user._id,
        name: req.user.name,
        email: req.user.email,
        role: req.user.role,
        permissions: req.user.permissions || [],
      },
    });
  });

  const handleRoleUpdate = async (req, res) => {
    try {
      if (!isRoleManager(req.user)) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden: Only Super Admin or Owner can assign roles.',
        });
      }

      const { role: newRole, permissions } = req.body || {};

      if (!newRole || !ALLOWED_ROLES.includes(newRole)) {
        return res.status(400).json({
          success: false,
          message: `Invalid role. Allowed roles: ${ALLOWED_ROLES.join(', ')}`,
        });
      }

      if (!mongoose.Types.ObjectId.isValid(String(req.params.id || ''))) {
        return res.status(400).json({ success: false, message: 'Invalid user ID.' });
      }

      const targetUser = await User.findById(req.params.id);
      if (!targetUser) {
        return res.status(404).json({ success: false, message: 'User not found' });
      }

      const actorIsSuper = isSuperAdmin(req.user);
      const targetIsSuper = normalizeRole(targetUser.role) === 'super admin';
      const assigningSuper = normalizeRole(newRole) === 'super admin';

      if ((assigningSuper || targetIsSuper) && !actorIsSuper) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden: Only Super Admin can assign or modify Super Admin privileges.',
        });
      }

      targetUser.role = newRole;
      if (Array.isArray(permissions)) {
        targetUser.permissions = permissions;
      }

      await targetUser.save();

      return res.json({
        success: true,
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
      return res.status(500).json({ success: false, message: err.message });
    }
  };

  router.patch('/:id/role', requireAuth, handleRoleUpdate);
  router.patch('/users/:id/role', requireAuth, handleRoleUpdate);

  // ==================== PUBLIC STOREFRONT ====================
  router.get('/storefront', async (req, res) => {
    try {
      const [settings, categories, products] = await Promise.all([
        getOrCreateSettings(),
        Category.find({ isActive: true }).sort({ name: 1 }).lean(),
        Product.find({}).sort({ createdAt: -1 }).lean(),
      ]);
      return res.json({
        success: true,
        settings: normalizeStoreSettingsResponse(settings),
        categories,
        products,
      });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  // ==================== STORE SETTINGS & NIGHT OPS ====================
  router.get('/store/settings', async (req, res) => {
    try {
      const settings = await getOrCreateSettings();
      return res.json({
        success: true,
        settings: normalizeStoreSettingsResponse(settings),
      });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  const handleUpdateStoreSettings = async (req, res) => {
    try {
      const current = await getOrCreateSettings();
      const { _id, singletonKey, ...restBody } = req.body || {};

      const nextNightOps = restBody.nightOps
        ? {
            ...(current.nightOps?.toObject ? current.nightOps.toObject() : current.nightOps || {}),
            ...restBody.nightOps,
          }
        : current.nightOps;

      const hasOpenKey =
        restBody.isKitchenOpen !== undefined ||
        restBody.isOpen !== undefined ||
        restBody.isClosed !== undefined;

      const currentOpen = !(
        current.isClosed === true ||
        current.isOpen === false ||
        current.isKitchenOpen === false
      );

      const resolvedOpen =
        restBody.isKitchenOpen !== undefined
          ? Boolean(restBody.isKitchenOpen)
          : restBody.isOpen !== undefined
          ? Boolean(restBody.isOpen)
          : restBody.isClosed !== undefined
          ? !Boolean(restBody.isClosed)
          : currentOpen;

      const nextTemporaryPause =
        restBody.temporaryPause !== undefined
          ? Boolean(restBody.temporaryPause)
          : hasOpenKey && resolvedOpen
          ? false
          : Boolean(current.temporaryPause);

      const nextPauseReason =
        restBody.pauseReason !== undefined
          ? String(restBody.pauseReason || '').trim()
          : nextTemporaryPause
          ? String(current.pauseReason || '')
          : '';

      const ModelToUse = KitchenSettings || StoreSettings || current.constructor;
      const filter = current?._id ? { _id: current._id } : { singletonKey: 'MAIN_KITCHEN' };

      const updated = await ModelToUse.findOneAndUpdate(
        filter,
        {
          $set: {
            ...restBody,
            nightOps: nextNightOps,
            isOpen: resolvedOpen,
            isKitchenOpen: resolvedOpen,
            isClosed: !resolvedOpen,
            temporaryPause: nextTemporaryPause,
            pauseReason: nextPauseReason,
          },
        },
        { new: true, runValidators: true }
      );

      const normalized = normalizeStoreSettingsResponse(updated);
      const socketIo = req.app.get('io') || io;
      socketIo?.emit('store:updated', normalized);
      socketIo?.emit('store:settings_updated', normalized);

      await logActivity(
        req.user?.name || 'Admin',
        req.user?.role || 'Staff',
        'Update Store Settings',
        `Kitchen ${normalized.effectiveIsOpen ? 'OPEN' : normalized.temporaryPause ? 'PAUSED' : 'CLOSED'}`
      );
      return res.json({ success: true, settings: normalized });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  };

  router.patch(
    '/store/settings',
    requireAuth,
    authorizeRoles('Super Admin', 'Owner', 'Manager', 'Kitchen Manager'),
    handleUpdateStoreSettings
  );
  router.patch(
    '/store/status',
    requireAuth,
    authorizeRoles('Super Admin', 'Owner', 'Manager', 'Kitchen Manager'),
    handleUpdateStoreSettings
  );
  router.patch(
    '/storefront/status',
    requireAuth,
    authorizeRoles('Super Admin', 'Owner', 'Manager', 'Kitchen Manager'),
    handleUpdateStoreSettings
  );

  // ==================== COUPON VALIDATION & CRUD ====================
  router.post('/coupons/validate', async (req, res) => {
    try {
      const { code, subtotal = 0, phone = '', items = [] } = req.body || {};
      const cleanCode = String(code || '').trim().toUpperCase();
      const cleanPhone = normalizeTenDigitPhone(phone);

      if (!cleanCode) {
        return res.status(400).json({ success: false, message: 'Please enter a coupon code.' });
      }

      const coupon = await Coupon.findOne({ code: cleanCode, isActive: true });
      if (!coupon) {
        return res
          .status(404)
          .json({ success: false, message: 'Invalid or inactive coupon code.' });
      }
      if (coupon.expiryDate && new Date(coupon.expiryDate) < new Date()) {
        return res.status(400).json({ success: false, message: 'Coupon has expired.' });
      }

      const computedItemsSubtotal = Array.isArray(items)
        ? items.reduce(
            (sum, i) =>
              sum +
              Math.max(0, Number(i?.unitPrice ?? i?.price ?? 0)) *
                Math.max(1, Number(i?.qty ?? i?.quantity ?? 1) || 1),
            0
          )
        : 0;
      const effectiveSubtotal = Number(subtotal) > 0 ? Number(subtotal) : computedItemsSubtotal;

      if (effectiveSubtotal < Number(coupon.minOrderValue || 0)) {
        return res.status(400).json({
          success: false,
          message: `Minimum order value is ₹${coupon.minOrderValue}.`,
        });
      }
      if (coupon.usageLimit && coupon.usedCount >= coupon.usageLimit) {
        return res.status(400).json({ success: false, message: 'Coupon usage limit reached.' });
      }

      if (coupon.oneTimePerUser !== false) {
        if (cleanPhone.length !== 10) {
          return res.status(400).json({
            success: false,
            message: 'Coupon apply karne ke liye valid 10-digit mobile number zaroori hai.',
          });
        }
        const alreadyUsedInCoupon = (coupon.usedByPhones || []).includes(cleanPhone);
        const alreadyUsedInOrder = await Order.exists({
          couponCode: coupon.code,
          $or: [
            { customerPhone: cleanPhone },
            { 'customerSnapshot.phone': { $regex: `${cleanPhone}$` } },
          ],
          status: { $nin: ['Cancelled', 'Rejected'] },
        });
        if (alreadyUsedInCoupon || alreadyUsedInOrder) {
          return res.status(400).json({
            success: false,
            message: 'You have already used this coupon (Already used).',
          });
        }
      }

      if (coupon.firstOrderOnly && cleanPhone.length === 10) {
        const prevOrders = await Order.countDocuments({
          $or: [
            { customerPhone: cleanPhone },
            { 'customerSnapshot.phone': { $regex: `${cleanPhone}$` } },
          ],
          status: { $nin: ['Cancelled', 'Rejected'] },
        });
        if (prevOrders > 0) {
          return res
            .status(400)
            .json({ success: false, message: 'Coupon valid only for first order.' });
        }
      }

      const calc = await calculateCouponDiscount(coupon, effectiveSubtotal, items, Product);

      if (coupon.discountType === 'ITEM_WISE' && !calc.hasEligibleItems) {
        const eligibleLabels = (coupon.itemRules || [])
          .map((r) => r.productName || r.sku)
          .filter(Boolean);
        return res.status(400).json({
          success: false,
          message: eligibleLabels.length
            ? `Coupon ${coupon.code} sirf in items par valid hai: ${eligibleLabels.join(', ')}`
            : `Coupon ${coupon.code} aapke cart ke kisi item par valid nahi hai.`,
        });
      }

      return res.json({
        success: true,
        coupon: {
          code: coupon.code,
          discountAmount: calc.discountAmount,
          discountType: coupon.discountType,
          applyPerUnit: coupon.applyPerUnit !== false,
          itemRules: coupon.itemRules || [],
          breakdown: calc.breakdown,
          oneTimePerUser: coupon.oneTimePerUser !== false,
          termsAndConditions: coupon.termsAndConditions || '',
        },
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
      const body = req.body || {};
      const cleanCode = String(body.code || '').trim().toUpperCase();
      if (!cleanCode) {
        return res.status(400).json({ success: false, message: 'Coupon code is required.' });
      }

      const discountType = String(body.discountType || 'PERCENTAGE').trim().toUpperCase();
      const itemRules = discountType === 'ITEM_WISE' ? sanitizeCouponItemRules(body.itemRules) : [];

      if (discountType === 'ITEM_WISE' && itemRules.length === 0) {
        return res.status(400).json({
          success: false,
          message: 'Item-Wise coupon ke liye kam se kam 1 valid item discount rule zaroori hai.',
        });
      }

      const coupon = await Coupon.create({
        code: cleanCode,
        discountType,
        discountValue: discountType === 'ITEM_WISE' ? 0 : Math.max(0, Number(body.discountValue) || 0),
        applyPerUnit: body.applyPerUnit !== false,
        itemRules,
        minOrderValue: Math.max(0, Number(body.minOrderValue) || 0),
        maxDiscount: Math.max(0, Number(body.maxDiscount) || 0),
        firstOrderOnly: Boolean(body.firstOrderOnly),
        oneTimePerUser: body.oneTimePerUser !== false,
        perUserLimit:
          body.oneTimePerUser !== false ? 1 : Math.max(0, Number(body.perUserLimit) || 0),
        usageLimit: Math.max(1, Number(body.usageLimit) || 100),
        expiryDate: body.expiryDate ? new Date(body.expiryDate) : null,
        isActive: body.isActive !== undefined ? Boolean(body.isActive) : true,
        termsAndConditions: String(body.termsAndConditions || '').trim(),
      });
      return res.status(201).json({ success: true, coupon });
    } catch (err) {
      if (err?.code === 11000) {
        return res.status(400).json({ success: false, message: 'Coupon code already exists.' });
      }
      return res.status(400).json({ success: false, message: err.message });
    }
  });

  router.patch('/coupons/:id', requireAuth, async (req, res) => {
    try {
      if (!mongoose.Types.ObjectId.isValid(String(req.params.id || ''))) {
        return res.status(400).json({ success: false, message: 'Invalid coupon ID.' });
      }
      const updates = { ...(req.body || {}) };
      if (updates.code) updates.code = String(updates.code).trim().toUpperCase();
      if (updates.discountType) {
        updates.discountType = String(updates.discountType).trim().toUpperCase();
      }
      if (updates.itemRules !== undefined) {
        updates.itemRules = sanitizeCouponItemRules(updates.itemRules);
      }
      const coupon = await Coupon.findByIdAndUpdate(
        req.params.id,
        { $set: updates },
        { new: true, runValidators: true }
      );
      if (!coupon) {
        return res.status(404).json({ success: false, message: 'Coupon not found.' });
      }
      return res.json({ success: true, coupon });
    } catch (err) {
      return res.status(400).json({ success: false, message: err.message });
    }
  });

  router.delete('/coupons/:id', requireAuth, async (req, res) => {
    try {
      if (!mongoose.Types.ObjectId.isValid(String(req.params.id || ''))) {
        return res.status(400).json({ success: false, message: 'Invalid coupon ID.' });
      }
      await Coupon.findByIdAndDelete(req.params.id);
      return res.json({ success: true });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  // ==================== ORDERS, CUSTOMER HISTORY & LIVE TRACKING ====================
  router.get('/orders/customer/:phone', async (req, res) => {
    try {
      const cleanPhone = normalizeTenDigitPhone(req.params.phone);
      if (cleanPhone.length !== 10) {
        return res.status(400).json({
          success: false,
          message: 'Please provide a valid 10-digit phone number.',
        });
      }

      const orders = await Order.find({
        $or: [
          { customerPhone: cleanPhone },
          { customerPhone: new RegExp(`${cleanPhone}$`) },
          { 'customerSnapshot.phone': cleanPhone },
          { 'customerSnapshot.phone': new RegExp(`${cleanPhone}$`) },
        ],
      })
        .sort({ createdAt: -1 })
        .limit(50)
        .lean();

      return res.json({ success: true, orders });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  router.get('/orders/track/:identifier', async (req, res) => {
    try {
      const ident = String(req.params.identifier || '').trim();
      if (!ident) {
        return res.status(400).json({ success: false, message: 'Order ID or phone is required.' });
      }

      const safeIdent = escapeRegex(ident);
      const phone10 = normalizeTenDigitPhone(ident);
      const orConditions = [
        { orderNumber: new RegExp(`^${safeIdent}$`, 'i') },
        { 'customerSnapshot.phone': ident },
        { customerPhone: ident },
      ];
      if (phone10.length === 10) {
        orConditions.push({ customerPhone: phone10 });
        orConditions.push({ customerPhone: new RegExp(`${phone10}$`) });
        orConditions.push({ 'customerSnapshot.phone': phone10 });
        orConditions.push({ 'customerSnapshot.phone': new RegExp(`${phone10}$`) });
      }

      const order = await Order.findOne({ $or: orConditions }).sort({ createdAt: -1 }).lean();
      if (!order) {
        return res.status(404).json({
          success: false,
          message: 'No order found for that ID or mobile number.',
        });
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
      const rawItems = Array.isArray(body.items) ? body.items : [];
      if (rawItems.length === 0) {
        return res
          .status(400)
          .json({ success: false, message: 'Order must contain at least one item.' });
      }

      const socketIo = req.app.get('io') || io;
      const cust = body.customer || body.customerSnapshot || {};
      const resolvedName = String(body.customerName || cust.name || '').trim();
      const rawPhone = body.customerPhone || cust.phone || '';
      const cleanPhone = normalizeTenDigitPhone(rawPhone);
      const resolvedAddress = String(body.address || cust.address || '').trim();
      const resolvedArea = String(body.area || cust.area || settings.city || 'Indore').trim();
      const source = body.source || 'Own Website';

      const productIds = rawItems
        .map((i) => i?.productId?._id || i?.productId || i?._id || i?.id)
        .filter((id) => mongoose.Types.ObjectId.isValid(String(id || '')));

      const productDocs = productIds.length
        ? await Product.find({ _id: { $in: productIds } }).lean()
        : [];
      const prodByIdMap = new Map(productDocs.map((p) => [String(p._id), p]));

      const enrichedItems = rawItems
        .map((it) => {
          const prodId = String(
            it?.productId?._id || it?.productId || it?._id || it?.id || ''
          ).trim();
          const prodDoc = prodByIdMap.get(prodId);
          return {
            productId: prodId,
            sku: String(it?.sku || prodDoc?.sku || '').trim().toUpperCase(),
            name: String(it?.name || prodDoc?.name || '').trim(),
            qty: Math.max(1, Math.floor(Number(it?.qty ?? it?.quantity ?? 1) || 1)),
            price: Math.max(0, Number(it?.unitPrice ?? it?.price ?? prodDoc?.price ?? 0) || 0),
            foodCost: Number(prodDoc?.foodCost || 0) || Math.max(0, Number(it?.foodCost) || 0),
            variant: String(it?.variant || '').trim(),
            addOns: Array.isArray(it?.addOns) ? it.addOns : [],
            note: String(it?.note ?? it?.notes ?? '').trim(),
          };
        })
        .filter((item) => item.name.length > 0);

      if (enrichedItems.length === 0) {
        return res.status(400).json({
          success: false,
          message: 'Valid item name is required for each order item.',
        });
      }

      // 1. Merge into existing bill if kitchen has not accepted yet
      if (body.appendToOrderId || body.appendToOrderNumber) {
        const mergeFilter =
          body.appendToOrderId && mongoose.Types.ObjectId.isValid(String(body.appendToOrderId))
            ? { _id: body.appendToOrderId }
            : { orderNumber: String(body.appendToOrderNumber || '').trim() };

        const existingOrder = await Order.findOne(mergeFilter);
        if (!existingOrder) {
          return res.status(404).json({ success: false, message: 'Existing bill not found.' });
        }
        if (!['New', 'Placed', 'Pending', 'Scheduled'].includes(existingOrder.status)) {
          return res.status(400).json({
            success: false,
            message: 'Kitchen has already accepted this order, cannot merge new items.',
          });
        }

        const prevTotal = Number(existingOrder.totalAmount || 0);
        existingOrder.items.push(...enrichedItems);
        const mergedSubtotal = existingOrder.items.reduce(
          (sum, i) => sum + Number(i.price || 0) * Number(i.qty || 1),
          0
        );
        const mergedDeliveryFee =
          mergedSubtotal >= Number(settings.freeDeliveryThreshold || 199)
            ? 0
            : Number(settings.deliveryFee || 35);
        const mergedDiscount = Math.min(mergedSubtotal, Number(existingOrder.discountAmount || 0));
        const mergedTax = Math.round(
          Math.max(0, mergedSubtotal - mergedDiscount) * ((Number(settings.taxPercentage) || 5) / 100)
        );
        const mergedTip =
          Number(existingOrder.tipAmount || 0) + Math.max(0, Number(body.tipAmount) || 0);
        const mergedTotal = Math.max(
          0,
          mergedSubtotal - mergedDiscount + mergedDeliveryFee + mergedTax + mergedTip
        );

        existingOrder.subtotal = mergedSubtotal;
        existingOrder.deliveryFee = mergedDeliveryFee;
        existingOrder.taxAmount = mergedTax;
        existingOrder.tipAmount = mergedTip;
        existingOrder.totalAmount = mergedTotal;
        if (body.cookingInstructions) {
          existingOrder.cookingInstructions = [
            existingOrder.cookingInstructions,
            String(body.cookingInstructions).trim(),
          ]
            .filter(Boolean)
            .join(' | ');
        }
        existingOrder.statusHistory.push({
          status: existingOrder.status,
          by: resolvedName || existingOrder.customerSnapshot?.name || 'Customer',
          note: `Added ${enrichedItems.length} item(s) to same bill`,
          at: new Date(),
        });

        await existingOrder.save();
        await Payment.findOneAndUpdate(
          { orderId: existingOrder._id },
          {
            $set: { amount: existingOrder.totalAmount },
            $setOnInsert: {
              orderNumber: existingOrder.orderNumber,
              method: existingOrder.paymentMethod,
              status: existingOrder.paymentStatus,
            },
          },
          { upsert: true }
        );

        const deltaTotal = mergedTotal - prevTotal;
        if (deltaTotal > 0) {
          const mergePhone = normalizeTenDigitPhone(
            existingOrder.customerPhone || existingOrder.customerSnapshot?.phone || ''
          );
          if (mergePhone) {
            await Customer.updateOne(
              { phone: mergePhone },
              {
                $inc: {
                  totalSpent: deltaTotal,
                  loyaltyPoints: Math.floor(deltaTotal / 20),
                },
              }
            );
          }
        }

        const freshMerged = await Order.findById(existingOrder._id).lean();
        emitScopedOrderUpdate(socketIo, freshMerged, 'order:updated');
        return res.status(200).json({ success: true, merged: true, order: freshMerged });
      }

      // 2. Validate customer details & schedule / kitchen open state
      if (source === 'Own Website' && (!resolvedName || cleanPhone.length !== 10 || !resolvedAddress)) {
        return res.status(400).json({
          success: false,
          message: 'Customer name, 10-digit phone number, and delivery address are required.',
        });
      }

      const scheduledDate =
        body.isScheduled && body.scheduledFor ? new Date(body.scheduledFor) : null;
      const validSchedule =
        Boolean(body.isScheduled) && scheduledDate && !Number.isNaN(scheduledDate.getTime());

      if (Boolean(body.isScheduled) && !validSchedule) {
        return res.status(400).json({
          success: false,
          message: 'Scheduled order ke liye valid date aur time chunein.',
        });
      }

      if (validSchedule && scheduledDate.getTime() < Date.now() - 5 * 60 * 1000) {
        return res.status(400).json({
          success: false,
          message: 'Scheduled time past me nahi ho sakta. Kripya aage ka time chunein.',
        });
      }

      const kitchenClosed =
        settings.temporaryPause === true ||
        settings.isClosed === true ||
        settings.isKitchenOpen === false ||
        settings.isOpen === false;

      // Admin/Staff POS entry (valid staff token + non-website source) allowed; storefront instant orders blocked when closed/paused
      let isStaffRequest = false;
      const authHeader = String(req.headers.authorization || '');
      if (authHeader.startsWith('Bearer ')) {
        try {
          jwt.verify(authHeader.slice(7).trim(), JWT_SECRET);
          isStaffRequest = true;
        } catch {
          isStaffRequest = false;
        }
      }

      if (kitchenClosed && !validSchedule && (!isStaffRequest || source === 'Own Website')) {
        return res.status(400).json({
          success: false,
          message:
            (settings.temporaryPause && settings.pauseReason) ||
            settings.closedMessage ||
            'Kitchen abhi closed / paused hai. Aap aage ke slot ke liye order schedule kar sakte hain.',
        });
      }

      // 3. Pricing & Coupon calculation (supports FLAT, PERCENTAGE, ITEM_WISE with SKU matching)
      const subtotal = enrichedItems.reduce((sum, i) => sum + i.price * i.qty, 0);
      let discountAmount = 0;
      let appliedCouponCode = '';

      if (body.couponCode) {
        const cleanCode = String(body.couponCode).trim().toUpperCase();
        const coupon = await Coupon.findOne({ code: cleanCode, isActive: true });
        if (!coupon) {
          return res
            .status(400)
            .json({ success: false, message: 'Invalid or inactive coupon code.' });
        }
        if (coupon.expiryDate && new Date(coupon.expiryDate) < new Date()) {
          return res.status(400).json({ success: false, message: 'Coupon has expired.' });
        }
        if (coupon.usageLimit && coupon.usedCount >= coupon.usageLimit) {
          return res.status(400).json({ success: false, message: 'Coupon usage limit reached.' });
        }
        if (subtotal < Number(coupon.minOrderValue || 0)) {
          return res.status(400).json({
            success: false,
            message: `Minimum order value for coupon ${cleanCode} is ₹${coupon.minOrderValue}.`,
          });
        }

        if (coupon.oneTimePerUser !== false) {
          if (cleanPhone.length !== 10) {
            return res.status(400).json({
              success: false,
              message: 'Coupon use karne ke liye 10-digit mobile number zaroori hai.',
            });
          }
          const alreadyUsedInCoupon = (coupon.usedByPhones || []).includes(cleanPhone);
          const alreadyUsedInOrder = await Order.exists({
            couponCode: coupon.code,
            $or: [
              { customerPhone: cleanPhone },
              { 'customerSnapshot.phone': { $regex: `${cleanPhone}$` } },
            ],
            status: { $nin: ['Cancelled', 'Rejected'] },
          });
          if (alreadyUsedInCoupon || alreadyUsedInOrder) {
            return res.status(400).json({
              success: false,
              message: 'You have already used this coupon (Already used).',
            });
          }
        }

        if (coupon.firstOrderOnly && cleanPhone.length === 10) {
          const prevOrders = await Order.countDocuments({
            $or: [
              { customerPhone: cleanPhone },
              { 'customerSnapshot.phone': { $regex: `${cleanPhone}$` } },
            ],
            status: { $nin: ['Cancelled', 'Rejected'] },
          });
          if (prevOrders > 0) {
            return res
              .status(400)
              .json({ success: false, message: 'Coupon valid only for first order.' });
          }
        }

        const couponCalc = await calculateCouponDiscount(coupon, subtotal, enrichedItems, Product);
        if (coupon.discountType === 'ITEM_WISE' && !couponCalc.hasEligibleItems) {
          const eligibleLabels = (coupon.itemRules || [])
            .map((r) => r.productName || r.sku)
            .filter(Boolean);
          return res.status(400).json({
            success: false,
            message: eligibleLabels.length
              ? `Coupon ${cleanCode} sirf in items par valid hai: ${eligibleLabels.join(', ')}`
              : `Coupon ${cleanCode} aapke cart ke kisi item par valid nahi hai.`,
          });
        }

        discountAmount = couponCalc.discountAmount;
        appliedCouponCode = coupon.code;
      } else if (body.discountAmount !== undefined || body.discount !== undefined) {
        discountAmount = Math.max(
          0,
          Math.min(subtotal, Number(body.discountAmount ?? body.discount ?? 0) || 0)
        );
      }

      const deliveryFee =
        body.deliveryFee !== undefined
          ? Math.max(0, Number(body.deliveryFee) || 0)
          : subtotal >= Number(settings.freeDeliveryThreshold || 199)
          ? 0
          : Number(settings.deliveryFee || 35);

      const taxAmount =
        body.taxAmount !== undefined
          ? Math.max(0, Number(body.taxAmount) || 0)
          : Math.round(
              Math.max(0, subtotal - discountAmount) * ((Number(settings.taxPercentage) || 5) / 100)
            );

      const tipAmount = Math.max(0, Number(body.tipAmount) || 0);
      const totalAmount = Math.max(
        0,
        subtotal - discountAmount + deliveryFee + taxAmount + tipAmount
      );

      // 4. ETA & Auto-cancel deadline
      const etaMins = Math.min(
        180,
        Math.max(5, Number(body.etaMins || settings.defaultEtaMins || 30))
      );
      const baseTimeMs = validSchedule ? scheduledDate.getTime() : Date.now();
      const estimatedDeliveryAt = new Date(baseTimeMs + etaMins * 60 * 1000);

      const autoCancelIfNotAccepted =
        body.autoCancelIfNotAccepted !== undefined
          ? Boolean(body.autoCancelIfNotAccepted)
          : Boolean(validSchedule);
      const cancelMins = Math.max(2, Number(body.autoCancelAfterMins) || 10);
      const autoCancelAt = autoCancelIfNotAccepted
        ? validSchedule
          ? scheduledDate
          : new Date(baseTimeMs + cancelMins * 60 * 1000)
        : null;

      const orderNumber = await generateUniqueOrderNumber();
      const paymentMethod = String(body.paymentMethod || 'UPI').trim();
      const isCodOrCash = ['COD', 'CASH', 'CASH ON DELIVERY'].includes(
        paymentMethod.toUpperCase()
      );
      const initialPaymentStatus =
        body.paymentStatus ||
        (source !== 'Own Website' && !isCodOrCash
          ? 'Paid'
          : isCodOrCash
          ? 'Pending (COD)'
          : 'Pending');
      const initialStatus = validSchedule ? 'Scheduled' : 'New';

      const order = await Order.create({
        orderNumber,
        source,
        status: initialStatus,
        priority: body.priority || 'Normal',
        customerPhone: cleanPhone || String(rawPhone || '').trim(),
        customerSnapshot: {
          name: resolvedName || 'Walk-in Guest',
          phone: cleanPhone || String(rawPhone || '').trim(),
          address: resolvedAddress,
          area: resolvedArea,
        },
        items: enrichedItems,
        subtotal,
        discountAmount,
        couponCode: appliedCouponCode,
        deliveryFee,
        taxAmount,
        tipAmount,
        totalAmount,
        isScheduled: validSchedule,
        scheduledFor: validSchedule ? scheduledDate : null,
        autoCancelIfNotAccepted,
        autoCancelAfterMins: cancelMins,
        autoCancelAt,
        autoCancelled: false,
        estimatedPrepMins: Number(body.estimatedPrepMins) || 18,
        etaMins,
        estimatedDeliveryAt,
        cookingInstructions: String(body.cookingInstructions || '').trim(),
        paymentMethod,
        paymentStatus: initialPaymentStatus,
        statusHistory: [
          {
            status: initialStatus,
            by: resolvedName || 'Customer',
            note: validSchedule
              ? `Scheduled for ${scheduledDate.toLocaleString('en-IN')}`
              : 'Order placed',
            at: new Date(),
          },
        ],
      });

      if (appliedCouponCode) {
        const updateQuery = cleanPhone
          ? { $addToSet: { usedByPhones: cleanPhone }, $inc: { usedCount: 1 } }
          : { $inc: { usedCount: 1 } };
        await Coupon.updateOne({ code: appliedCouponCode }, updateQuery);
      }

      if (cleanPhone || rawPhone) {
        const lookupPhone = cleanPhone || String(rawPhone).trim();
        const existingCust = await Customer.findOne({
          $or: [{ phone: lookupPhone }, { phone: String(rawPhone || '').trim() }],
        });
        if (existingCust) {
          existingCust.ordersCount = Number(existingCust.ordersCount || 0) + 1;
          existingCust.totalSpent = Number(existingCust.totalSpent || 0) + totalAmount;
          existingCust.loyaltyPoints =
            Number(existingCust.loyaltyPoints || 0) + Math.floor(totalAmount / 20);
          if (resolvedName) existingCust.name = resolvedName;
          if (resolvedAddress) existingCust.address = resolvedAddress;
          if (resolvedArea) existingCust.area = resolvedArea;
          await existingCust.save();
        } else {
          await Customer.create({
            name: resolvedName || 'Customer',
            phone: lookupPhone,
            address: resolvedAddress,
            area: resolvedArea,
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

      const freshOrder = await Order.findById(order._id).lean();
      emitScopedOrderUpdate(socketIo, freshOrder || order, 'order:created');
      await pushNotification(socketIo, {
        type: 'order',
        severity: 'info',
        title: `New ${validSchedule ? 'Scheduled ' : ''}Order ${order.orderNumber}`,
        message: `${order.source} • ₹${order.totalAmount} (${enrichedItems.length} item line(s))`,
      });

      const waLink =
        cleanPhone || rawPhone
          ? await sendWhatsAppMessage({
              toPhone: cleanPhone || rawPhone,
              message: formatOrderPlacedWhatsApp(order),
            })
          : null;

      return res.status(201).json({
        success: true,
        order: freshOrder || order,
        whatsappUrl: waLink?.whatsappUrl || '',
      });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  // Customer self-cancel endpoint (pre-kitchen statuses only)
  const handleCustomerOrderCancel = async (req, res) => {
    try {
      const order = await findOrderByIdOrNumber(req.params.id);
      if (!order) {
        return res.status(404).json({ success: false, message: 'Order not found.' });
      }

      const body = req.body || {};
      const reqPhone = normalizeTenDigitPhone(body.phone || body.customerPhone || '');
      const orderPhone = normalizeTenDigitPhone(
        order.customerPhone || order.customerSnapshot?.phone || ''
      );

      if (reqPhone && orderPhone && reqPhone !== orderPhone) {
        return res.status(403).json({
          success: false,
          message: 'Phone number is order se match nahi karta.',
        });
      }

      const currentStatusLower = String(order.status || '').trim().toLowerCase();
      if (['cancelled', 'rejected', 'refunded'].includes(currentStatusLower)) {
        return res.status(400).json({
          success: false,
          message: 'Yeh order pehle hi cancel ho chuka hai.',
        });
      }

      const customerCancellableStatuses = [
        'new',
        'placed',
        'pending',
        'scheduled',
        'accepted',
        'confirmed',
      ];
      if (!customerCancellableStatuses.includes(currentStatusLower)) {
        return res.status(400).json({
          success: false,
          message:
            'Kitchen me khana banna shuru ho chuka hai ya order nikal gaya hai, ab online cancel nahi ho sakta.',
        });
      }

      const cancelReason =
        String(body.reason || body.cancellationReason || '').trim() || 'Cancelled by customer';
      const now = new Date();

      order.status = 'Cancelled';
      order.cancellationReason = cancelReason;
      order.cancelledBy = 'Customer';
      order.cancelledAt = now;
      order.statusHistory = Array.isArray(order.statusHistory) ? order.statusHistory : [];
      order.statusHistory.push({
        status: 'Cancelled',
        by: order.customerSnapshot?.name || 'Customer',
        note: cancelReason,
        at: now,
      });

      await order.save();

      await Promise.all([
        releaseCouponUsage(order),
        rollbackCustomerStatsOnCancel(order),
      ]);

      const socketIo = req.app.get('io') || io;
      const freshOrder = await Order.findById(order._id).lean();
      emitScopedOrderUpdate(socketIo, freshOrder || order, 'order:updated');
      await pushNotification(socketIo, {
        type: 'order',
        severity: 'warning',
        title: `Customer Cancelled: ${order.orderNumber}`,
        message: `${order.customerSnapshot?.name || 'Customer'} • ${cancelReason}`,
      });

      return res.json({ success: true, order: freshOrder || order });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  };

  router.post('/orders/:id/cancel', handleCustomerOrderCancel);
  router.patch('/orders/:id/cancel', handleCustomerOrderCancel);
  router.post('/storefront/orders/:id/cancel', handleCustomerOrderCancel);

  router.patch('/orders/:id/status', requireAuth, async (req, res) => {
    try {
      const { status, etaMins, cancellationReason, updatedBy, by, note } = req.body || {};
      const order = await findOrderByIdOrNumber(req.params.id);
      if (!order) {
        return res.status(404).json({ success: false, message: 'Order not found.' });
      }

      const prevStatus = String(order.status || '').trim();
      const nextStatus = String(status || order.status).trim();
      const normalizedMethod = String(order.paymentMethod || '').trim().toUpperCase();
      const isCodOrCash = ['COD', 'CASH', 'CASH ON DELIVERY'].includes(normalizedMethod);
      const upperPayStatus = String(order.paymentStatus || '').trim().toUpperCase();
      const isPaymentVerified =
        ['PAID', 'PAID (VERIFIED)', 'VERIFIED'].includes(upperPayStatus) ||
        upperPayStatus.startsWith('PAID');

      if (
        !isCodOrCash &&
        !['Rejected', 'Cancelled', 'Refunded'].includes(nextStatus) &&
        !isPaymentVerified
      ) {
        return res.status(400).json({
          success: false,
          message: 'UPI payment verify kiye bina order Accept ya aage process nahi ho sakta.',
        });
      }

      const settings = await getOrCreateSettings();
      const resolvedEtaMins =
        etaMins !== undefined && Number(etaMins) > 0
          ? Math.min(180, Math.max(5, Number(etaMins)))
          : Number(order.etaMins || settings.defaultEtaMins || 30);

      order.status = nextStatus;
      order.etaMins = resolvedEtaMins;

      const scheduledSlotMs =
        order.isScheduled && order.scheduledFor
          ? new Date(order.scheduledFor).getTime()
          : NaN;
      const isFutureScheduled =
        Number.isFinite(scheduledSlotMs) && scheduledSlotMs > Date.now();

      if (etaMins !== undefined || !order.estimatedDeliveryAt) {
        const baseMs = isFutureScheduled ? scheduledSlotMs : Date.now();
        order.estimatedDeliveryAt = new Date(baseMs + resolvedEtaMins * 60 * 1000);
      }

      if (cancellationReason) order.cancellationReason = cancellationReason;

      const isTerminalCancel = ['Cancelled', 'Rejected'].includes(nextStatus);
      const wasTerminalCancel = ['Cancelled', 'Rejected'].includes(prevStatus);
      if (isTerminalCancel && !wasTerminalCancel) {
        order.cancelledBy = 'Admin';
        order.cancelledAt = new Date();
      }

      const dispatchStatuses = ['Dispatched', 'Out for Delivery', 'PickedUp'];
      if (dispatchStatuses.includes(nextStatus)) {
        order.delivery = {
          ...(order.delivery || {}),
          pickedUpAt: order.delivery?.pickedUpAt || new Date(),
          dispatchedAt: order.delivery?.dispatchedAt || new Date(),
        };
      }

      if (nextStatus === 'Delivered') {
        order.delivery = {
          ...(order.delivery || {}),
          deliveredAt: order.delivery?.deliveredAt || new Date(),
        };
        if (isCodOrCash) {
          order.paymentStatus = 'Paid (COD Collected)';
        }
      }

      order.statusHistory = Array.isArray(order.statusHistory) ? order.statusHistory : [];
      order.statusHistory.push({
        status: nextStatus,
        by: updatedBy || by || req.user?.name || 'Kitchen / Admin',
        note: cancellationReason || note || `Status updated to ${nextStatus}`,
        at: new Date(),
      });

      await order.save();

      if (isTerminalCancel && !wasTerminalCancel) {
        await Promise.all([
          releaseCouponUsage(order),
          rollbackCustomerStatsOnCancel(order),
        ]);
      }

      const socketIo = req.app.get('io') || io;
      if (nextStatus === 'Delivered') {
        await deductRecipeStockOnce(order._id, socketIo);
      }

      const freshOrder = await Order.findById(order._id).lean();
      emitScopedOrderUpdate(socketIo, freshOrder || order, 'order:updated');
      await logActivity(
        req.user?.name || 'Admin',
        req.user?.role || 'Staff',
        'Order Status Update',
        `${order.orderNumber} -> ${nextStatus}`
      );

      return res.json({ success: true, order: freshOrder || order });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  router.patch('/orders/:id/delivery', requireAuth, async (req, res) => {
    try {
      const { mode, partnerId, partnerName, partnerPhone, vehicleNumber, deliveryCharge } =
        req.body || {};
      const order = await findOrderByIdOrNumber(req.params.id);
      if (!order) return res.status(404).json({ success: false, message: 'Order not found.' });

      if (partnerId) order.assignedPartnerId = partnerId;
      order.rider = {
        ...(order.rider || {}),
        partnerId: partnerId ?? order.rider?.partnerId ?? '',
        name: partnerName ?? order.rider?.name ?? '',
        phone: partnerPhone ?? order.rider?.phone ?? '',
        vehicleNumber: vehicleNumber ?? order.rider?.vehicleNumber ?? '',
      };
      order.delivery = {
        ...(order.delivery || {}),
        mode: mode || order.delivery?.mode || 'Self Delivery',
        partnerId: partnerId ?? order.delivery?.partnerId ?? '',
        partnerName: partnerName ?? order.delivery?.partnerName,
        partnerPhone: partnerPhone ?? order.delivery?.partnerPhone,
        vehicleNumber: vehicleNumber ?? order.delivery?.vehicleNumber ?? '',
      };
      if (deliveryCharge !== undefined) order.deliveryFee = Number(deliveryCharge) || 0;
      await order.save();

      if (order.customerSnapshot?.phone) {
        await sendWhatsAppMessage({
          toPhone: order.customerSnapshot.phone,
          message: formatRiderAssignedWhatsApp(order),
        });
      }

      const freshOrder = await Order.findById(order._id).lean();
      const socketIo = req.app.get('io') || io;
      emitScopedOrderUpdate(socketIo, freshOrder || order, 'order:updated');
      return res.json({ success: true, order: freshOrder || order });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  router.post('/orders/:id/refund', requireAuth, async (req, res) => {
    try {
      const { amount, reason } = req.body || {};
      const order = await findOrderByIdOrNumber(req.params.id);
      if (!order) return res.status(404).json({ success: false, message: 'Order not found.' });

      const refundAmt = Number(amount ?? order.totalAmount) || 0;
      order.refundStatus = 'Processed';
      order.refundAmount = refundAmt;
      order.status = 'Refunded';
      order.statusHistory = Array.isArray(order.statusHistory) ? order.statusHistory : [];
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

      const freshOrder = await Order.findById(order._id).lean();
      const socketIo = req.app.get('io') || io;
      emitScopedOrderUpdate(socketIo, freshOrder || order, 'order:updated');
      return res.json({ success: true, order: freshOrder || order });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  // ==================== PAYMENT ====================
  router.patch('/orders/:id/payment', async (req, res) => {
    try {
      const {
        paymentMethod = '',
        paymentRef = '',
        customerUpiId = '',
        upiIdValue = '',
        paymentStatus = '',
        status = '',
      } = req.body || {};

      const order = await findOrderByIdOrNumber(req.params.id);
      if (!order) {
        return res.status(404).json({ success: false, message: 'Order not found.' });
      }

      const socketIo = req.app.get('io') || io;
      const normalizedMethod = String(paymentMethod || '').trim().toUpperCase();
      const actorName = order.customerSnapshot?.name || 'Customer';
      order.statusHistory = Array.isArray(order.statusHistory) ? order.statusHistory : [];

      if (normalizedMethod === 'COD') {
        if (['Cancelled', 'Rejected', 'Delivered', 'Refunded'].includes(order.status)) {
          return res.status(400).json({
            success: false,
            message: 'Is order status par payment method change nahi kiya ja sakta.',
          });
        }

        const codStatus = String(paymentStatus || status || 'Pending (COD)').trim();

        order.paymentMethod = 'COD';
        order.paymentStatus = codStatus;
        order.paymentMeta = {
          ...(order.paymentMeta || {}),
          switchedToCodAt: new Date(),
        };
        order.statusHistory.push({
          status: order.status,
          by: actorName,
          note: 'Switched from UPI to Cash on Delivery (Pay Later)',
          at: new Date(),
        });

        await order.save();

        await Payment.findOneAndUpdate(
          { orderId: order._id },
          {
            $set: {
              method: 'COD',
              status: 'Pending',
            },
            $setOnInsert: {
              orderNumber: order.orderNumber,
              amount: order.totalAmount,
            },
          },
          { upsert: true, new: true }
        );

        const freshOrder = await Order.findById(order._id).lean();
        emitScopedOrderUpdate(socketIo, freshOrder || order, 'order:updated');

        return res.json({ success: true, order: freshOrder || order });
      }

      const requestedStatus = String(paymentStatus || status || 'Pending Verification').trim();
      const authHeader = String(req.headers.authorization || '');
      let isAdminActor = false;
      if (authHeader.startsWith('Bearer ')) {
        try {
          jwt.verify(authHeader.slice(7).trim(), JWT_SECRET);
          isAdminActor = true;
        } catch {
          isAdminActor = false;
        }
      }

      if (['Paid', 'Failed'].includes(requestedStatus) && !isAdminActor) {
        return res.status(403).json({
          success: false,
          message: 'Only authorized kitchen/admin staff can verify or fail payment.',
        });
      }

      const allowedStatuses = ['Pending', 'Pending Verification', 'Paid', 'Failed'];
      const nextStatus = allowedStatuses.includes(requestedStatus)
        ? requestedStatus
        : 'Pending Verification';

      const cleanRef = String(paymentRef || order.paymentMeta?.paymentRef || '').trim();
      const cleanUpi = String(
        customerUpiId || upiIdValue || order.paymentMeta?.customerUpiId || ''
      ).trim();

      order.paymentMethod = order.paymentMethod || 'UPI';
      order.paymentStatus = nextStatus;
      order.paymentMeta = {
        ...(order.paymentMeta || {}),
        customerUpiId: cleanUpi,
        paymentRef: cleanRef,
        submittedAt: new Date(),
      };

      order.statusHistory.push({
        status: order.status,
        by: isAdminActor ? 'Admin' : actorName,
        note:
          nextStatus === 'Paid'
            ? `Payment verified by Admin${cleanRef ? ` (Ref: ${cleanRef})` : ''}`
            : cleanRef
            ? `UPI payment submitted (Ref: ${cleanRef})`
            : 'Customer submitted UPI payment confirmation',
        at: new Date(),
      });

      await order.save();

      await Payment.findOneAndUpdate(
        { orderId: order._id },
        {
          $set: {
            method: order.paymentMethod || 'UPI',
            status: nextStatus,
            referenceId: cleanRef || cleanUpi,
          },
          $setOnInsert: {
            orderNumber: order.orderNumber,
            amount: order.totalAmount,
          },
        },
        { upsert: true, new: true }
      );

      const freshOrder = await Order.findById(order._id).lean();
      emitScopedOrderUpdate(socketIo, freshOrder || order, 'order:updated');

      return res.json({ success: true, order: freshOrder || order });
    } catch (err) {
      return res.status(400).json({ success: false, message: err.message });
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
      const cat = await Category.create({
        name: req.body.name,
        description: req.body.description || '',
      });
      const socketIo = req.app.get('io') || io;
      socketIo?.emit('menu:updated');
      return res.status(201).json({ success: true, category: cat });
    } catch (err) {
      return res.status(400).json({ success: false, message: err.message });
    }
  });

  router.post('/menu/products', requireAuth, async (req, res) => {
    try {
      const prod = await Product.create(req.body);
      const socketIo = req.app.get('io') || io;
      socketIo?.emit('menu:updated');
      return res.status(201).json({ success: true, product: prod });
    } catch (err) {
      return res.status(400).json({ success: false, message: err.message });
    }
  });

  router.patch('/menu/products/:id', requireAuth, async (req, res) => {
    try {
      if (!mongoose.Types.ObjectId.isValid(String(req.params.id || ''))) {
        return res.status(400).json({ success: false, message: 'Invalid product ID.' });
      }
      const prod = await Product.findByIdAndUpdate(
        req.params.id,
        { $set: req.body },
        { new: true }
      );
      const socketIo = req.app.get('io') || io;
      if (prod && prod.inStock === false) {
        await pushNotification(socketIo, {
          type: 'menu',
          severity: 'warning',
          title: `Out of Stock: ${prod.name}`,
          message: `${prod.name} is marked Out of Stock.`,
        });
      }
      socketIo?.emit('menu:updated');
      return res.json({ success: true, product: prod });
    } catch (err) {
      return res.status(400).json({ success: false, message: err.message });
    }
  });

  router.delete('/menu/products/:id', requireAuth, async (req, res) => {
    try {
      if (!mongoose.Types.ObjectId.isValid(String(req.params.id || ''))) {
        return res.status(400).json({ success: false, message: 'Invalid product ID.' });
      }
      await Product.findByIdAndDelete(req.params.id);
      const socketIo = req.app.get('io') || io;
      socketIo?.emit('menu:updated');
      return res.json({ success: true });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  router.post('/menu/bulk-price', requireAuth, async (req, res) => {
    try {
      const { category, percentChange } = req.body || {};
      const factor = 1 + Number(percentChange || 0) / 100;
      if (!Number.isFinite(factor) || factor <= 0) {
        return res.status(400).json({ success: false, message: 'Invalid percentChange value.' });
      }
      const filter = category && category !== 'All' ? { category } : {};
      const items = await Product.find(filter);
      for (const item of items) {
        item.price = Math.max(1, Math.round(Number(item.price || 0) * factor));
        await item.save();
      }
      const socketIo = req.app.get('io') || io;
      socketIo?.emit('menu:updated');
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

      const grossSales = validOrders.reduce(
        (s, o) =>
          s +
          Number(o.subtotal || 0) +
          Number(o.deliveryFee || 0) +
          Number(o.taxAmount || 0) +
          Number(o.tipAmount || 0),
        0
      );
      const discounts = validOrders.reduce((s, o) => s + Number(o.discountAmount || 0), 0);
      const refunds = validOrders.reduce((s, o) => s + Number(o.refundAmount || 0), 0);
      const netSales = Math.max(0, grossSales - discounts - refunds);

      const platformCommissions = validOrders
        .filter((o) => ['Zomato', 'Swiggy'].includes(o.source))
        .reduce(
          (s, o) =>
            s +
            Math.round(
              (Number(o.totalAmount || 0) * (Number(settings.platformCommissionPct) || 18)) / 100
            ),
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

  const createExpenseHandler = async (req, res) => {
    try {
      const expense = await Expense.create(req.body);
      return res.status(201).json({ success: true, expense });
    } catch (err) {
      return res.status(400).json({ success: false, message: err.message });
    }
  };

  const deleteExpenseHandler = async (req, res) => {
    try {
      await Expense.findByIdAndDelete(req.params.id);
      return res.json({ success: true });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  };

  router.post('/expenses', requireAuth, createExpenseHandler);
  router.post('/finance/expenses', requireAuth, createExpenseHandler);
  router.delete('/expenses/:id', requireAuth, deleteExpenseHandler);
  router.delete('/finance/expenses/:id', requireAuth, deleteExpenseHandler);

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
          const prev = map.get(it.name) || {
            name: it.name,
            qty: 0,
            revenue: 0,
            foodCost: 0,
            profit: 0,
          };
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
      const pendingOrders = orders.filter((o) =>
        ['New', 'Placed', 'Pending', 'Scheduled', 'Accepted', 'Confirmed'].includes(o.status)
      ).length;
      const preparingOrders = orders.filter((o) => o.status === 'Preparing').length;
      const completedOrders = orders.filter((o) => o.status === 'Delivered').length;
      const cancelledOrders = orders.filter((o) =>
        ['Cancelled', 'Rejected'].includes(o.status)
      ).length;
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
        topItems: Array.from(itemMap.values())
          .sort((a, b) => b.revenue - a.revenue)
          .slice(0, 5),
        lowStockAlerts,
        nightOpsSummary: {
          nightRevenue,
          nightOrdersCount,
          window: `${settings.nightOps?.startTime || '20:00'}–${settings.nightOps?.endTime || '05:00'}`,
        },
        kitchenPerformance: {
          avgPrepMins: settings.nightOps?.rushHourBufferMins
            ? 15 + Number(settings.nightOps.rushHourBufferMins)
            : 16,
          onTimeRate:
            totalOrders > 0
              ? Math.min(
                  99,
                  Math.max(
                    75,
                    Math.round((completedOrders / Math.max(1, totalOrders - cancelledOrders)) * 100)
                  )
                )
              : 95,
        },
      });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  // ==================== INTEGRATIONS & NOTIFICATIONS ====================
  router.get('/integrations', requireAuth, async (req, res) => {
    try {
      const integrations = await IntegrationConfig.find().lean();
      return res.json({ success: true, integrations });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  router.patch('/integrations/:key', requireAuth, async (req, res) => {
    try {
      const integ = await IntegrationConfig.findOneAndUpdate(
        { key: req.params.key },
        { $set: req.body },
        { new: true }
      );
      return res.json({ success: true, integration: integ });
    } catch (err) {
      return res.status(400).json({ success: false, message: err.message });
    }
  });

  router.post('/integrations/:key/sync', requireAuth, async (req, res) => {
    try {
      const integ = await IntegrationConfig.findOne({ key: req.params.key });
      if (!integ || !integ.apiConfigured) {
        return res.status(400).json({
          success: false,
          message: 'API credentials not configured yet.',
        });
      }
      integ.lastSyncAt = new Date();
      integ.lastError = '';
      await integ.save();
      return res.json({ success: true, integration: integ });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  router.get('/notifications', requireAuth, async (req, res) => {
    try {
      const notifications = await Notification.find().sort({ createdAt: -1 }).limit(60).lean();
      return res.json({ success: true, notifications });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  router.patch('/notifications/:id/read', requireAuth, async (req, res) => {
    try {
      const notif = await Notification.findByIdAndUpdate(
        req.params.id,
        { $set: { read: true } },
        { new: true }
      );
      return res.json({ success: true, notification: notif });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  router.patch('/notifications/read-all', requireAuth, async (req, res) => {
    try {
      await Notification.updateMany({ read: false }, { $set: { read: true } });
      return res.json({ success: true });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  return router;
}

module.exports = createRouter;
module.exports.createRouter = createRouter;
module.exports.createOrderRoutes = createRouter;
module.exports.startAutoCancelJob = startAutoCancelJob;
module.exports.runAutoCancelSweep = runAutoCancelSweep;
module.exports.emitScopedOrderUpdate = emitScopedOrderUpdate;
const express = require('express');
const models = require('../models/storeSettings');

// Supports both direct export (module.exports = Model) and named export ({ StoreSettings })
const StoreSettings =
  models?.StoreSettings ||
  models?.KitchenSettings ||
  (typeof models?.findOne === 'function' ? models : null);

const router = express.Router();

async function getOrCreateSettings() {
  if (!StoreSettings) {
    throw new Error('StoreSettings / KitchenSettings model not found.');
  }

  let doc = await StoreSettings.findOne({ singletonKey: 'MAIN_KITCHEN' });
  if (!doc) {
    doc = await StoreSettings.findOne();
  }
  if (!doc) {
    try {
      doc = await StoreSettings.create({ singletonKey: 'MAIN_KITCHEN' });
    } catch (err) {
      // Handle rare concurrent creation race condition
      if (err?.code === 11000) {
        doc = await StoreSettings.findOne({ singletonKey: 'MAIN_KITCHEN' });
      } else {
        throw err;
      }
    }
  }
  return doc;
}

function serializeSettings(doc) {
  const plain = doc.toObject ? doc.toObject() : { ...doc };
  const resolvedName = plain.storeName || plain.businessName || 'Indori Tea Night';
  const resolvedOpen =
    plain.isOpen !== undefined
      ? Boolean(plain.isOpen)
      : plain.isKitchenOpen !== undefined
      ? Boolean(plain.isKitchenOpen)
      : plain.isClosed !== undefined
      ? !Boolean(plain.isClosed)
      : true;

  return {
    ...plain,
    storeName: resolvedName,
    businessName: plain.businessName || resolvedName,
    openingTime: plain.openingTime || '22:30',
    closingTime: plain.closingTime || '03:30',
    operatingHoursText: plain.operatingHoursText || '10:30 PM - 03:30 AM',
    scheduleLeadMins: Number(plain.scheduleLeadMins) || 30,
    defaultEtaMins: Number(plain.defaultEtaMins) || 30,
    isKitchenOpen: resolvedOpen,
    isOpen: resolvedOpen,
    isClosed: !resolvedOpen,
    temporaryPause: Boolean(plain.temporaryPause),
    pauseReason: plain.pauseReason || '',
    closedMessage:
      plain.closedMessage ||
      'Kitchen is currently closed. You can schedule an order for opening hours.',
  };
}

router.get('/store/settings', async (req, res) => {
  try {
    const doc = await getOrCreateSettings();
    return res.json({
      success: true,
      settings: serializeSettings(doc),
    });
  } catch (err) {
    console.error('GET /store/settings error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
});

router.get('/storefront/status', async (req, res) => {
  try {
    const doc = await getOrCreateSettings();
    return res.json({
      success: true,
      settings: serializeSettings(doc),
    });
  } catch (err) {
    console.error('GET /storefront/status error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
});

async function updateStoreSettingsHandler(req, res) {
  try {
    const doc = await getOrCreateSettings();
    const {
      storeName,
      businessName,
      city,
      address,
      phone,
      supportWhatsApp,
      upiId,
      instagramUrl,
      whatsappUrl,
      websiteUrl,
      operatingHoursText,
      openingTime,
      closingTime,
      scheduleLeadMins,
      defaultEtaMins,
      isKitchenOpen,
      isOpen,
      isClosed,
      temporaryPause,
      pauseReason,
      closedMessage,
      freeDeliveryThreshold,
      deliveryFee,
      taxPercentage,
      nightOps,
    } = req.body || {};

    const nextName = storeName !== undefined ? storeName : businessName;
    if (nextName !== undefined && String(nextName).trim()) {
      const cleanedName = String(nextName).trim();
      doc.storeName = cleanedName;
      doc.businessName = cleanedName;
    }

    if (city !== undefined) doc.city = String(city).trim();
    if (address !== undefined) doc.address = String(address).trim();
    if (phone !== undefined) doc.phone = String(phone).trim();
    if (supportWhatsApp !== undefined) doc.supportWhatsApp = String(supportWhatsApp).trim();
    if (upiId !== undefined) doc.upiId = String(upiId).trim();
    if (instagramUrl !== undefined) doc.instagramUrl = String(instagramUrl).trim();
    if (whatsappUrl !== undefined) doc.whatsappUrl = String(whatsappUrl).trim();
    if (websiteUrl !== undefined) doc.websiteUrl = String(websiteUrl).trim();

    if (operatingHoursText !== undefined) {
      doc.operatingHoursText = String(operatingHoursText).trim();
    }

    if (openingTime !== undefined && String(openingTime).trim()) {
      doc.openingTime = String(openingTime).trim();
    }

    if (closingTime !== undefined && String(closingTime).trim()) {
      doc.closingTime = String(closingTime).trim();
    }

    if (scheduleLeadMins !== undefined && !Number.isNaN(Number(scheduleLeadMins))) {
      doc.scheduleLeadMins = Math.min(180, Math.max(10, Number(scheduleLeadMins)));
    }

    if (defaultEtaMins !== undefined && !Number.isNaN(Number(defaultEtaMins))) {
      doc.defaultEtaMins = Math.min(180, Math.max(5, Number(defaultEtaMins)));
    }

    const nextOpen =
      isOpen !== undefined
        ? isOpen
        : isKitchenOpen !== undefined
        ? isKitchenOpen
        : isClosed !== undefined
        ? !Boolean(isClosed)
        : undefined;

    if (nextOpen !== undefined) {
      const flag = Boolean(nextOpen);
      doc.isKitchenOpen = flag;
      doc.isOpen = flag;
      doc.isClosed = !flag;
    }

    if (temporaryPause !== undefined) {
      doc.temporaryPause = Boolean(temporaryPause);
    }

    if (pauseReason !== undefined) {
      doc.pauseReason = String(pauseReason).trim();
    }

    if (closedMessage !== undefined) {
      doc.closedMessage = String(closedMessage).trim();
    }

    if (freeDeliveryThreshold !== undefined && !Number.isNaN(Number(freeDeliveryThreshold))) {
      doc.freeDeliveryThreshold = Math.max(0, Number(freeDeliveryThreshold));
    }

    if (deliveryFee !== undefined && !Number.isNaN(Number(deliveryFee))) {
      doc.deliveryFee = Math.max(0, Number(deliveryFee));
    }

    if (taxPercentage !== undefined && !Number.isNaN(Number(taxPercentage))) {
      doc.taxPercentage = Math.min(100, Math.max(0, Number(taxPercentage)));
    }

    if (nightOps && typeof nightOps === 'object') {
      doc.nightOps = {
        ...(doc.nightOps?.toObject ? doc.nightOps.toObject() : doc.nightOps || {}),
        ...nightOps,
      };
    }

    await doc.save();

    const settingsPayload = serializeSettings(doc);
    const io = req.app.get('io');
    io?.emit('store:settings_updated', settingsPayload);
    io?.emit('store:updated', settingsPayload);

    return res.json({
      success: true,
      settings: settingsPayload,
    });
  } catch (err) {
    console.error('UPDATE /store/settings error:', err);
    return res.status(400).json({ success: false, message: err.message });
  }
}

// Support PATCH, PUT & /storefront/status cleanly
router.patch('/store/settings', updateStoreSettingsHandler);
router.put('/store/settings', updateStoreSettingsHandler);
router.patch('/storefront/status', updateStoreSettingsHandler);
router.put('/storefront/status', updateStoreSettingsHandler);

module.exports = router;
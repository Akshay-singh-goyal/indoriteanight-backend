const mongoose = require('mongoose');

const storeSettingsSchema = new mongoose.Schema(
  {
    singletonKey: {
      type: String,
      default: 'MAIN_KITCHEN',
      unique: true,
      index: true,
    },
    storeName: {
      type: String,
      default: 'Indori Tea Night',
      trim: true,
    },
    businessName: {
      type: String,
      default: 'Indori Tea Night',
      trim: true,
    },
    city: {
      type: String,
      default: 'Indore',
      trim: true,
    },
    address: {
      type: String,
      default: 'Indore, Madhya Pradesh',
      trim: true,
    },
    phone: {
      type: String,
      default: '+91 98260 00000',
      trim: true,
    },
    supportWhatsApp: {
      type: String,
      default: '+91 62636 15262',
      trim: true,
    },
    upiId: {
      type: String,
      default: '',
      trim: true,
    },
    instagramUrl: {
      type: String,
      default: 'https://www.instagram.com/',
      trim: true,
    },
    whatsappUrl: {
      type: String,
      default: 'https://wa.me/916263615262',
      trim: true,
    },
    websiteUrl: {
      type: String,
      default: 'https://indoriteanight.vercel.app',
      trim: true,
    },
    operatingHoursText: {
      type: String,
      default: '10:30 PM - 03:30 AM',
      trim: true,
    },
    openingTime: {
      type: String,
      default: '22:30', // 10:30 PM
      trim: true,
    },
    closingTime: {
      type: String,
      default: '03:30', // 03:30 AM
      trim: true,
    },
    scheduleLeadMins: {
      type: Number,
      default: 30,
      min: 10,
      max: 180,
    },
    defaultEtaMins: {
      type: Number,
      default: 30,
      min: 5,
      max: 180,
    },
    isKitchenOpen: {
      type: Boolean,
      default: true,
    },
    isOpen: {
      type: Boolean,
      default: true,
    },
    isClosed: {
      type: Boolean,
      default: false,
    },
    temporaryPause: {
      type: Boolean,
      default: false,
    },
    pauseReason: {
      type: String,
      default: '',
      trim: true,
    },
    closedMessage: {
      type: String,
      default: 'Kitchen is currently closed. You can schedule an order for opening hours.',
      trim: true,
    },
    freeDeliveryThreshold: {
      type: Number,
      default: 199,
      min: 0,
    },
    deliveryFee: {
      type: Number,
      default: 35,
      min: 0,
    },
    taxPercentage: {
      type: Number,
      default: 5,
      min: 0,
      max: 100,
    },
    nightOps: {
      enabled: { type: Boolean, default: true },
      startTime: { type: String, default: '20:00' },
      endTime: { type: String, default: '05:00' },
      staffNotes: { type: String, default: 'Night shift kitchen & delivery crew' },
    },
  },
  { timestamps: true }
);

module.exports =
  mongoose.models.StoreSettings || mongoose.model('StoreSettings', storeSettingsSchema);
const mongoose = require('mongoose');

const DeliveryPartnerSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    phone: { type: String, required: true, unique: true, trim: true },
    alternatePhone: { type: String, default: '', trim: true },
    vehicleType: {
      type: String,
      enum: ['Bike', 'Scooter', 'Cycle', 'EV'],
      default: 'Bike',
    },
    vehicleNumber: { type: String, default: '', trim: true },
    address: { type: String, required: true, trim: true },
    area: { type: String, default: 'Indore', trim: true },
    upiId: { type: String, default: '', trim: true },
    emergencyContactName: { type: String, default: '', trim: true },
    emergencyContactPhone: { type: String, default: '', trim: true },
    isRegistered: { type: Boolean, default: true, index: true },
    isApprovedByAdmin: { type: Boolean, default: true },
    isOnline: { type: Boolean, default: false, index: true },
    currentOrderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Order',
      default: null,
    },
    totalDeliveredCount: { type: Number, default: 0 },
    totalEarnings: { type: Number, default: 0 },
    lastActiveAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

const DeliveryNoticeSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    message: { type: String, required: true, trim: true },
    badge: { type: String, default: 'Incentive', trim: true },
    bonusAmount: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

const DeliveryPartner =
  mongoose.models.DeliveryPartner ||
  mongoose.model('DeliveryPartner', DeliveryPartnerSchema);

const DeliveryNotice =
  mongoose.models.DeliveryNotice ||
  mongoose.model('DeliveryNotice', DeliveryNoticeSchema);

module.exports = { DeliveryPartner, DeliveryNotice };
const mongoose = require('mongoose');

const { Schema } = mongoose;

const normalizePhone = (phone = '') => String(phone || '').replace(/\D/g, '').slice(-10);

const DeliveryPartnerSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    phone: { type: String, required: true, unique: true, trim: true, index: true },
    alternatePhone: { type: String, default: '', trim: true },
    vehicleType: {
      type: String,
      enum: ['Bike', 'Scooter', 'Cycle', 'EV'],
      default: 'Bike',
    },
    vehicleNumber: { type: String, default: '', trim: true },
    address: { type: String, default: '', trim: true },
    area: { type: String, default: 'Indore', trim: true },
    upiId: { type: String, default: '', trim: true },
    emergencyContactName: { type: String, default: '', trim: true },
    emergencyContactPhone: { type: String, default: '', trim: true },
    isRegistered: { type: Boolean, default: true, index: true },
    isApprovedByAdmin: { type: Boolean, default: true },
    isOnline: { type: Boolean, default: false, index: true },
    status: {
      type: String,
      enum: ['Available', 'Busy', 'Offline', 'Online'],
      default: 'Offline',
    },
    isActive: { type: Boolean, default: true },
    currentOrderId: {
      type: Schema.Types.ObjectId,
      ref: 'Order',
      default: null,
    },
    totalDeliveredCount: { type: Number, default: 0 },
    totalDeliveries: { type: Number, default: 0 },
    totalEarnings: { type: Number, default: 0 },
    lastActiveAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

DeliveryPartnerSchema.pre('save', function syncPartnerFields(next) {
  if (this.phone) {
    const clean = normalizePhone(this.phone);
    if (clean.length === 10) this.phone = clean;
  }
  if (this.alternatePhone) {
    this.alternatePhone = normalizePhone(this.alternatePhone);
  }
  if (this.emergencyContactPhone) {
    this.emergencyContactPhone = normalizePhone(this.emergencyContactPhone);
  }

  // Keep isOnline & status synced
  if (this.isModified('isOnline')) {
    if (this.isOnline && this.status === 'Offline') {
      this.status = 'Online';
    } else if (!this.isOnline && ['Online', 'Available'].includes(this.status)) {
      this.status = 'Offline';
    }
  } else if (this.isModified('status')) {
    this.isOnline = ['Online', 'Available', 'Busy'].includes(this.status);
  }

  // Keep delivery counters synced
  const maxDelivered = Math.max(
    Number(this.totalDeliveredCount) || 0,
    Number(this.totalDeliveries) || 0
  );
  this.totalDeliveredCount = maxDelivered;
  this.totalDeliveries = maxDelivered;

  next();
});

const DeliveryNoticeSchema = new Schema(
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
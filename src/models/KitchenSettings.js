import mongoose from 'mongoose';

const kitchenSettingsSchema = new mongoose.Schema(
  {
    isOpen: {
      type: Boolean,
      default: true,
    },
    prepTimeMinutes: {
      type: Number,
      default: 25,
    },
    deliveryFee: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true }
);

export default mongoose.model('KitchenSettings', kitchenSettingsSchema);
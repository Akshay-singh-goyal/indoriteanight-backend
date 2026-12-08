const mongoose = require('mongoose');

const BannerSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    subtitle: { type: String, default: '', trim: true },
    badge: { type: String, default: 'Offer', trim: true },
    imageUrl: { type: String, required: true, trim: true },
    mobileImageUrl: { type: String, default: '', trim: true },
    ctaText: { type: String, default: 'Order Now', trim: true },
    ctaLink: { type: String, default: '#menu', trim: true },
    sortOrder: { type: Number, default: 0 },
    startDate: { type: Date, default: null },
    endDate: { type: Date, default: null },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

const StoryLikerSchema = new mongoose.Schema(
  {
    viewerKey: { type: String, required: true, trim: true },
    userName: { type: String, default: 'Chai Lover', trim: true },
    userPhone: { type: String, default: '', trim: true },
    likedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const StoryFeedbackSchema = new mongoose.Schema(
  {
    userName: { type: String, required: true, trim: true },
    userPhone: { type: String, default: '', trim: true },
    ownerKey: { type: String, default: '', trim: true, select: false },
    orderNumber: { type: String, default: '', trim: true },
    dishName: { type: String, default: '', trim: true },
    rating: { type: Number, min: 1, max: 5, default: 5 },
    mediaType: {
      type: String,
      enum: ['image', 'video', 'text'],
      default: 'image',
    },
    mediaUrl: { type: String, default: '', trim: true },
    mediaDuration: { type: Number, default: 0, min: 0, max: 30 },
    caption: { type: String, default: '', trim: true },
    bgColor: { type: String, default: '#18181b', trim: true },
    mediaFit: { type: String, enum: ['contain', 'cover'], default: 'contain' },
    mediaZoom: { type: Number, default: 1 },
    mediaOffsetX: { type: Number, default: 0 },
    mediaOffsetY: { type: Number, default: 0 },
    status: {
      type: String,
      enum: ['Pending', 'Approved', 'Rejected'],
      default: 'Approved',
      index: true,
    },
    music: {
      title: { type: String, default: '', trim: true },
      artist: { type: String, default: '', trim: true },
      audioUrl: { type: String, default: '', trim: true },
      startTime: { type: Number, default: 0, min: 0, max: 600 },
    },
    durationMinutes: {
      type: Number,
      default: 1440,
      min: 1,
      max: 2880,
    },
    isFeatured: { type: Boolean, default: false },
    likesCount: { type: Number, default: 0, min: 0 },
    likedBy: {
      type: [StoryLikerSchema],
      default: [],
    },
    expiresAt: {
      type: Date,
      required: true,
      index: true,
      default: () => new Date(Date.now() + 24 * 60 * 60 * 1000),
    },
  },
  { timestamps: true }
);

const Banner = mongoose.models.Banner || mongoose.model('Banner', BannerSchema);
const StoryFeedback =
  mongoose.models.StoryFeedback || mongoose.model('StoryFeedback', StoryFeedbackSchema);

module.exports = { Banner, StoryFeedback };
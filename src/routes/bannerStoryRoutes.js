const express = require('express');
const multer = require('multer');
const cloudinary = require('cloudinary').v2;
const { Banner, StoryFeedback } = require('../models/BannerAndStory');

const router = express.Router();

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5 MB
  fileFilter: (req, file, cb) => {
    if (file.mimetype && file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new Error('Only image files are allowed.'));
    }
  },
});

const uploadBufferToCloudinary = (fileBuffer, folder = 'chai_tapri/stories') =>
  new Promise((resolve, reject) => {
    if (
      !process.env.CLOUDINARY_CLOUD_NAME ||
      !process.env.CLOUDINARY_API_KEY ||
      !process.env.CLOUDINARY_API_SECRET
    ) {
      return reject(new Error('Cloudinary environment variables are missing.'));
    }

    const stream = cloudinary.uploader.upload_stream(
      {
        folder,
        resource_type: 'image',
      },
      (error, result) => {
        if (error) return reject(error);
        return resolve(result);
      }
    );

    stream.end(fileBuffer);
  });

// Upload image from phone/device -> Cloudinary
router.post('/upload/story-image', (req, res) => {
  upload.single('image')(req, res, async (err) => {
    try {
      if (err) {
        return res.status(400).json({ success: false, message: err.message });
      }
      if (!req.file) {
        return res.status(400).json({ success: false, message: 'No image file received.' });
      }

      const result = await uploadBufferToCloudinary(
        req.file.buffer,
        'chai_tapri/stories'
      );

      return res.status(201).json({
        success: true,
        imageUrl: result.secure_url,
        publicId: result.public_id,
      });
    } catch (uploadErr) {
      console.error('Cloudinary story upload error:', uploadErr);
      return res.status(500).json({
        success: false,
        message: uploadErr.message || 'Image upload failed.',
      });
    }
  });
});

// ==================== SLIDER BANNER CRUD ====================

// Public: Active & non-expired banners for customer slider
router.get('/banners', async (req, res) => {
  try {
    const now = new Date();
    const banners = await Banner.find({
      isActive: true,
      $and: [
        { $or: [{ startDate: null }, { startDate: { $lte: now } }] },
        { $or: [{ endDate: null }, { endDate: { $gte: now } }] },
      ],
    })
      .sort({ sortOrder: 1, createdAt: -1 })
      .lean();

    return res.json({ success: true, banners });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// Admin: All banners (active + inactive)
router.get('/banners/all', async (req, res) => {
  try {
    const banners = await Banner.find().sort({ sortOrder: 1, createdAt: -1 }).lean();
    return res.json({ success: true, banners });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// Admin: Create banner
router.post('/banners', async (req, res) => {
  try {
    const {
      title,
      subtitle,
      badge,
      imageUrl,
      mobileImageUrl,
      ctaText,
      ctaLink,
      sortOrder,
      startDate,
      endDate,
      isActive,
    } = req.body || {};

    if (!title?.trim() || !imageUrl?.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Banner title and image URL are required.',
      });
    }

    const banner = await Banner.create({
      title: title.trim(),
      subtitle: (subtitle || '').trim(),
      badge: (badge || 'Special').trim(),
      imageUrl: imageUrl.trim(),
      mobileImageUrl: (mobileImageUrl || '').trim(),
      ctaText: (ctaText || 'Order Now').trim(),
      ctaLink: (ctaLink || '#menu').trim(),
      sortOrder: Number(sortOrder) || 0,
      startDate: startDate ? new Date(startDate) : null,
      endDate: endDate ? new Date(endDate) : null,
      isActive: isActive !== undefined ? Boolean(isActive) : true,
    });

    req.app.get('io')?.emit('banners:updated', banner);
    return res.status(201).json({ success: true, banner });
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message });
  }
});

// Admin: Update banner
router.patch('/banners/:id', async (req, res) => {
  try {
    const updates = { ...req.body };
    if (updates.sortOrder !== undefined) updates.sortOrder = Number(updates.sortOrder) || 0;
    if (updates.startDate) updates.startDate = new Date(updates.startDate);
    if (updates.endDate) updates.endDate = new Date(updates.endDate);

    const banner = await Banner.findByIdAndUpdate(
      req.params.id,
      { $set: updates },
      { new: true, runValidators: true }
    );

    if (!banner) {
      return res.status(404).json({ success: false, message: 'Banner not found.' });
    }

    req.app.get('io')?.emit('banners:updated', banner);
    return res.json({ success: true, banner });
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message });
  }
});

// Admin: Delete banner
router.delete('/banners/:id', async (req, res) => {
  try {
    const deleted = await Banner.findByIdAndDelete(req.params.id);
    if (!deleted) {
      return res.status(404).json({ success: false, message: 'Banner not found.' });
    }
    req.app.get('io')?.emit('banners:updated', { deletedId: req.params.id });
    return res.json({ success: true, message: 'Banner deleted.' });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// ==================== USER FEEDBACK STORIES ("ADD TO STORY") ====================

// Public: Active, approved, non-expired stories (expired remain in DB, hidden here)
router.get('/stories/feedback', async (req, res) => {
  try {
    const now = new Date();
    const stories = await StoryFeedback.find({
      status: 'Approved',
      expiresAt: { $gt: now },
    })
      .sort({ isFeatured: -1, createdAt: -1 })
      .lean();

    return res.json({ success: true, stories });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// Customer: Add feedback story ("Add to Story") — 1 min to 48 hrs (2880 mins)
router.post('/stories/feedback', async (req, res) => {
  try {
    const {
      userName,
      userPhone,
      orderNumber,
      dishName,
      rating,
      mediaType,
      mediaUrl,
      caption,
      bgColor,
      music,
      durationMinutes,
    } = req.body || {};

    if (!userName?.trim() || !caption?.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Your name and feedback story caption are required.',
      });
    }

    const type = mediaType || (mediaUrl ? 'image' : 'text');
    if (type !== 'text' && !mediaUrl?.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a photo/video URL or choose a text story.',
      });
    }

    const rawMins = Number(durationMinutes);
    const validDurationMinutes = Number.isFinite(rawMins)
      ? Math.min(2880, Math.max(1, rawMins))
      : 1440;

    const normalizedMusic =
      music && (music.title || music.audioUrl)
        ? {
            title: String(music.title || '').trim(),
            artist: String(music.artist || '').trim(),
            audioUrl: String(music.audioUrl || '').trim(),
          }
        : { title: '', artist: '', audioUrl: '' };

    const story = await StoryFeedback.create({
      userName: userName.trim(),
      userPhone: (userPhone || '').trim(),
      orderNumber: (orderNumber || '').trim(),
      dishName: (dishName || '').trim(),
      rating: Math.min(5, Math.max(1, Number(rating) || 5)),
      mediaType: type,
      mediaUrl: (mediaUrl || '').trim(),
      caption: caption.trim(),
      bgColor: bgColor || '#18181b',
      music: normalizedMusic,
      durationMinutes: validDurationMinutes,
      status: 'Approved',
      expiresAt: new Date(Date.now() + validDurationMinutes * 60 * 1000),
    });

    req.app.get('io')?.emit('stories:updated', story);
    return res.status(201).json({ success: true, story });
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message });
  }
});

// User / Admin: Edit story
router.patch('/stories/feedback/:id', async (req, res) => {
  try {
    const {
      userName,
      dishName,
      rating,
      mediaType,
      mediaUrl,
      caption,
      music,
      durationMinutes,
    } = req.body || {};

    const update = {};
    if (userName !== undefined) update.userName = String(userName).trim();
    if (dishName !== undefined) update.dishName = String(dishName).trim();
    if (rating !== undefined) {
      update.rating = Math.min(5, Math.max(1, Number(rating) || 5));
    }
    if (mediaType !== undefined) update.mediaType = mediaType;
    if (mediaUrl !== undefined) update.mediaUrl = String(mediaUrl).trim();
    if (caption !== undefined) update.caption = String(caption).trim();

    if (music !== undefined) {
      update.music =
        music && (music.title || music.audioUrl)
          ? {
              title: String(music.title || '').trim(),
              artist: String(music.artist || '').trim(),
              audioUrl: String(music.audioUrl || '').trim(),
            }
          : { title: '', artist: '', audioUrl: '' };
    }

    if (durationMinutes !== undefined) {
      const mins = Math.min(2880, Math.max(1, Number(durationMinutes) || 60));
      update.durationMinutes = mins;
      update.expiresAt = new Date(Date.now() + mins * 60 * 1000);
    }

    const story = await StoryFeedback.findByIdAndUpdate(
      req.params.id,
      { $set: update },
      { new: true, runValidators: true }
    );

    if (!story) {
      return res.status(404).json({ success: false, message: 'Story not found.' });
    }

    req.app.get('io')?.emit('stories:updated', story);
    return res.json({ success: true, story });
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message });
  }
});

// Customer / Public: Like a story
router.post('/stories/feedback/:id/like', async (req, res) => {
  try {
    const story = await StoryFeedback.findByIdAndUpdate(
      req.params.id,
      { $inc: { likesCount: 1 } },
      { new: true }
    );
    if (!story) {
      return res.status(404).json({ success: false, message: 'Story not found.' });
    }
    return res.json({ success: true, story });
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message });
  }
});

// Admin: View all stories (including pending/rejected/expired)
router.get('/stories/feedback/admin', async (req, res) => {
  try {
    const stories = await StoryFeedback.find().sort({ createdAt: -1 }).lean();
    return res.json({ success: true, stories });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// Admin: Moderate story (Approve / Reject / Feature)
router.patch('/stories/feedback/:id/moderate', async (req, res) => {
  try {
    const { status, isFeatured } = req.body || {};
    const update = {};
    if (status) update.status = status;
    if (typeof isFeatured === 'boolean') update.isFeatured = isFeatured;

    const story = await StoryFeedback.findByIdAndUpdate(
      req.params.id,
      { $set: update },
      { new: true }
    );
    if (!story) {
      return res.status(404).json({ success: false, message: 'Story not found.' });
    }
    req.app.get('io')?.emit('stories:updated', story);
    return res.json({ success: true, story });
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message });
  }
});

// Admin / Owner: Delete story
router.delete('/stories/feedback/:id', async (req, res) => {
  try {
    const deleted = await StoryFeedback.findByIdAndDelete(req.params.id);
    if (!deleted) {
      return res.status(404).json({ success: false, message: 'Story not found.' });
    }
    req.app.get('io')?.emit('stories:updated', { deletedId: req.params.id });
    return res.json({ success: true, message: 'Story removed.' });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
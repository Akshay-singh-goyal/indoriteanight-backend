const express = require('express');
const multer = require('multer');
const cloudinary = require('cloudinary').v2;
const { Banner, StoryFeedback } = require('../models/BannerAndStory');

const router = express.Router();

const MAX_STORY_VIDEO_SECONDS = 30;

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 }, // 25 MB for images & short <=30s videos
  fileFilter: (req, file, cb) => {
    const mime = file.mimetype || '';
    if (mime.startsWith('image/') || mime.startsWith('video/')) {
      cb(null, true);
    } else {
      cb(new Error('Only image or video files are allowed.'));
    }
  },
});

const normalizePhone = (phone = '') => String(phone).replace(/\D/g, '').slice(-10);

const getViewerKey = (req) => {
  const raw =
    req.body?.viewerKey ||
    req.headers['x-viewer-key'] ||
    req.body?.userPhone ||
    req.headers['x-user-phone'] ||
    req.query?.viewerKey ||
    '';
  const digits = normalizePhone(raw);
  if (digits.length === 10) return `phone_${digits}`;
  const clean = String(raw).trim().slice(0, 80);
  return clean ? `anon_${clean}` : '';
};

const isAdminRequest = (req) => {
  const adminKey = req.headers['x-admin-key'];
  if (process.env.ADMIN_API_KEY && adminKey === process.env.ADMIN_API_KEY) {
    return true;
  }
  return (
    req.headers['x-admin-role'] === 'true' ||
    req.headers['x-is-admin'] === 'true' ||
    req.body?.isAdmin === true
  );
};

const canModifyStory = (req, story) => {
  if (isAdminRequest(req)) return true;

  const requesterPhone = normalizePhone(
    req.body?.userPhone || req.headers['x-user-phone'] || req.query?.userPhone || ''
  );
  const storyOwnerPhone = normalizePhone(story.userPhone || '');

  return Boolean(
    requesterPhone && storyOwnerPhone && requesterPhone === storyOwnerPhone
  );
};

const uploadBufferToCloudinary = (
  fileBuffer,
  { folder = 'chai_tapri/stories', resourceType = 'auto' } = {}
) =>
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
        resource_type: resourceType,
      },
      (error, result) => {
        if (error) return reject(error);
        return resolve(result);
      }
    );

    stream.end(fileBuffer);
  });

const handleMediaUpload = (req, res, forcedType = null) => {
  upload.single('image')(req, res, async (err) => {
    // Fallback if field name on frontend is "file" or "media"
    if (!req.file && !err) {
      return res
        .status(400)
        .json({ success: false, message: 'No media file received.' });
    }
    if (err) {
      return res.status(400).json({ success: false, message: err.message });
    }

    try {
      const isVideo =
        forcedType === 'video' || req.file.mimetype.startsWith('video/');

      if (isVideo && req.file.size > 15 * 1024 * 1024) {
        return res.status(400).json({
          success: false,
          message: 'Video size 15 MB se kam rakhein (max 30 seconds).',
        });
      }

      const result = await uploadBufferToCloudinary(req.file.buffer, {
        folder: isVideo ? 'chai_tapri/stories/videos' : 'chai_tapri/stories/images',
        resourceType: isVideo ? 'video' : 'image',
      });

      if (isVideo) {
        const duration = Number(result.duration || 0);
        if (duration > MAX_STORY_VIDEO_SECONDS) {
          // Exceeding 30s limit: remove uploaded asset from Cloudinary
          await cloudinary.uploader.destroy(result.public_id, {
            resource_type: 'video',
          });
          return res.status(400).json({
            success: false,
            message: `Story video sirf ${MAX_STORY_VIDEO_SECONDS} seconds tak allowed hai (aapki video ${Math.round(duration)}s ki hai).`,
          });
        }
      }

      return res.status(201).json({
        success: true,
        mediaType: isVideo ? 'video' : 'image',
        imageUrl: result.secure_url,
        mediaUrl: result.secure_url,
        duration: result.duration || null,
        publicId: result.public_id,
      });
    } catch (uploadErr) {
      console.error('Cloudinary media upload error:', uploadErr);
      return res.status(500).json({
        success: false,
        message: uploadErr.message || 'Media upload failed.',
      });
    }
  });
};

// Upload image (backward-compatible route)
router.post('/upload/story-image', (req, res) => {
  return handleMediaUpload(req, res, null);
});

// Upload image or <=30s video for stories
router.post('/upload/story-media', (req, res) => {
  return handleMediaUpload(req, res, null);
});

// ==================== SLIDER BANNER CRUD ====================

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

router.get('/banners/all', async (req, res) => {
  try {
    const banners = await Banner.find()
      .sort({ sortOrder: 1, createdAt: -1 })
      .lean();
    return res.json({ success: true, banners });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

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

router.patch('/banners/:id', async (req, res) => {
  try {
    const updates = { ...req.body };
    if (updates.sortOrder !== undefined) {
      updates.sortOrder = Number(updates.sortOrder) || 0;
    }
    if (updates.startDate) updates.startDate = new Date(updates.startDate);
    if (updates.endDate) updates.endDate = new Date(updates.endDate);

    const banner = await Banner.findByIdAndUpdate(
      req.params.id,
      { $set: updates },
      { new: true, runValidators: true }
    );

    if (!banner) {
      return res
        .status(404)
        .json({ success: false, message: 'Banner not found.' });
    }

    req.app.get('io')?.emit('banners:updated', banner);
    return res.json({ success: true, banner });
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message });
  }
});

router.delete('/banners/:id', async (req, res) => {
  try {
    const deleted = await Banner.findByIdAndDelete(req.params.id);
    if (!deleted) {
      return res
        .status(404)
        .json({ success: false, message: 'Banner not found.' });
    }
    req.app.get('io')?.emit('banners:updated', { deletedId: req.params.id });
    return res.json({ success: true, message: 'Banner deleted.' });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// ==================== USER FEEDBACK STORIES ("ADD TO STORY") ====================

router.get('/stories/feedback', async (req, res) => {
  try {
    const now = new Date();
    const stories = await StoryFeedback.find({
      status: 'Approved',
      expiresAt: { $gt: now },
    })
      .select('-userPhone')
      .sort({ isFeatured: -1, createdAt: -1 })
      .lean();

    return res.json({ success: true, stories });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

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
        message: 'Please upload a photo/<=30s video or choose a text story.',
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
      userPhone: normalizePhone(userPhone || ''),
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

    const safeStory = story.toObject();
    delete safeStory.userPhone;

    req.app.get('io')?.emit('stories:updated', safeStory);
    return res.status(201).json({ success: true, story: safeStory });
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message });
  }
});

// Owner only / Admin: Edit story
router.patch('/stories/feedback/:id', async (req, res) => {
  try {
    const existingStory = await StoryFeedback.findById(req.params.id);
    if (!existingStory) {
      return res.status(404).json({ success: false, message: 'Story not found.' });
    }

    if (!canModifyStory(req, existingStory)) {
      return res.status(403).json({
        success: false,
        message: 'Sirf jisne story post ki hai, wahi ise edit kar sakta hai.',
      });
    }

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
    ).select('-userPhone');

    req.app.get('io')?.emit('stories:updated', story);
    return res.json({ success: true, story });
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message });
  }
});

// Instagram-style like on a story (1 like per user per story)
router.post('/stories/feedback/:id/like', async (req, res) => {
  try {
    const story = await StoryFeedback.findById(req.params.id);
    if (!story) {
      return res.status(404).json({ success: false, message: 'Story not found.' });
    }

    const viewerKey = getViewerKey(req);
    const likedUsers = Array.isArray(story.likedBy) ? story.likedBy : [];

    // Agar viewerKey aaya hai aur pehle se likedBy mein hai, toh unlike / already liked handle karein
    if (viewerKey) {
      const alreadyLiked = likedUsers.includes(viewerKey);
      if (alreadyLiked) {
        if (req.body?.toggle === true) {
          story.likedBy = likedUsers.filter((k) => k !== viewerKey);
          story.likesCount = Math.max(0, Number(story.likesCount || 0) - 1);
          await story.save();
        }
        const safeStory = story.toObject();
        delete safeStory.userPhone;
        return res.json({
          success: true,
          liked: Boolean(req.body?.toggle === true ? false : true),
          alreadyLiked: true,
          story: safeStory,
        });
      }

      story.likedBy = [...likedUsers, viewerKey];
      story.likesCount = Number(story.likesCount || 0) + 1;
      await story.save();
    } else {
      // Fallback jab viewerKey na bheja gaya ho
      story.likesCount = Number(story.likesCount || 0) + 1;
      await story.save();
    }

    const safeStory = story.toObject();
    delete safeStory.userPhone;
    req.app.get('io')?.emit('stories:updated', safeStory);

    return res.json({
      success: true,
      liked: true,
      story: safeStory,
    });
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message });
  }
});

// Admin: View all stories
router.get('/stories/feedback/admin', async (req, res) => {
  try {
    const stories = await StoryFeedback.find().sort({ createdAt: -1 }).lean();
    return res.json({ success: true, stories });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// Admin: Moderate story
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
    ).select('-userPhone');

    if (!story) {
      return res.status(404).json({ success: false, message: 'Story not found.' });
    }
    req.app.get('io')?.emit('stories:updated', story);
    return res.json({ success: true, story });
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message });
  }
});

// Owner only / Admin: Delete story
router.delete('/stories/feedback/:id', async (req, res) => {
  try {
    const existingStory = await StoryFeedback.findById(req.params.id);
    if (!existingStory) {
      return res.status(404).json({ success: false, message: 'Story not found.' });
    }

    if (!canModifyStory(req, existingStory)) {
      return res.status(403).json({
        success: false,
        message: 'Sirf jisne story post ki hai, wahi ise delete kar sakta hai.',
      });
    }

    await StoryFeedback.findByIdAndDelete(req.params.id);
    req.app.get('io')?.emit('stories:updated', { deletedId: req.params.id });
    return res.json({ success: true, message: 'Story removed.' });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
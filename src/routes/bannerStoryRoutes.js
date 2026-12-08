const express = require('express');
const crypto = require('crypto');
const mongoose = require('mongoose');
const multer = require('multer');
const cloudinary = require('cloudinary').v2;
const { Banner, StoryFeedback } = require('../models/BannerAndStory');

const router = express.Router();

const MAX_STORY_VIDEO_SECONDS = 30;
const ADMIN_ROLES = new Set([
  'super_admin',
  'superadmin',
  'owner',
  'admin',
  'manager',
  'staff',
]);

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 }, // 25 MB for images & <=30s videos
  fileFilter: (req, file, cb) => {
    const mime = file.mimetype || '';
    if (mime.startsWith('image/') || mime.startsWith('video/')) {
      cb(null, true);
    } else {
      cb(new Error('Only image or video files are allowed.'));
    }
  },
});

const normalizePhone = (phone = '') => String(phone || '').replace(/\D/g, '').slice(-10);

const isValidObjectId = (id) => mongoose.Types.ObjectId.isValid(String(id || ''));

const maskPhone = (phone = '') => {
  const digits = normalizePhone(phone);
  return digits.length === 10 ? `******${digits.slice(-4)}` : '';
};

const sanitizeMediaUrl = (rawUrl = '') => {
  const value = String(rawUrl || '').trim();
  if (!value) return '';
  if (value.startsWith('/')) return value;
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
};

const hashIdentifier = (val = '') =>
  crypto.createHash('sha256').update(String(val)).digest('hex').slice(0, 14);

const safeTimeEqual = (a = '', b = '') => {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
};

const verifyBearerJwt = (req) => {
  const authHeader = String(req.headers.authorization || '');
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const secret = process.env.JWT_SECRET;
  if (!token || !secret) return null;

  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;

  try {
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
    if (header.alg !== 'HS256') return null;

    const expectedSig = crypto
      .createHmac('sha256', secret)
      .update(`${headerB64}.${payloadB64}`)
      .digest('base64url');

    if (!safeTimeEqual(sigB64, expectedSig)) return null;

    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (payload.exp && Date.now() / 1000 >= Number(payload.exp)) return null;
    return payload;
  } catch {
    return null;
  }
};

const isAdminRequest = (req) => {
  const adminKey = req.headers['x-admin-key'];
  if (process.env.ADMIN_API_KEY && safeTimeEqual(adminKey || '', process.env.ADMIN_API_KEY)) {
    return true;
  }

  const jwtUser = req.user || verifyBearerJwt(req);
  if (jwtUser) {
    const role = String(jwtUser.role || jwtUser.user?.role || '')
      .trim()
      .toLowerCase();
    if (jwtUser.isAdmin === true || ADMIN_ROLES.has(role)) {
      return true;
    }
  }

  return false;
};

const getViewerContext = (req) => {
  const isAdmin = isAdminRequest(req);
  const viewerPhone = normalizePhone(
    req.body?.userPhone ||
      req.query?.viewerPhone ||
      req.query?.userPhone ||
      req.headers['x-user-phone'] ||
      ''
  );

  const rawKey = String(
    req.body?.viewerKey ||
      req.headers['x-viewer-key'] ||
      req.query?.viewerKey ||
      ''
  )
    .trim()
    .slice(0, 80);

  let viewerKey = '';
  if (viewerPhone.length === 10) {
    viewerKey = `phone_${viewerPhone}`;
  } else if (rawKey) {
    viewerKey = rawKey.startsWith('phone_') || rawKey.startsWith('anon_')
      ? rawKey
      : `anon_${rawKey}`;
  } else if (req.ip) {
    viewerKey = `ip_${hashIdentifier(req.ip)}`;
  }

  const userName = String(req.body?.userName || '').trim().slice(0, 60);
  return { isAdmin, viewerPhone, viewerKey, userName };
};

const normalizeLikedByList = (rawList = []) => {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set();
  const normalized = [];

  for (const entry of rawList) {
    if (!entry) continue;

    if (typeof entry === 'string') {
      const key = entry.trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const phone = key.startsWith('phone_') ? normalizePhone(key.slice(6)) : '';
      normalized.push({
        viewerKey: key,
        userName: 'Tapri Lover',
        userPhone: phone,
        likedAt: new Date(),
      });
      continue;
    }

    if (typeof entry === 'object') {
      const phone = normalizePhone(entry.userPhone || '');
      const key = String(
        entry.viewerKey || (phone ? `phone_${phone}` : '')
      ).trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      normalized.push({
        viewerKey: key,
        userName: String(entry.userName || 'Chai Lover').trim().slice(0, 60) || 'Chai Lover',
        userPhone: phone,
        likedAt: entry.likedAt ? new Date(entry.likedAt) : new Date(),
      });
    }
  }

  return normalized;
};

const isStoryOwner = (story, viewerCtx) => {
  const storyOwnerPhone = normalizePhone(story.userPhone || '');
  if (storyOwnerPhone && viewerCtx.viewerPhone) {
    return storyOwnerPhone === viewerCtx.viewerPhone;
  }
  if (!storyOwnerPhone && story.ownerKey && viewerCtx.viewerKey) {
    return story.ownerKey === viewerCtx.viewerKey;
  }
  return false;
};

const canModifyStory = (req, story) => {
  const viewerCtx = getViewerContext(req);
  if (viewerCtx.isAdmin) return true;
  return isStoryOwner(story, viewerCtx);
};

const buildAuthorGroupKey = (story) => {
  const phone = normalizePhone(story.userPhone || '');
  if (phone) return `u_${hashIdentifier(phone)}`;
  if (story.ownerKey) return `k_${hashIdentifier(story.ownerKey)}`;
  return `n_${String(story.userName || 'guest').trim().toLowerCase()}`;
};

const sanitizeStoryForViewer = (storyDoc, viewerCtx = {}) => {
  const obj = typeof storyDoc?.toObject === 'function' ? storyDoc.toObject() : { ...storyDoc };
  const isOwner = isStoryOwner(obj, viewerCtx);
  const canViewLikes = Boolean(viewerCtx.isAdmin || isOwner);
  const likers = normalizeLikedByList(obj.likedBy);

  const isLikedByMe = Boolean(
    viewerCtx.viewerKey &&
      likers.some(
        (item) =>
          item.viewerKey === viewerCtx.viewerKey ||
          (viewerCtx.viewerPhone && item.userPhone === viewerCtx.viewerPhone)
      )
  );

  const likesCount = Math.max(Number(obj.likesCount || 0), likers.length);

  const formattedLikes = canViewLikes
    ? likers
        .slice()
        .sort((a, b) => new Date(b.likedAt) - new Date(a.likedAt))
        .map((item) => ({
          viewerKey: item.viewerKey,
          userName: item.userName || 'Chai Lover',
          userPhone: viewerCtx.isAdmin ? item.userPhone : maskPhone(item.userPhone),
          likedAt: item.likedAt,
        }))
    : [];

  const authorKey = buildAuthorGroupKey(obj);
  const ownerPhone = obj.userPhone;

  delete obj.ownerKey;
  if (!viewerCtx.isAdmin && !isOwner) {
    delete obj.userPhone;
  } else {
    obj.userPhone = ownerPhone || '';
  }

  return {
    ...obj,
    authorKey,
    likesCount,
    likedBy: formattedLikes,
    isLikedByMe,
    likedByMe: isLikedByMe,
    isOwner,
    canViewLikes,
    music: {
      title: obj.music?.title || '',
      artist: obj.music?.artist || '',
      audioUrl: obj.music?.audioUrl || '',
      startTime: Math.max(0, Number(obj.music?.startTime) || 0),
    },
  };
};

// Public socket broadcast: NEVER send likedBy profiles or userPhone
const buildPublicSocketStory = (storyDoc) => {
  const obj = typeof storyDoc?.toObject === 'function' ? storyDoc.toObject() : { ...storyDoc };
  const likers = normalizeLikedByList(obj.likedBy);
  const authorKey = buildAuthorGroupKey(obj);

  delete obj.userPhone;
  delete obj.ownerKey;

  return {
    ...obj,
    authorKey,
    likesCount: Math.max(Number(obj.likesCount || 0), likers.length),
    likedBy: [],
    music: {
      title: obj.music?.title || '',
      artist: obj.music?.artist || '',
      audioUrl: obj.music?.audioUrl || '',
      startTime: Math.max(0, Number(obj.music?.startTime) || 0),
    },
  };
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
  const uploader = upload.fields([
    { name: 'image', maxCount: 1 },
    { name: 'file', maxCount: 1 },
    { name: 'media', maxCount: 1 },
  ]);

  uploader(req, res, async (err) => {
    const file =
      req.file ||
      req.files?.image?.[0] ||
      req.files?.file?.[0] ||
      req.files?.media?.[0];

    if (err) {
      return res.status(400).json({ success: false, message: err.message });
    }
    if (!file) {
      return res
        .status(400)
        .json({ success: false, message: 'No media file received.' });
    }

    try {
      const isVideo =
        forcedType === 'video' || (file.mimetype || '').startsWith('video/');

      if (isVideo && file.size > 15 * 1024 * 1024) {
        return res.status(400).json({
          success: false,
          message: 'Video size 15 MB se kam rakhein (max 30 seconds).',
        });
      }

      const result = await uploadBufferToCloudinary(file.buffer, {
        folder: isVideo ? 'chai_tapri/stories/videos' : 'chai_tapri/stories/images',
        resourceType: isVideo ? 'video' : 'image',
      });

      if (isVideo) {
        const duration = Number(result.duration || 0);
        if (duration > MAX_STORY_VIDEO_SECONDS) {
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
    if (!isAdminRequest(req)) {
      return res.status(403).json({ success: false, message: 'Admin access required.' });
    }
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
    if (!isAdminRequest(req)) {
      return res.status(403).json({ success: false, message: 'Admin access required.' });
    }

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

    const cleanImageUrl = sanitizeMediaUrl(imageUrl);
    if (!String(title || '').trim() || !cleanImageUrl) {
      return res.status(400).json({
        success: false,
        message: 'Banner title and valid image URL are required.',
      });
    }

    const banner = await Banner.create({
      title: String(title).trim(),
      subtitle: String(subtitle || '').trim(),
      badge: String(badge || 'Special').trim(),
      imageUrl: cleanImageUrl,
      mobileImageUrl: sanitizeMediaUrl(mobileImageUrl),
      ctaText: String(ctaText || 'Order Now').trim(),
      ctaLink: String(ctaLink || '#menu').trim(),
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
    if (!isAdminRequest(req)) {
      return res.status(403).json({ success: false, message: 'Admin access required.' });
    }
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid banner ID.' });
    }

    const body = req.body || {};
    const updates = {};
    if (body.title !== undefined) updates.title = String(body.title).trim();
    if (body.subtitle !== undefined) updates.subtitle = String(body.subtitle).trim();
    if (body.badge !== undefined) updates.badge = String(body.badge).trim();
    if (body.imageUrl !== undefined) {
      const cleanUrl = sanitizeMediaUrl(body.imageUrl);
      if (!cleanUrl) {
        return res.status(400).json({ success: false, message: 'Invalid image URL.' });
      }
      updates.imageUrl = cleanUrl;
    }
    if (body.mobileImageUrl !== undefined) {
      updates.mobileImageUrl = sanitizeMediaUrl(body.mobileImageUrl);
    }
    if (body.ctaText !== undefined) updates.ctaText = String(body.ctaText).trim();
    if (body.ctaLink !== undefined) updates.ctaLink = String(body.ctaLink).trim();
    if (body.sortOrder !== undefined) updates.sortOrder = Number(body.sortOrder) || 0;
    if (body.startDate !== undefined) {
      updates.startDate = body.startDate ? new Date(body.startDate) : null;
    }
    if (body.endDate !== undefined) {
      updates.endDate = body.endDate ? new Date(body.endDate) : null;
    }
    if (body.isActive !== undefined) updates.isActive = Boolean(body.isActive);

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
    if (!isAdminRequest(req)) {
      return res.status(403).json({ success: false, message: 'Admin access required.' });
    }
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid banner ID.' });
    }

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
    const viewerCtx = getViewerContext(req);

    const rawStories = await StoryFeedback.find({
      status: 'Approved',
      expiresAt: { $gt: now },
    })
      .select('+ownerKey')
      .sort({ isFeatured: -1, createdAt: -1 })
      .lean();

    const stories = rawStories.map((story) =>
      sanitizeStoryForViewer(story, viewerCtx)
    );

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
      mediaDuration,
      caption,
      bgColor,
      music,
      durationMinutes,
    } = req.body || {};

    const cleanName = String(userName || '').trim();
    const cleanCaption = String(caption || '').trim();
    const cleanMediaUrl = sanitizeMediaUrl(mediaUrl);
    const type = ['image', 'video', 'text'].includes(mediaType)
      ? mediaType
      : cleanMediaUrl
      ? 'image'
      : 'text';

    if (!cleanName) {
      return res.status(400).json({
        success: false,
        message: 'Your name is required.',
      });
    }

    if (type === 'text' && !cleanCaption) {
      return res.status(400).json({
        success: false,
        message: 'Text story ke liye caption likhna zaroori hai.',
      });
    }

    if (type !== 'text' && !cleanMediaUrl) {
      return res.status(400).json({
        success: false,
        message: 'Please upload a photo/<=30s video or choose a text story.',
      });
    }

    const viewerCtx = getViewerContext(req);
    const cleanPhone = normalizePhone(userPhone || viewerCtx.viewerPhone || '');
    const rawMins = Number(durationMinutes);
    const validDurationMinutes = Number.isFinite(rawMins)
      ? Math.min(2880, Math.max(1, rawMins))
      : 1440;

    const cleanAudioUrl = sanitizeMediaUrl(music?.audioUrl || '');
    const normalizedMusic =
      music && (music.title || cleanAudioUrl)
        ? {
            title: String(music.title || '').trim(),
            artist: String(music.artist || '').trim(),
            audioUrl: cleanAudioUrl,
            startTime: Math.min(600, Math.max(0, Math.round(Number(music.startTime) || 0))),
          }
        : { title: '', artist: '', audioUrl: '', startTime: 0 };

    const story = await StoryFeedback.create({
      userName: cleanName,
      userPhone: cleanPhone,
      ownerKey: viewerCtx.viewerKey || (cleanPhone ? `phone_${cleanPhone}` : ''),
      orderNumber: String(orderNumber || '').trim(),
      dishName: String(dishName || '').trim(),
      rating: Math.min(5, Math.max(1, Number(rating) || 5)),
      mediaType: type,
      mediaUrl: cleanMediaUrl,
      mediaDuration: Math.min(30, Math.max(0, Number(mediaDuration) || 0)),
      caption: cleanCaption,
      bgColor: String(bgColor || '#18181b').trim(),
      music: normalizedMusic,
      durationMinutes: validDurationMinutes,
      status: 'Approved',
      likesCount: 0,
      likedBy: [],
      expiresAt: new Date(Date.now() + validDurationMinutes * 60 * 1000),
    });

    const ownerResponse = sanitizeStoryForViewer(story, {
      ...viewerCtx,
      viewerPhone: cleanPhone || viewerCtx.viewerPhone,
      viewerKey: viewerCtx.viewerKey || (cleanPhone ? `phone_${cleanPhone}` : ''),
    });

    req.app.get('io')?.emit('stories:updated', buildPublicSocketStory(story));
    return res.status(201).json({ success: true, story: ownerResponse });
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message });
  }
});

// Owner only / Admin: Edit story
router.patch('/stories/feedback/:id', async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid story ID.' });
    }

    const existingStory = await StoryFeedback.findById(req.params.id).select('+ownerKey');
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
      mediaDuration,
      caption,
      bgColor,
      music,
      durationMinutes,
    } = req.body || {};

    const update = {};
    if (userName !== undefined) update.userName = String(userName).trim();
    if (dishName !== undefined) update.dishName = String(dishName).trim();
    if (rating !== undefined) {
      update.rating = Math.min(5, Math.max(1, Number(rating) || 5));
    }
    if (mediaType !== undefined && ['image', 'video', 'text'].includes(mediaType)) {
      update.mediaType = mediaType;
    }
    if (mediaUrl !== undefined) update.mediaUrl = sanitizeMediaUrl(mediaUrl);
    if (mediaDuration !== undefined) {
      update.mediaDuration = Math.min(30, Math.max(0, Number(mediaDuration) || 0));
    }
    if (caption !== undefined) update.caption = String(caption).trim();
    if (bgColor !== undefined) update.bgColor = String(bgColor).trim();

    if (music !== undefined) {
      const cleanAudioUrl = sanitizeMediaUrl(music?.audioUrl || '');
      update.music =
        music && (music.title || cleanAudioUrl)
          ? {
              title: String(music.title || '').trim(),
              artist: String(music.artist || '').trim(),
              audioUrl: cleanAudioUrl,
              startTime: Math.min(600, Math.max(0, Math.round(Number(music.startTime) || 0))),
            }
          : { title: '', artist: '', audioUrl: '', startTime: 0 };
    }

    if (durationMinutes !== undefined) {
      const mins = Math.min(2880, Math.max(1, Number(durationMinutes) || 60));
      update.durationMinutes = mins;
      update.expiresAt = new Date(Date.now() + mins * 60 * 1000);
    }

    const updatedStory = await StoryFeedback.findByIdAndUpdate(
      req.params.id,
      { $set: update },
      { new: true, runValidators: true }
    ).select('+ownerKey');

    const viewerCtx = getViewerContext(req);
    req.app.get('io')?.emit('stories:updated', buildPublicSocketStory(updatedStory));
    return res.json({
      success: true,
      story: sanitizeStoryForViewer(updatedStory, viewerCtx),
    });
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message });
  }
});

// Instagram-style persistent like on a story (1 like per user per story + liker profile saved)
router.post('/stories/feedback/:id/like', async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid story ID.' });
    }

    const story = await StoryFeedback.findById(req.params.id).select('+ownerKey');
    if (!story) {
      return res.status(404).json({ success: false, message: 'Story not found.' });
    }

    const viewerCtx = getViewerContext(req);
    const likerKey = viewerCtx.viewerKey || `ip_${hashIdentifier(req.ip || Date.now())}`;
    const likerName = viewerCtx.userName || 'Chai Lover';
    const likerPhone = viewerCtx.viewerPhone || '';

    const normalizedLikes = normalizeLikedByList(story.likedBy);
    const existingIndex = normalizedLikes.findIndex(
      (item) =>
        item.viewerKey === likerKey ||
        (likerPhone && item.userPhone === likerPhone)
    );

    const shouldToggle = req.body?.toggle === true && req.body?.action !== 'like';
    let isLikedNow = true;

    if (existingIndex >= 0) {
      if (shouldToggle) {
        normalizedLikes.splice(existingIndex, 1);
        isLikedNow = false;
      } else {
        // Double-tap on already liked story keeps it liked & refreshes profile info
        normalizedLikes[existingIndex] = {
          viewerKey: likerKey,
          userName: likerName !== 'Chai Lover' ? likerName : normalizedLikes[existingIndex].userName,
          userPhone: likerPhone || normalizedLikes[existingIndex].userPhone,
          likedAt: normalizedLikes[existingIndex].likedAt || new Date(),
        };
        isLikedNow = true;
      }
    } else {
      normalizedLikes.push({
        viewerKey: likerKey,
        userName: likerName,
        userPhone: likerPhone,
        likedAt: new Date(),
      });
      isLikedNow = true;
    }

    const updatedStory = await StoryFeedback.findByIdAndUpdate(
      req.params.id,
      {
        $set: {
          likedBy: normalizedLikes,
          likesCount: normalizedLikes.length,
        },
      },
      { new: true }
    ).select('+ownerKey');

    req.app.get('io')?.emit('stories:updated', buildPublicSocketStory(updatedStory));

    return res.json({
      success: true,
      liked: isLikedNow,
      isLikedByMe: isLikedNow,
      likesCount: updatedStory.likesCount,
      story: sanitizeStoryForViewer(updatedStory, {
        ...viewerCtx,
        viewerKey: likerKey,
      }),
    });
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message });
  }
});

// Admin: View all stories with full liker profiles
router.get('/stories/feedback/admin', async (req, res) => {
  try {
    if (!isAdminRequest(req)) {
      return res.status(403).json({ success: false, message: 'Admin access required.' });
    }
    const viewerCtx = { ...getViewerContext(req), isAdmin: true };
    const rawStories = await StoryFeedback.find().sort({ createdAt: -1 }).lean();
    const stories = rawStories.map((story) =>
      sanitizeStoryForViewer(story, viewerCtx)
    );
    return res.json({ success: true, stories });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// Admin: Moderate story
router.patch('/stories/feedback/:id/moderate', async (req, res) => {
  try {
    if (!isAdminRequest(req)) {
      return res.status(403).json({ success: false, message: 'Admin access required.' });
    }
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid story ID.' });
    }

    const { status, isFeatured } = req.body || {};
    const update = {};
    if (status && ['Pending', 'Approved', 'Rejected'].includes(status)) {
      update.status = status;
    }
    if (typeof isFeatured === 'boolean') update.isFeatured = isFeatured;

    const story = await StoryFeedback.findByIdAndUpdate(
      req.params.id,
      { $set: update },
      { new: true }
    );

    if (!story) {
      return res.status(404).json({ success: false, message: 'Story not found.' });
    }

    req.app.get('io')?.emit('stories:updated', buildPublicSocketStory(story));
    return res.json({
      success: true,
      story: sanitizeStoryForViewer(story, { ...getViewerContext(req), isAdmin: true }),
    });
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message });
  }
});

// Owner only / Admin: Delete story
router.delete('/stories/feedback/:id', async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid story ID.' });
    }

    const existingStory = await StoryFeedback.findById(req.params.id).select('+ownerKey');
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
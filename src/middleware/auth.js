const jwt = require('jsonwebtoken');
const { User } = require('../models/Models');

const JWT_SECRET =
  process.env.JWT_SECRET || 'super_secret_cloud_kitchen_jwt_key_change_me_2026';

function normalizeRole(role) {
  return String(role || '')
    .trim()
    .replace(/[-_]+/g, ' ')
    .toLowerCase();
}

function isSuperAdminRole(role) {
  return normalizeRole(role) === 'super admin';
}

async function requireAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

    if (!token) {
      return res.status(401).json({
        success: false,
        message: 'Authentication token required.',
      });
    }

    const decoded = jwt.verify(token, JWT_SECRET);
    const userId = decoded.userId || decoded.id || decoded._id;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: 'Invalid token payload.',
      });
    }

    const user = await User.findById(userId).lean();
    if (!user || user.isActive === false) {
      return res.status(401).json({
        success: false,
        message: 'Invalid or inactive user session.',
      });
    }

    req.user = {
      ...user,
      id: String(user._id),
      role: user.role,
      permissions: Array.isArray(user.permissions) ? user.permissions : [],
    };

    next();
  } catch {
    return res.status(401).json({
      success: false,
      message: 'Session expired or invalid token.',
    });
  }
}

function authorizeRoles(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized.',
      });
    }

    // Super-Admin / Super Admin has full access to all role-guarded routes
    if (isSuperAdminRole(req.user.role)) {
      return next();
    }

    const normalizedAllowed = allowedRoles.map(normalizeRole);
    const currentRoleNormalized = normalizeRole(req.user.role);

    if (allowedRoles.length > 0 && !normalizedAllowed.includes(currentRoleNormalized)) {
      return res.status(403).json({
        success: false,
        message: `Role "${req.user.role}" does not have permission for this action.`,
      });
    }

    next();
  };
}

module.exports = {
  requireAuth,
  authorizeRoles,
  isSuperAdminRole,
  normalizeRole,
  JWT_SECRET,
};
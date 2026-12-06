// middleware/rbac.js
function normalizeRole(role) {
  return String(role || '')
    .trim()
    .replace(/[-_]+/g, ' ')
    .toLowerCase();
}

function isSuperAdmin(user) {
  return normalizeRole(user?.role) === 'super admin';
}

function isRoleManager(user) {
  const r = normalizeRole(user?.role);
  return r === 'super admin' || r === 'owner';
}

// Permission / Tab check middleware (Super Admin bypasses everything)
function requirePermission(requiredPermission) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ message: 'Unauthorized' });
    }

    // 1. Full Access Bypass for Super Admin / Super-Admin
    if (isSuperAdmin(req.user)) {
      return next();
    }

    const perms = req.user.permissions || [];
    if (perms.includes('*') || perms.includes('all') || perms.includes(requiredPermission)) {
      return next();
    }

    return res.status(403).json({
      message: `Forbidden: Missing permission "${requiredPermission}"`,
    });
  };
}

module.exports = {
  normalizeRole,
  isSuperAdmin,
  isRoleManager,
  requirePermission,
};
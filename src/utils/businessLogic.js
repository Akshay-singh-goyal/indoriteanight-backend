const {
  Order,
  Recipe,
  Ingredient,
  InventoryRecord,
  Notification,
  ActivityLog,
  KitchenSettings,
} = require('../models/Models');

async function getOrCreateSettings() {
  let doc = await KitchenSettings.findOne({ singletonKey: 'MAIN_KITCHEN' });
  if (!doc) {
    doc = await KitchenSettings.create({ singletonKey: 'MAIN_KITCHEN' });
  }
  return doc;
}

async function logActivity(actor, role, action, details = '') {
  try {
    await ActivityLog.create({ actor: actor || 'Admin', role: role || 'Owner', action, details });
  } catch {
    // Non-blocking audit log
  }
}

async function pushNotification(io, { type = 'order', severity = 'info', title, message }) {
  try {
    const notif = await Notification.create({ type, severity, title, message, read: false });
    if (io) io.emit('notification:new', notif);
    return notif;
  } catch {
    return null;
  }
}

function resolveDateFilter(range = 'today', startDate, endDate) {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

  if (range === 'yesterday') {
    const yStart = new Date(startOfToday.getTime() - 86400000);
    const yEnd = new Date(endOfToday.getTime() - 86400000);
    return { $gte: yStart, $lte: yEnd };
  }
  if (range === '7d') {
    return { $gte: new Date(startOfToday.getTime() - 6 * 86400000), $lte: endOfToday };
  }
  if (range === '30d') {
    return { $gte: new Date(startOfToday.getTime() - 29 * 86400000), $lte: endOfToday };
  }
  if (range === 'custom' && startDate && endDate) {
    return {
      $gte: new Date(`${startDate}T00:00:00.000`),
      $lte: new Date(`${endDate}T23:59:59.999`),
    };
  }
  if (range === 'all') {
    return null;
  }
  return { $gte: startOfToday, $lte: endOfToday };
}

/**
 * Deducts recipe ingredients once when an order transitions to Delivered / Completed.
 * Prevents duplicate stock deductions via order.stockDeducted flag and prevents negative stock.
 */
async function deductRecipeStockOnce(orderId, io) {
  const order = await Order.findById(orderId);
  if (!order || order.stockDeducted) {
    return { deducted: false, warnings: [] };
  }

  const warnings = [];
  for (const line of order.items || []) {
    if (!line.productId) continue;
    const recipe = await Recipe.findOne({ productId: line.productId });
    if (!recipe || !Array.isArray(recipe.ingredients)) continue;

    for (const rIng of recipe.ingredients) {
      const ingDoc = await Ingredient.findById(rIng.ingredientId);
      if (!ingDoc) continue;

      const neededQty = Number(rIng.quantityPerServing || 0) * Number(line.qty || 1);
      if (neededQty <= 0) continue;

      const nextStock = Math.max(0, Number(ingDoc.currentStock || 0) - neededQty);
      if (Number(ingDoc.currentStock || 0) < neededQty) {
        warnings.push(`${ingDoc.name} had insufficient stock for ${line.name}; clamped at 0.`);
      }

      ingDoc.currentStock = nextStock;
      await ingDoc.save();

      await InventoryRecord.create({
        ingredientId: ingDoc._id,
        ingredientName: ingDoc.name,
        type: 'Consumption',
        quantity: neededQty,
        referenceId: order.orderNumber,
        note: `Auto-deducted for ${line.qty}× ${line.name}`,
      });

      if (Number(ingDoc.currentStock) <= Number(ingDoc.minStockThreshold)) {
        await pushNotification(io, {
          type: 'inventory',
          severity: 'warning',
          title: `Low Stock Alert: ${ingDoc.name}`,
          message: `${ingDoc.name} dropped to ${ingDoc.currentStock} ${ingDoc.unit} (min ${ingDoc.minStockThreshold}).`,
        });
      }
    }
  }

  order.stockDeducted = true;
  await order.save();
  return { deducted: true, warnings };
}

module.exports = {
  getOrCreateSettings,
  logActivity,
  pushNotification,
  resolveDateFilter,
  deductRecipeStockOnce,
};

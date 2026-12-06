router.patch('/store/settings', requireAuth, authorizeRoles('Super Admin', 'Owner', 'Manager', 'Kitchen Manager'), async (req, res) => {
  try {
    const current = await getOrCreateSettings();
    const body = req.body || {};
    const nextNightOps = body.nightOps
      ? {
          ...(current.nightOps?.toObject ? current.nightOps.toObject() : current.nightOps || {}),
          ...body.nightOps,
        }
      : current.nightOps;

    const ModelToUse = KitchenSettings || current.constructor;
    const filter = current?._id ? { _id: current._id } : { singletonKey: 'MAIN_KITCHEN' };

    const updated = await ModelToUse.findOneAndUpdate(
      filter,
      { $set: { ...body, nightOps: nextNightOps } },
      { new: true, runValidators: true }
    );

    io.emit('store:updated', updated);
    await logActivity(req.user.name, req.user.role, 'Update Store Settings', 'Updated kitchen & night ops rules');
    return res.json({ success: true, settings: updated });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});
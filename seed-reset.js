require('dotenv').config();
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const {
  User,
  KitchenSettings,
  Category,
  Product,
  Coupon,
} = require('./src/models/Models'); // <-- Apne models file ka path check kar lein

const ADMIN_EMAIL = 'admin@kitchen.local';
const ADMIN_PASSWORD = 'Admin@1234';
const ADMIN_PIN = '1234';

async function seed() {
  if (!process.env.MONGODB_URI) {
    throw new Error('MONGODB_URI is missing in .env');
  }

  await mongoose.connect(process.env.MONGODB_URI);

  const passwordHash = await bcrypt.hash(ADMIN_PASSWORD, 10);

  // 1. Admin User (Super-Admin + Owner)
  await User.findOneAndUpdate(
    { email: ADMIN_EMAIL.toLowerCase() },
    {
      $set: {
        name: 'Kitchen Super Admin',
        email: ADMIN_EMAIL.toLowerCase(),
        passwordHash,
        pin: ADMIN_PIN,
        role: 'Super-Admin',
        isActive: true,
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  // 2. Default Kitchen Settings
  await KitchenSettings.findOneAndUpdate(
    { singletonKey: 'MAIN_KITCHEN' },
    {
      $setOnInsert: {
        singletonKey: 'MAIN_KITCHEN',
        businessName: 'Indori Night Tea',
        city: 'Indore',
        address: 'Plot 14, Food Hub Zone, Indore',
        phone: '+91 98260 00000',
        operatingHoursText: '10:00 PM – 7:30 AM',
        isOpen: true,
        temporaryPause: false,
        freeDeliveryThreshold: 199,
        deliveryFee: 35,
        taxPercentage: 5,
      },
    },
    { upsert: true, new: true }
  );

  // 3. Default Categories
  const defaultCategories = [
    { name: 'Bowls & Meals', description: 'Hearty rice bowls and thalis', isActive: true },
    { name: 'Snacks & Chai', description: 'Evening and late-night bites', isActive: true },
    { name: 'Beverages', description: 'Tea, coffee, and coolers', isActive: true },
  ];

  for (const cat of defaultCategories) {
    await Category.updateOne(
      { name: cat.name },
      { $setOnInsert: cat },
      { upsert: true }
    );
  }

  // 4. Sample Products
  const sampleProducts = [
    {
      name: 'Paneer Tikka Rice Bowl',
      description: 'Smoky paneer tikka served over fragrant basmati rice with mint chutney.',
      category: 'Bowls & Meals',
      isVeg: true,
      price: 179,
      prepTimeMins: 15,
      portionSize: '1 Bowl',
      stockQty: 30,
      inStock: true,
      mealSlots: ['Lunch', 'Dinner', 'Night'],
    },
    {
      name: 'Indori Poha & Jalebi Combo',
      description: 'Classic steamed poha topped with sev and fresh crispy jalebi.',
      category: 'Snacks & Chai',
      isVeg: true,
      price: 129,
      prepTimeMins: 10,
      portionSize: '1 Plate',
      stockQty: 40,
      inStock: true,
      mealSlots: ['Breakfast', 'Night'],
    },
    {
      name: 'Kadak Masala Chai',
      description: 'Slow-brewed spiced Indian tea.',
      category: 'Beverages',
      isVeg: true,
      price: 40,
      prepTimeMins: 8,
      portionSize: '1 Cup',
      stockQty: 100,
      inStock: true,
      mealSlots: ['Breakfast', 'Lunch', 'Dinner', 'Night'],
    },
  ];

  for (const prod of sampleProducts) {
    await Product.updateOne(
      { name: prod.name },
      { $setOnInsert: prod },
      { upsert: true }
    );
  }

  // 5. Sample Coupon
  await Coupon.updateOne(
    { code: 'WELCOME50' },
    {
      $setOnInsert: {
        code: 'WELCOME50',
        discountType: 'FLAT',
        discountValue: 50,
        minOrderValue: 150,
        maxDiscount: 50,
        isActive: true,
      },
    },
    { upsert: true }
  );

  console.log('Database seeded successfully!');
  console.log('Admin Email:', ADMIN_EMAIL);
  console.log('Admin Password:', ADMIN_PASSWORD);
  console.log('Admin PIN:', ADMIN_PIN);

  await mongoose.disconnect();
}

seed().catch((err) => {
  console.error('Seed error:', err);
  process.exit(1);
});
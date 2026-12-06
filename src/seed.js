require('dotenv').config();
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const {
  User,
  Role,
  Category,
  Product,
  Ingredient,
  Recipe,
  Supplier,
  Customer,
  Order,
  Expense,
  Coupon,
  IntegrationConfig,
  Notification,
} = require('./models/Models');
const { getOrCreateSettings } = require('./utils/businessLogic');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/cloud_kitchen_erp';

async function seed() {
  await mongoose.connect(MONGODB_URI);
  console.log('Connected to MongoDB for seeding...');

  await getOrCreateSettings();

  const roles = ['Super Admin', 'Owner', 'Manager', 'Kitchen Manager', 'Chef', 'Delivery Staff', 'Accountant'];
  for (const r of roles) {
    await Role.findOneAndUpdate({ name: r }, { $setOnInsert: { name: r, permissions: ['all'] } }, { upsert: true });
  }

  const ownerPass = await bcrypt.hash('Admin@123', 10);
  const chefPass = await bcrypt.hash('Chef@123', 10);

  await User.findOneAndUpdate(
    { email: 'owner@cloudkitchen.in' },
    {
      $setOnInsert: {
        name: 'Kitchen Owner',
        email: 'owner@cloudkitchen.in',
        passwordHash: ownerPass,
        pin: process.env.ADMIN_PIN || '2709',
        role: 'Owner',
        isActive: true,
      },
    },
    { upsert: true }
  );

  await User.findOneAndUpdate(
    { email: 'chef@cloudkitchen.in' },
    {
      $setOnInsert: {
        name: 'Head Chef Aarav',
        email: 'chef@cloudkitchen.in',
        passwordHash: chefPass,
        pin: '1357',
        role: 'Chef',
        isActive: true,
      },
    },
    { upsert: true }
  );

  const catNames = ['Biryanis & Bowls', 'Curries & Gravies', 'Breads & Sides', 'Late-Night Combos'];
  for (const name of catNames) {
    await Category.findOneAndUpdate({ name }, { $setOnInsert: { name, isActive: true } }, { upsert: true });
  }

  let rice = await Ingredient.findOne({ name: 'Basmati Rice' });
  if (!rice) {
    rice = await Ingredient.create({
      name: 'Basmati Rice',
      category: 'Rice',
      unit: 'g',
      currentStock: 18500,
      minStockThreshold: 5000,
      costPerUnit: 0.14,
    });
  }

  let paneer = await Ingredient.findOne({ name: 'Fresh Paneer' });
  if (!paneer) {
    paneer = await Ingredient.create({
      name: 'Fresh Paneer',
      category: 'Milk',
      unit: 'g',
      currentStock: 1800,
      minStockThreshold: 2500,
      costPerUnit: 0.36,
    });
  }

  let box = await Ingredient.findOne({ name: 'Kraft Meal Box' });
  if (!box) {
    box = await Ingredient.create({
      name: 'Kraft Meal Box',
      category: 'Packaging materials',
      unit: 'pcs',
      currentStock: 420,
      minStockThreshold: 100,
      costPerUnit: 8,
    });
  }

  let biryani = await Product.findOne({ name: 'Hyderabadi Paneer Dum Biryani' });
  if (!biryani) {
    biryani = await Product.create({
      name: 'Hyderabadi Paneer Dum Biryani',
      description: 'Aromatic long-grain basmati rice layered with marinated paneer, mint & saffron.',
      category: 'Biryanis & Bowls',
      isVeg: true,
      price: 249,
      originalPrice: 299,
      prepTimeMins: 16,
      portionSize: '650g Bowl',
      sku: 'SKU-BIR-01',
      stockQty: 30,
      foodCost: 82,
      mealSlots: ['Lunch', 'Dinner', 'Night'],
      variants: [
        { name: 'Regular Bowl', priceDelta: 0 },
        { name: 'Jumbo Family Pack', priceDelta: 140 },
      ],
      addOns: [
        { name: 'Burhani Raita', price: 29 },
        { name: 'Mirchi Ka Salan', price: 35 },
      ],
    });
  }

  let bowl = await Product.findOne({ name: 'Butter Paneer Rice Bowl' });
  if (!bowl) {
    bowl = await Product.create({
      name: 'Butter Paneer Rice Bowl',
      description: 'Creamy tomato-butter gravy served over steamed jeera rice.',
      category: 'Biryanis & Bowls',
      isVeg: true,
      price: 199,
      originalPrice: 229,
      prepTimeMins: 12,
      portionSize: '500g Bowl',
      sku: 'SKU-BWL-02',
      stockQty: 25,
      foodCost: 68,
      mealSlots: ['Lunch', 'Dinner', 'Night'],
      addOns: [{ name: 'Extra Butter Naan', price: 45 }],
    });
  }

  await Recipe.findOneAndUpdate(
    { productId: biryani._id },
    {
      $setOnInsert: {
        productId: biryani._id,
        productName: biryani.name,
        ingredients: [
          { ingredientId: rice._id, ingredientName: rice.name, quantityPerServing: 220 },
          { ingredientId: paneer._id, ingredientName: paneer.name, quantityPerServing: 120 },
          { ingredientId: box._id, ingredientName: box.name, quantityPerServing: 1 },
        ],
      },
    },
    { upsert: true }
  );

  const suppCount = await Supplier.countDocuments();
  if (suppCount === 0) {
    await Supplier.create([
      { name: 'Malwa Grain & Agro', contactPerson: 'Ramesh Patel', phone: '9826100001', category: 'Rice & Flour', paymentTerms: 'Net 7' },
      { name: 'PackRight Food Containers', contactPerson: 'Neha Verma', phone: '9826100002', category: 'Packaging', paymentTerms: 'Net 15' },
    ]);
  }

  const custCount = await Customer.countDocuments();
  if (custCount === 0) {
    await Customer.create([
      { name: 'Rohan Sharma', phone: '9827011101', area: 'Vijay Nagar', ordersCount: 4, totalSpent: 1290, loyaltyPoints: 64 },
      { name: 'Priya Nair', phone: '9827011102', area: 'Palasia', ordersCount: 1, totalSpent: 262, loyaltyPoints: 13 },
    ]);
  }

  const ordCount = await Order.countDocuments();
  if (ordCount === 0) {
    await Order.create([
      {
        orderNumber: 'CK-1001',
        source: 'Own Website',
        status: 'New',
        customerSnapshot: { name: 'Rohan Sharma', phone: '9827011101', address: '12 Scheme 54', area: 'Vijay Nagar' },
        items: [{ productId: String(biryani._id), name: biryani.name, qty: 2, price: 249, foodCost: 82 }],
        subtotal: 498,
        deliveryFee: 0,
        taxAmount: 25,
        totalAmount: 523,
        paymentMethod: 'UPI',
        paymentStatus: 'Paid',
        statusHistory: [{ status: 'New', by: 'Customer', at: new Date() }],
      },
      {
        orderNumber: 'CK-1002',
        source: 'Zomato',
        status: 'Preparing',
        customerSnapshot: { name: 'Priya Nair', phone: '9827011102', address: '8 Old Palasia', area: 'Palasia' },
        items: [{ productId: String(bowl._id), name: bowl.name, qty: 1, price: 199, foodCost: 68 }],
        subtotal: 199,
        deliveryFee: 35,
        taxAmount: 12,
        totalAmount: 246,
        paymentMethod: 'Card',
        paymentStatus: 'Paid',
        statusHistory: [
          { status: 'New', by: 'Zomato Adapter', at: new Date(Date.now() - 900000) },
          { status: 'Preparing', by: 'Head Chef Aarav', at: new Date(Date.now() - 480000) },
        ],
      },
    ]);
  }

  const expCount = await Expense.countDocuments();
  if (expCount === 0) {
    await Expense.create([
      { category: 'Packaging', title: 'Kraft Bowls & Tamper-Evident Seals', amount: 850, paymentMethod: 'UPI' },
      { category: 'Electricity', title: 'Commercial Kitchen Power Allocation', amount: 600, paymentMethod: 'Bank Transfer' },
    ]);
  }

  await Coupon.findOneAndUpdate(
    { code: 'WELCOME20' },
    {
      $setOnInsert: {
        code: 'WELCOME20',
        discountType: 'PERCENTAGE',
        discountValue: 20,
        minOrderValue: 199,
        maxDiscount: 100,
        usageLimit: 500,
        isActive: true,
      },
    },
    { upsert: true }
  );

  const integList = [
    { key: 'zomato', name: 'Zomato Partner POS' },
    { key: 'swiggy', name: 'Swiggy Marketplace POS' },
    { key: 'website', name: 'Own Website Storefront' },
    { key: 'payment_gateway', name: 'Payment Gateway (UPI/Card)' },
    { key: 'whatsapp', name: 'WhatsApp Order Alerts' },
  ];
  for (const item of integList) {
    await IntegrationConfig.findOneAndUpdate(
      { key: item.key },
      {
        $setOnInsert: {
          key: item.key,
          name: item.name,
          connected: item.key === 'website',
          apiConfigured: item.key === 'website',
          lastSyncAt: item.key === 'website' ? new Date() : null,
        },
      },
      { upsert: true }
    );
  }

  const notifCount = await Notification.countDocuments();
  if (notifCount === 0) {
    await Notification.create({
      type: 'inventory',
      severity: 'warning',
      title: 'Low Stock: Fresh Paneer',
      message: 'Fresh Paneer is at 1800g (below 2500g threshold).',
      read: false,
    });
  }

  console.log('Seed completed successfully.');
  await mongoose.disconnect();
}

seed().catch((err) => {
  console.error('Seed error:', err);
  process.exit(1);
});

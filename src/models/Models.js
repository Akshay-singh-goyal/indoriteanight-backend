const mongoose = require('mongoose');

const { Schema } = mongoose;

const getModel = (name, schema) => mongoose.models[name] || mongoose.model(name, schema);

const UserSchema = new Schema(
  {
    name: { type: String, required: true },
    email: { type: String, unique: true, sparse: true, lowercase: true },
    passwordHash: { type: String },
    pin: { type: String },
    role: {
      type: String,
      enum: ['Super Admin', 'Owner', 'Manager', 'Kitchen Manager', 'Chef', 'Delivery Staff', 'Accountant'],
      default: 'Owner',
    },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

const RoleSchema = new Schema(
  {
    name: { type: String, required: true, unique: true },
    permissions: [{ type: String }],
  },
  { timestamps: true }
);

const CategorySchema = new Schema(
  {
    name: { type: String, required: true, unique: true },
    description: { type: String, default: '' },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

const ProductSchema = new Schema(
  {
    name: { type: String, required: true },
    image: { type: String, default: '' },
    description: { type: String, default: '' },
    category: { type: String, required: true },
    subcategory: { type: String, default: '' },
    isVeg: { type: Boolean, default: true },
    price: { type: Number, required: true, min: 0 },
    originalPrice: { type: Number, default: 0 },
    prepTimeMins: { type: Number, default: 15 },
    portionSize: { type: String, default: '1 Serving' },
    sku: { type: String, default: '' },
    stockQty: { type: Number, default: 25 },
    foodCost: { type: Number, default: 0 },
    inStock: { type: Boolean, default: true },
    isCombo: { type: Boolean, default: false },
    mealSlots: { type: [String], default: ['Lunch', 'Dinner'] },
    availableDays: { type: [String], default: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] },
    startTime: { type: String, default: '00:00' },
    endTime: { type: String, default: '23:59' },
    variants: [{ name: String, priceDelta: Number }],
    addOns: [{ name: String, price: Number }],
  },
  { timestamps: true }
);

const IngredientSchema = new Schema(
  {
    name: { type: String, required: true },
    category: { type: String, default: 'Raw Materials' },
    unit: { type: String, default: 'g' },
    currentStock: { type: Number, default: 0, min: 0 },
    minStockThreshold: { type: Number, default: 0 },
    costPerUnit: { type: Number, default: 0 },
    wastageQty: { type: Number, default: 0 },
    expiryDate: { type: Date },
  },
  { timestamps: true }
);

const InventoryRecordSchema = new Schema(
  {
    ingredientId: { type: Schema.Types.ObjectId, ref: 'Ingredient' },
    ingredientName: { type: String },
    type: { type: String, enum: ['Purchase', 'Consumption', 'Wastage', 'Adjustment'], required: true },
    quantity: { type: Number, required: true },
    referenceId: { type: String, default: '' },
    note: { type: String, default: '' },
  },
  { timestamps: true }
);

const RecipeSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, unique: true },
    productName: { type: String, default: '' },
    ingredients: [
      {
        ingredientId: { type: Schema.Types.ObjectId, ref: 'Ingredient', required: true },
        ingredientName: { type: String, default: '' },
        quantityPerServing: { type: Number, required: true },
      },
    ],
  },
  { timestamps: true }
);

const SupplierSchema = new Schema(
  {
    name: { type: String, required: true },
    contactPerson: { type: String, default: '' },
    phone: { type: String, default: '' },
    category: { type: String, default: 'Raw Materials' },
    paymentTerms: { type: String, default: 'Net 7' },
  },
  { timestamps: true }
);

const PurchaseSchema = new Schema(
  {
    ingredientId: { type: Schema.Types.ObjectId, ref: 'Ingredient' },
    ingredientName: { type: String, default: '' },
    supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier' },
    supplierName: { type: String, default: '' },
    quantity: { type: Number, required: true },
    totalCost: { type: Number, required: true },
    invoiceNo: { type: String, default: '' },
  },
  { timestamps: true }
);

const CustomerSchema = new Schema(
  {
    name: { type: String, required: true },
    phone: { type: String, required: true, index: true },
    email: { type: String, default: '' },
    area: { type: String, default: '' },
    address: { type: String, default: '' },
    ordersCount: { type: Number, default: 0 },
    totalSpent: { type: Number, default: 0 },
    loyaltyPoints: { type: Number, default: 0 },
    notes: { type: String, default: '' },
    feedback: [{ rating: Number, comment: String, createdAt: { type: Date, default: Date.now } }],
  },
  { timestamps: true }
);

const OrderItemSchema = new Schema({
  productId: { type: String, default: '' },
  name: { type: String, required: true },
  qty: { type: Number, required: true, min: 1 },
  price: { type: Number, required: true, min: 0 },
  foodCost: { type: Number, default: 0 },
  variant: { type: String, default: '' },
  addOns: [{ name: String, price: Number }],
  note: { type: String, default: '' },
});

const OrderSchema = new Schema(
  {
    orderNumber: { type: String, required: true, unique: true },
    source: {
      type: String,
      enum: ['Own Website', 'Zomato', 'Swiggy', 'Manual/POS Orders'],
      default: 'Own Website',
    },
    status: {
      type: String,
      enum: [
        'New',
        'Accepted',
        'Rejected',
        'Confirmed',
        'Preparing',
        'Ready for Pickup',
        'Rider Assigned',
        'Rider Accepted',
        'Rider at Kitchen',
        'Out for Delivery',
        'Rider at Doorstep',
        'Delivered',
        'Cancelled',
        'Refunded',
      ],
      default: 'New',
    },
    priority: { type: String, enum: ['Normal', 'High'], default: 'Normal' },
    customerSnapshot: {
      name: String,
      phone: String,
      address: String,
      area: String,
    },
    items: [OrderItemSchema],
    subtotal: { type: Number, default: 0 },
    discountAmount: { type: Number, default: 0 },
    couponCode: { type: String, default: '' },
    deliveryFee: { type: Number, default: 0 },
    taxAmount: { type: Number, default: 0 },
    totalAmount: { type: Number, required: true },
    estimatedPrepMins: { type: Number, default: 18 },
    cookingInstructions: { type: String, default: '' },
    cancellationReason: { type: String, default: '' },
    paymentMethod: { type: String, default: 'UPI' },
    paymentStatus: { type: String, default: 'Pending' },
    refundStatus: { type: String, default: 'None' },
    refundAmount: { type: Number, default: 0 },
    stockDeducted: { type: Boolean, default: false },
    assignedPartnerId: {
      type: Schema.Types.ObjectId,
      ref: 'DeliveryPartner',
      default: null,
      index: true,
    },
    rider: {
      partnerId: { type: String, default: '' },
      name: { type: String, default: '' },
      phone: { type: String, default: '' },
      vehicleNumber: { type: String, default: '' },
    },
    deliveryStage: {
      type: String,
      enum: [
        'Unassigned',
        'Assigned',
        'Accepted',
        'Rejected',
        'ArrivedAtRestaurant',
        'PickedUp',
        'ReachedCustomer',
        'Delivered',
      ],
      default: 'Unassigned',
      index: true,
    },
    riderPayout: { type: Number, default: 30 },
    deliveryLogs: [
      {
        stage: { type: String, required: true },
        label: { type: String, default: '' },
        partnerId: { type: String, default: '' },
        partnerName: { type: String, default: '' },
        note: { type: String, default: '' },
        timestamp: { type: Date, default: Date.now },
      },
    ],
    delivery: {
      mode: { type: String, default: 'Self Delivery' },
      partnerName: { type: String, default: '' },
      partnerPhone: { type: String, default: '' },
      pickedUpAt: Date,
      deliveredAt: Date,
    },
    statusHistory: [
      {
        status: String,
        by: String,
        note: String,
        at: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);

const ExpenseSchema = new Schema(
  {
    category: { type: String, required: true },
    title: { type: String, required: true },
    amount: { type: Number, required: true },
    paymentMethod: { type: String, default: 'UPI' },
    notes: { type: String, default: '' },
  },
  { timestamps: true }
);

const PaymentSchema = new Schema(
  {
    orderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    orderNumber: String,
    method: String,
    amount: Number,
    status: String,
  },
  { timestamps: true }
);

const RefundSchema = new Schema(
  {
    orderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    orderNumber: String,
    amount: Number,
    reason: String,
    status: { type: String, default: 'Processed' },
  },
  { timestamps: true }
);

const EmployeeSchema = new Schema(
  {
    name: { type: String, required: true },
    email: { type: String, default: '' },
    phone: { type: String, default: '' },
    role: { type: String, default: 'Chef' },
    shift: { type: String, default: 'Evening' },
    salaryMonthly: { type: Number, default: 15000 },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

const AttendanceSchema = new Schema(
  {
    employeeId: { type: Schema.Types.ObjectId, ref: 'Employee' },
    employeeName: String,
    date: { type: String, required: true },
    status: { type: String, default: 'Present' },
  },
  { timestamps: true }
);

const CouponSchema = new Schema(
  {
    code: { type: String, required: true, unique: true, uppercase: true },
    discountType: { type: String, enum: ['PERCENTAGE', 'FLAT', 'BOGO', 'COMBO'], default: 'PERCENTAGE' },
    discountValue: { type: Number, required: true },
    minOrderValue: { type: Number, default: 0 },
    maxDiscount: { type: Number, default: 500 },
    firstOrderOnly: { type: Boolean, default: false },
    usageLimit: { type: Number, default: 1000 },
    usedCount: { type: Number, default: 0 },
    expiryDate: Date,
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

const NotificationSchema = new Schema(
  {
    type: { type: String, default: 'order' },
    severity: { type: String, enum: ['info', 'warning', 'error'], default: 'info' },
    title: { type: String, required: true },
    message: { type: String, required: true },
    read: { type: Boolean, default: false },
  },
  { timestamps: true }
);

const ActivityLogSchema = new Schema(
  {
    actor: String,
    role: String,
    action: String,
    details: String,
  },
  { timestamps: true }
);

const IntegrationConfigSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    connected: { type: Boolean, default: false },
    apiConfigured: { type: Boolean, default: false },
    lastSyncAt: Date,
    lastError: { type: String, default: '' },
  },
  { timestamps: true }
);

const KitchenSettingsSchema = new Schema(
  {
    singletonKey: { type: String, default: 'MAIN_KITCHEN', unique: true },
    businessName: { type: String, default: 'Cloud Kitchen Operations' },
    city: { type: String, default: 'Indore' },
    address: { type: String, default: 'Plot 14, Food Hub Zone, Indore' },
    phone: { type: String, default: '+91 98260 00000' },
    fssaiNumber: { type: String, default: '21426000001234' },
    gstNumber: { type: String, default: '23AABCC1234D1Z5' },
    bankDetails: { type: String, default: 'HDFC A/C •••• 4821 • UPI: kitchen@hdfcbank' },
    invoicePrefix: { type: String, default: 'INV-CK' },
    operatingHoursText: { type: String, default: '10:30 AM – 11:30 PM' },
    isOpen: { type: Boolean, default: true },
    temporaryPause: { type: Boolean, default: false },
    freeDeliveryThreshold: { type: Number, default: 199 },
    deliveryFee: { type: Number, default: 35 },
    taxPercentage: { type: Number, default: 5 },
    platformCommissionPct: { type: Number, default: 18 },
    nightOps: {
      enabled: { type: Boolean, default: true },
      autoCloseEnabled: { type: Boolean, default: false },
      startTime: { type: String, default: '20:00' },
      endTime: { type: String, default: '05:00' },
      rushHourBufferMins: { type: Number, default: 10 },
      staffNotes: { type: String, default: 'Night Kitchen Lead + 2 Line Chefs + 2 Riders' },
    },
  },
  { timestamps: true }
);

module.exports = {
  User: getModel('User', UserSchema),
  Role: getModel('Role', RoleSchema),
  Category: getModel('Category', CategorySchema),
  Product: getModel('Product', ProductSchema),
  Ingredient: getModel('Ingredient', IngredientSchema),
  InventoryRecord: getModel('InventoryRecord', InventoryRecordSchema),
  Recipe: getModel('Recipe', RecipeSchema),
  Supplier: getModel('Supplier', SupplierSchema),
  Purchase: getModel('Purchase', PurchaseSchema),
  Customer: getModel('Customer', CustomerSchema),
  Order: getModel('Order', OrderSchema),
  Expense: getModel('Expense', ExpenseSchema),
  Payment: getModel('Payment', PaymentSchema),
  Refund: getModel('Refund', RefundSchema),
  Employee: getModel('Employee', EmployeeSchema),
  Attendance: getModel('Attendance', AttendanceSchema),
  Coupon: getModel('Coupon', CouponSchema),
  Notification: getModel('Notification', NotificationSchema),
  ActivityLog: getModel('ActivityLog', ActivityLogSchema),
  IntegrationConfig: getModel('IntegrationConfig', IntegrationConfigSchema),
  KitchenSettings: getModel('KitchenSettings', KitchenSettingsSchema),
};
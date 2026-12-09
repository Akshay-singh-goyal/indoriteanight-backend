const mongoose = require('mongoose');

const { Schema } = mongoose;

const getModel = (name, schema) => mongoose.models[name] || mongoose.model(name, schema);

const UserSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, unique: true, sparse: true, lowercase: true, trim: true },
    passwordHash: { type: String },
    pin: { type: String },
    role: {
      type: String,
      enum: [
        'Super Admin',
        'Owner',
        'Manager',
        'Kitchen Manager',
        'Chef',
        'Delivery Staff',
        'Accountant',
      ],
      default: 'Owner',
    },
    permissions: { type: [String], default: [] },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

const RoleSchema = new Schema(
  {
    name: { type: String, required: true, unique: true, trim: true },
    permissions: { type: [String], default: [] },
  },
  { timestamps: true }
);

const CategorySchema = new Schema(
  {
    name: { type: String, required: true, unique: true, trim: true },
    description: { type: String, default: '' },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

const ProductSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    image: { type: String, default: '' },
    description: { type: String, default: '' },
    category: { type: String, required: true, trim: true },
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
    name: { type: String, required: true, trim: true },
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
    ingredientName: { type: String, default: '' },
    type: {
      type: String,
      enum: ['Purchase', 'Consumption', 'Wastage', 'Adjustment'],
      required: true,
    },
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
    name: { type: String, required: true, trim: true },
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
    name: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true, index: true },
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

const DeliveryPartnerSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true, index: true },
    vehicleNumber: { type: String, default: '' },
    vehicleType: { type: String, default: 'Bike' },
    status: {
      type: String,
      enum: ['Available', 'Busy', 'Offline'],
      default: 'Available',
    },
    isActive: { type: Boolean, default: true },
    currentOrderId: { type: Schema.Types.ObjectId, ref: 'Order', default: null },
    totalDeliveries: { type: Number, default: 0 },
    totalEarnings: { type: Number, default: 0 },
  },
  { timestamps: true }
);

const OrderItemSchema = new Schema(
  {
    productId: { type: String, default: '' },
    name: { type: String, required: true, trim: true },
    qty: { type: Number, required: true, min: 1 },
    price: { type: Number, required: true, min: 0 },
    foodCost: { type: Number, default: 0 },
    variant: { type: String, default: '' },
    addOns: [{ name: String, price: Number }],
    note: { type: String, default: '' },
    notes: { type: String, default: '' },
  },
  { _id: false }
);

const StatusHistorySchema = new Schema(
  {
    status: { type: String, required: true },
    by: { type: String, default: 'System' },
    note: { type: String, default: '' },
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const OrderSchema = new Schema(
  {
    orderNumber: { type: String, required: true, unique: true, index: true },
    source: {
      type: String,
      enum: ['Own Website', 'Zomato', 'Swiggy', 'Manual/POS Orders'],
      default: 'Own Website',
    },
    status: {
      type: String,
      enum: [
        'New',
        'Placed',
        'Scheduled',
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
      default: 'Placed',
      index: true,
    },
    priority: { type: String, enum: ['Normal', 'High'], default: 'Normal' },
    customerPhone: { type: String, required: true, trim: true, index: true },
    customerSnapshot: {
      name: { type: String, required: true, trim: true },
      phone: { type: String, required: true, trim: true },
      address: { type: String, required: true, trim: true },
      area: { type: String, default: 'Indore', trim: true },
    },
    items: { type: [OrderItemSchema], default: [] },
    subtotal: { type: Number, default: 0 },
    discount: { type: Number, default: 0 },
    discountAmount: { type: Number, default: 0 },
    couponCode: { type: String, default: '' },
    deliveryFee: { type: Number, default: 0 },
    taxAmount: { type: Number, default: 0 },
    tipAmount: { type: Number, default: 0, min: 0 },
    totalAmount: { type: Number, required: true, min: 0 },

    // Scheduling & Auto-cancel fields
    isScheduled: { type: Boolean, default: false, index: true },
    scheduledFor: { type: Date, default: null, index: true },
    autoCancelIfNotAccepted: { type: Boolean, default: true },
    autoCancelAfterMins: { type: Number, default: 10 },
    autoCancelAt: { type: Date, default: null, index: true },
    autoCancelled: { type: Boolean, default: false, index: true },
    autoCancelReason: { type: String, default: '' },

    // ETA & Prep fields
    estimatedPrepMins: { type: Number, default: 18 },
    etaMins: { type: Number, default: 30 },
    estimatedDeliveryAt: { type: Date, default: null },

    cookingInstructions: { type: String, default: '' },
    cancellationReason: { type: String, default: '' },
    cancelledBy: {
      type: String,
      enum: ['', 'Customer', 'Admin', 'System'],
      default: '',
    },
    cancelledAt: { type: Date, default: null },
    paymentMethod: { type: String, default: 'COD' },
    paymentStatus: { type: String, default: 'Pending' },
    paymentMeta: { type: Schema.Types.Mixed, default: {} },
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
    deliveryLogs: { type: [Schema.Types.Mixed], default: [] },
    delivery: {
      mode: { type: String, default: 'Self Delivery' },
      partnerId: { type: String, default: '' },
      partnerName: { type: String, default: '' },
      partnerPhone: { type: String, default: '' },
      vehicleNumber: { type: String, default: '' },
      dispatchedAt: { type: Date, default: null },
      pickedUpAt: { type: Date, default: null },
      deliveredAt: { type: Date, default: null },
    },
    statusHistory: { type: [StatusHistorySchema], default: [] },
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
    orderNumber: { type: String, default: '' },
    method: { type: String, default: 'UPI' },
    amount: { type: Number, default: 0 },
    status: { type: String, default: 'Pending' },
    referenceId: { type: String, default: '' },
  },
  { timestamps: true }
);

const RefundSchema = new Schema(
  {
    orderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    orderNumber: { type: String, default: '' },
    amount: { type: Number, default: 0 },
    reason: { type: String, default: '' },
    status: { type: String, default: 'Processed' },
  },
  { timestamps: true }
);

const EmployeeSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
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
    employeeName: { type: String, default: '' },
    date: { type: String, required: true },
    status: { type: String, default: 'Present' },
  },
  { timestamps: true }
);

const CouponItemRuleSchema = new Schema(
  {
    productId: { type: String, default: '', trim: true },
    sku: { type: String, default: '', trim: true, uppercase: true },
    productName: { type: String, default: '', trim: true },
    discountType: {
      type: String,
      enum: ['FLAT', 'PERCENTAGE'],
      default: 'FLAT',
    },
    discountValue: { type: Number, default: 0, min: 0 },
  },
  { _id: false }
);

const CouponSchema = new Schema(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    discountType: {
      type: String,
      enum: ['PERCENTAGE', 'FLAT', 'ITEM_WISE', 'BOGO', 'COMBO'],
      default: 'PERCENTAGE',
    },
    discountValue: { type: Number, default: 0, min: 0 },
    applyPerUnit: { type: Boolean, default: true },
    itemRules: { type: [CouponItemRuleSchema], default: [] },
    minOrderValue: { type: Number, default: 0, min: 0 },
    maxDiscount: { type: Number, default: 0, min: 0 },
    firstOrderOnly: { type: Boolean, default: false },
    oneTimePerUser: { type: Boolean, default: true },
    perUserLimit: { type: Number, default: 1, min: 1 },
    usageLimit: { type: Number, default: 100, min: 1 },
    usedCount: { type: Number, default: 0, min: 0 },
    usedByPhones: { type: [String], default: [] },
    expiryDate: { type: Date, default: null },
    isActive: { type: Boolean, default: true },
    termsAndConditions: { type: String, default: '' },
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
    actor: { type: String, default: '' },
    role: { type: String, default: '' },
    action: { type: String, default: '' },
    details: { type: String, default: '' },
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
    businessName: { type: String, default: 'Indori Tea Night' },
    storeName: { type: String, default: 'Indori Tea Night' },
    city: { type: String, default: 'Indore' },
    address: { type: String, default: 'Plot 14, Food Hub Zone, Indore' },
    phone: { type: String, default: '+91 98260 00000' },
    supportWhatsApp: { type: String, default: '' },
    upiId: { type: String, default: '' },
    instagramUrl: { type: String, default: '' },
    whatsappUrl: { type: String, default: '' },
    websiteUrl: { type: String, default: '' },
    fssaiNumber: { type: String, default: '21426000001234' },
    gstNumber: { type: String, default: '23AABCC1234D1Z5' },
    bankDetails: { type: String, default: 'HDFC A/C •••• 4821 • UPI: kitchen@hdfcbank' },
    invoicePrefix: { type: String, default: 'INV-CK' },
    openingTime: { type: String, default: '22:30' },
    closingTime: { type: String, default: '03:30' },
    scheduleLeadMins: { type: Number, default: 30, min: 5, max: 180 },
    defaultEtaMins: { type: Number, default: 30, min: 5, max: 180 },
    operatingHoursText: { type: String, default: '10:30 PM – 03:30 AM' },
    isKitchenOpen: { type: Boolean, default: true },
    isOpen: { type: Boolean, default: true },
    isClosed: { type: Boolean, default: false },
    temporaryPause: { type: Boolean, default: false },
    pauseReason: { type: String, default: '' },
    closedMessage: {
      type: String,
      default: 'Kitchen is currently closed. You can schedule an order for opening hours.',
    },
    freeDeliveryThreshold: { type: Number, default: 199 },
    deliveryFee: { type: Number, default: 35 },
    taxPercentage: { type: Number, default: 5 },
    platformCommissionPct: { type: Number, default: 18 },
    nightOps: {
      enabled: { type: Boolean, default: true },
      autoCloseEnabled: { type: Boolean, default: false },
      startTime: { type: String, default: '22:30' },
      endTime: { type: String, default: '03:30' },
      rushHourBufferMins: { type: Number, default: 10 },
      staffNotes: { type: String, default: 'Night Kitchen Lead + 2 Line Chefs + 2 Riders' },
    },
  },
  { timestamps: true }
);

const UserModel = getModel('User', UserSchema);
const RoleModel = getModel('Role', RoleSchema);
const CategoryModel = getModel('Category', CategorySchema);
const ProductModel = getModel('Product', ProductSchema);
const IngredientModel = getModel('Ingredient', IngredientSchema);
const InventoryRecordModel = getModel('InventoryRecord', InventoryRecordSchema);
const RecipeModel = getModel('Recipe', RecipeSchema);
const SupplierModel = getModel('Supplier', SupplierSchema);
const PurchaseModel = getModel('Purchase', PurchaseSchema);
const CustomerModel = getModel('Customer', CustomerSchema);
const DeliveryPartnerModel = getModel('DeliveryPartner', DeliveryPartnerSchema);
const OrderModel = getModel('Order', OrderSchema);
const ExpenseModel = getModel('Expense', ExpenseSchema);
const PaymentModel = getModel('Payment', PaymentSchema);
const RefundModel = getModel('Refund', RefundSchema);
const EmployeeModel = getModel('Employee', EmployeeSchema);
const AttendanceModel = getModel('Attendance', AttendanceSchema);
const CouponModel = getModel('Coupon', CouponSchema);
const NotificationModel = getModel('Notification', NotificationSchema);
const ActivityLogModel = getModel('ActivityLog', ActivityLogSchema);
const IntegrationConfigModel = getModel('IntegrationConfig', IntegrationConfigSchema);
const KitchenSettingsModel = getModel('KitchenSettings', KitchenSettingsSchema);

module.exports = {
  User: UserModel,
  Role: RoleModel,
  Category: CategoryModel,
  Product: ProductModel,
  Ingredient: IngredientModel,
  InventoryRecord: InventoryRecordModel,
  Recipe: RecipeModel,
  Supplier: SupplierModel,
  Purchase: PurchaseModel,
  Customer: CustomerModel,
  DeliveryPartner: DeliveryPartnerModel,
  Order: OrderModel,
  Expense: ExpenseModel,
  Payment: PaymentModel,
  Refund: RefundModel,
  Employee: EmployeeModel,
  Attendance: AttendanceModel,
  Coupon: CouponModel,
  Notification: NotificationModel,
  ActivityLog: ActivityLogModel,
  IntegrationConfig: IntegrationConfigModel,
  KitchenSettings: KitchenSettingsModel,
  StoreSettings: KitchenSettingsModel,
};
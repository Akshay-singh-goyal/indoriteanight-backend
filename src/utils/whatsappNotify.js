// backend/utils/whatsappNotify.js
function normalizeIndianPhone(phone = '') {
  const digits = String(phone).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

async function sendWhatsAppMessage({ toPhone, message }) {
  const recipient = normalizeIndianPhone(toPhone);
  if (!recipient || !message) return { sent: false, whatsappUrl: '' };

  const encodedText = encodeURIComponent(message);
  const whatsappUrl = `https://wa.me/${recipient}?text=${encodedText}`;

  // Optional: Meta WhatsApp Cloud API integration if configured in .env
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;

  if (token && phoneNumberId) {
    try {
      const resp = await fetch(
        `https://graph.facebook.com/v20.0/${phoneNumberId}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            to: recipient,
            type: 'text',
            text: { body: message },
          }),
        }
      );
      if (resp.ok) {
        return { sent: true, whatsappUrl };
      }
    } catch (_) {
      // Fallback to deep link below
    }
  }

  return { sent: false, whatsappUrl };
}

function buildOrderPlacedMessage(order) {
  const itemsText = (order.items || [])
    .map((i) => `• ${i.name} x${i.qty} (₹${Number(i.price || 0) * Number(i.qty || 1)})`)
    .join('\n');

  return [
    `🍽️ *Order Placed!*`,
    `Order ID: *${order.orderNumber}*`,
    `Status: *${order.status || 'Pending'}* (Waiting for kitchen to accept)`,
    ``,
    `*Items:*`,
    itemsText,
    ``,
    `Total Amount: *₹${order.totalAmount}* (${order.paymentMethod || 'UPI'})`,
    `Address: ${order.customer?.address || ''}`,
  ].join('\n');
}

function buildRiderAssignedMessage(order) {
  const rider = order.deliveryPartner || order.rider || {};
  return [
    `🛵 *Delivery Partner Assigned!*`,
    `Order ID: *${order.orderNumber}*`,
    `Rider Name: *${rider.name || 'Assigned Partner'}*`,
    `Rider Phone: *${rider.phone || 'Not shared'}*`,
    rider.vehicleNumber ? `Vehicle: *${rider.vehicleNumber}*` : '',
    `Status: *${order.status}*`,
  ]
    .filter(Boolean)
    .join('\n');
}

module.exports = {
  sendWhatsAppMessage,
  buildOrderPlacedMessage,
  buildRiderAssignedMessage,
};
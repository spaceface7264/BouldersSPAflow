// trybe-orders.js
// Server-side order submission to Trybe (Orders API) for the join.boulders.dk Worker.
// Docs: Trybe Help Center > Brand Guides > "Trybe Pixel and Orders API".
//
// Requires a Worker secret: TRYBE_ORDERS_API_KEY (the sk_ key from Trybe > Integrations).
// Never send that key to the browser and never log it.
//
// Usage (inside a route that has already verified the order as PAID in BRP):
//
//   import { sendTrybeOrder, readTrybeVid } from './trybe-orders.js';
//
//   const vid = body.trybeVid || readTrybeVid(request);
//   ctx.waitUntil(sendTrybeOrder(env, {
//     orderId: brpOrder.id,          // BRP order id, as a stable unique string
//     value: amountChargedInDkk,     // from BRP, never from the client
//     vid,
//     orderTime: brpOrder.created,   // optional ISO 8601
//     items: [{ productId, productName, quantity, price }], // optional
//   }));
//
// sendTrybeOrder never throws. It must never block or break checkout.

const TRYBE_ORDERS_URL = 'https://jointrybe.com/attribution/v1/orders';
const TRYBE_STORE_ID = '748d9f0f-01dc-457e-a3c4-41a6bc4ee894';
const REQUEST_TIMEOUT_MS = 5000;
const MAX_RETRY_WAIT_MS = 5000;

/**
 * Read the Trybe visitor id from the first-party pixel cookie.
 * Returns null when the visitor has no Trybe cookie (no consent, or no pixel load).
 */
export function readTrybeVid(request, storeId = TRYBE_STORE_ID) {
  const header = request.headers.get('Cookie') || '';
  const cookies = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    cookies[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  const raw = cookies['ugc_vid_' + storeId] || cookies['ugc_vid'] || '';
  return cleanVid(safeDecode(raw));
}

/**
 * Submit one paid order to Trybe.
 * Resolves to { sent: boolean, reason?: string, status?: number, duplicate?: boolean }.
 */
export async function sendTrybeOrder(env, order) {
  const apiKey = env && env.TRYBE_ORDERS_API_KEY;
  if (!apiKey) return skipped('missing_api_key');

  const vid = cleanVid(order && order.vid);
  if (!vid) return skipped('no_vid'); // no consent or not a Trybe visitor: nothing to attribute

  const orderId = order.orderId == null ? '' : String(order.orderId).trim();
  if (!orderId) return skipped('missing_order_id');

  const value = roundMoney(order.value);
  if (!(value > 0)) return skipped('zero_value'); // Trybe rejects 0 (free trial, first month free)

  const payload = {
    apiKey,
    orderId,
    value,
    currency: String(order.currency || 'DKK').toUpperCase(),
    vid,
  };
  if (order.orderTime) payload.orderTime = order.orderTime;
  if (order.email) payload.email = order.email; // only pass if you have decided to share it
  if (Array.isArray(order.items) && order.items.length) {
    payload.items = order.items.map((item) => ({
      productId: String(item.productId),
      productName: item.productName,
      quantity: Number(item.quantity) || 1,
      price: roundMoney(item.price),
    }));
  }

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(TRYBE_ORDERS_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      if (res.ok) return { sent: true, status: res.status };
      if (res.status === 409) return { sent: true, status: 409, duplicate: true };

      const retryable = res.status === 429 || res.status >= 500;
      if (retryable && attempt === 1) {
        const retryAfter = Number(res.headers.get('Retry-After')) * 1000;
        await sleep(Math.min(retryAfter > 0 ? retryAfter : 1000, MAX_RETRY_WAIT_MS));
        continue; // safe: a repeated orderId comes back as 409, not a second order
      }

      console.warn('[trybe] order rejected', { orderId, status: res.status });
      return { sent: false, reason: 'http_' + res.status, status: res.status };
    } catch (err) {
      if (attempt === 1) {
        await sleep(1000);
        continue;
      }
      console.warn('[trybe] order request failed', { orderId, error: String(err && err.name) });
      return skipped('network_error');
    }
  }
  return skipped('network_error');
}

function skipped(reason) {
  return { sent: false, reason };
}

function cleanVid(value) {
  if (typeof value !== 'string') return null;
  const vid = value.trim();
  return /^[A-Za-z0-9._-]{8,200}$/.test(vid) ? vid : null;
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch (e) {
    return value;
  }
}

function roundMoney(value) {
  return Math.round(Number(value) * 100) / 100;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

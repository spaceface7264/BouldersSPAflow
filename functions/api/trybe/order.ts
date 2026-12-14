// Cloudflare Pages Function: forward a PAID order to Trybe (Orders API).
//
// The browser sends { orderId, trybeVid } plus the customer's Bearer token
// right after a confirmed purchase. We do NOT trust the browser's order data:
// this function fetches the order from BRP with that token and forwards only
// what BRP says (amount, items). A fake call cannot invent a paid order.
//
// Privacy: no email is ever sent to Trybe. The visitor id comes from the
// request body (Trybe pixel JS) or the first-party ugc_vid cookie.
//
// IMPORTANT: non-blocking. The Trybe submission runs in waitUntil, and
// failures here must NEVER affect checkout. The client fires this with
// keepalive and ignores the response.

import { validateOrigin, corsHeaders, jsonResponse } from '../../_shared/cors';
import { sendTrybeOrder, readTrybeVid } from '../../_shared/trybe-orders.js';
import type { TrybeOrderItem } from '../../_shared/trybe-orders.js';

const BRP_ORDER_URL = (orderId: string) => `https://api-join.boulders.dk/api/orders/${encodeURIComponent(orderId)}`;

interface Env {
  TRYBE_ORDERS_API_KEY?: string;
}

interface OrderPayload {
  orderId?: number | string;
  trybeVid?: string | null;
}

// BRP amounts are in øre (CurrencyOut). Mirrors toKr in ../sales/log.ts.
function toKr(currencyOut: any): number | null {
  if (currencyOut == null) return null;
  if (typeof currencyOut === 'number') return Math.round(currencyOut) / 100;
  if (typeof currencyOut === 'object') {
    if (typeof currencyOut.amount === 'number') return Math.round(currencyOut.amount) / 100;
    const nested = currencyOut.value ?? currencyOut.discount;
    if (nested != null) return toKr(nested);
  }
  return null;
}

// Same item groups as extractItems in ../sales/log.ts, mapped to Trybe's shape.
function extractTrybeItems(order: any): TrybeOrderItem[] {
  const groups = ['subscriptionItems', 'valueCardItems', 'articleItems', 'entryItems'];
  const out: TrybeOrderItem[] = [];
  for (const key of groups) {
    for (const item of order?.[key] || []) {
      const product = item?.product || {};
      const productId = product.id ?? item?.id;
      if (productId == null) continue;
      out.push({
        productId: String(productId),
        productName: product.name != null ? String(product.name).slice(0, 200) : null,
        quantity: Number.isInteger(item?.quantity) && item.quantity > 0 ? item.quantity : 1,
        price: toKr(item?.price?.amount ?? item?.price),
      });
    }
  }
  return out;
}

export async function onRequest(context: {
  request: Request;
  env: Env;
  waitUntil(promise: Promise<unknown>): void;
}): Promise<Response> {
  const { request, env } = context;
  const requestOrigin = request.headers.get('Origin');
  const origin = validateOrigin(requestOrigin);

  if (requestOrigin && !origin) {
    return jsonResponse({ error: 'Origin not allowed' }, 403, null);
  }
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405, origin);
  }

  const authHeader = request.headers.get('Authorization');
  if (!authHeader || !authHeader.toLowerCase().startsWith('bearer ')) {
    return jsonResponse({ error: 'Unauthorized' }, 401, origin);
  }

  let body: OrderPayload;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON' }, 400, origin);
  }

  const orderId = String(body.orderId ?? '').trim();
  if (!orderId || !/^\d+$/.test(orderId)) {
    return jsonResponse({ error: 'orderId required (numeric)' }, 400, origin);
  }

  // Verify against BRP with the customer's own token. Amount and items come
  // from this response, never from the client.
  let order: any;
  try {
    const res = await fetch(BRP_ORDER_URL(orderId), {
      headers: {
        'Authorization': authHeader,
        'Accept': 'application/json',
        'Accept-Language': 'da-DK',
      },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      console.warn(`[Trybe] BRP order lookup ${res.status} for order ${orderId}`);
      return jsonResponse({ ok: false, reason: 'order-not-verified' }, 200, origin);
    }
    order = await res.json();
  } catch (err: any) {
    console.error('[Trybe] BRP lookup failed:', err?.name, err?.message);
    return jsonResponse({ ok: false, reason: 'order-lookup-failed' }, 200, origin);
  }

  // Same paid rule as ../sales/log.ts.
  const statusId = Number.isInteger(order?.orderStatus?.id) ? order.orderStatus.id : null;
  const statusName = order?.orderStatus?.name ?? order?.status;
  const leftToPay = toKr(order?.leftToPay ?? order?.price?.leftToPay);
  const paid = statusName === 'Betalet' || statusId === 2 || leftToPay === 0;
  if (!paid) {
    return jsonResponse({ ok: false, reason: 'not-paid' }, 200, origin);
  }

  const trybeVid = typeof body.trybeVid === 'string' ? body.trybeVid : null;
  const vid = trybeVid || readTrybeVid(request);
  const orderTime =
    typeof order?.createdAt === 'string' ? order.createdAt
    : typeof order?.created === 'string' ? order.created
    : undefined;

  context.waitUntil(
    sendTrybeOrder(env, {
      orderId,
      value: toKr(order?.price?.amount ?? order?.price) ?? 0,
      vid,
      orderTime,
      items: extractTrybeItems(order),
    }).then((result) => {
      console.log(`[Trybe] order ${orderId}:`, JSON.stringify(result));
    }),
  );

  return jsonResponse({ ok: true, queued: true }, 200, origin);
}

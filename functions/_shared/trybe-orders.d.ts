// Hand-written declarations for trybe-orders.js — the module stays plain JS
// (tsconfig has no allowJs) so it can be dropped in verbatim from Trybe's docs.

export interface TrybeOrderItem {
  productId: string | number;
  productName?: string | null;
  quantity?: number | null;
  price?: number | null;
}

export interface TrybeOrderInput {
  orderId: string | number;
  value: number;
  vid: string | null;
  currency?: string;
  orderTime?: string;
  email?: string;
  items?: TrybeOrderItem[];
}

export interface TrybeSendResult {
  sent: boolean;
  reason?: string;
  status?: number;
  duplicate?: boolean;
}

export function readTrybeVid(request: Request, storeId?: string): string | null;

export function sendTrybeOrder(
  env: { TRYBE_ORDERS_API_KEY?: string },
  order: TrybeOrderInput,
): Promise<TrybeSendResult>;

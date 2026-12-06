import { riderChatOpen } from '../src/orders/order-chat.controller';

describe('Rider chat window', () => {
  const now = Date.parse('2026-12-06T12:00:00Z');
  it('is open while the delivery is running', () => {
    for (const status of ['RIDER_ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY']) expect(riderChatOpen({ status, updatedAt: new Date(0) }, now)).toBe(true);
  });
  it('stays open for two hours after delivery, then closes', () => {
    expect(riderChatOpen({ status: 'DELIVERED', updatedAt: new Date(now - 30 * 60_000) }, now)).toBe(true);
    expect(riderChatOpen({ status: 'DELIVERED', updatedAt: new Date(now - 3 * 60 * 60_000) }, now)).toBe(false);
  });
  it('is closed before a rider is involved or after cancellation', () => {
    expect(riderChatOpen({ status: 'PRINTING', updatedAt: new Date(now) }, now)).toBe(false);
    expect(riderChatOpen({ status: 'CANCELLED', updatedAt: new Date(now) }, now)).toBe(false);
  });
});

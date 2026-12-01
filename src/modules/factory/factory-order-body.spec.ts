import { describe, expect, it } from 'vitest';
import { EstimateSchema, OrderSchema } from './dto/factory.dto.js';

const F = '11111111-1111-4111-8111-111111111111';
const P = '22222222-2222-4222-8222-222222222222';
const M = '33333333-3333-4333-8333-333333333333';
// what the app's New factory order sheet sends (commands.ts → POST /factory-orders)
const fromApp = { factoryId: F, type: 1, productId: P, qty: 74, rate: 7278, placed: '2026-11-30', expected: '', advance: 7447, method: 'Cash', materials: [{ productId: M, given: 5 }], custom: {}, estimateId: 'EST-101' };

describe('factory order body as the app sends it', () => {
  it('takes the numbered type (1 / 2) and the estimate number', () => {
    const o = OrderSchema.parse(fromApp);
    expect(o.type).toBe('material_supplied');
    expect(o.estimateId).toBe('EST-101');
    expect(o.expected).toBeUndefined();
    expect(OrderSchema.parse({ ...fromApp, type: 2, materials: [] }).type).toBe('direct');
    expect(OrderSchema.parse({ ...fromApp, type: 'direct', materials: [], estimateId: undefined }).type).toBe('direct');
  });

  it('still refuses an unknown type and materials on a direct order', () => {
    expect(OrderSchema.safeParse({ ...fromApp, type: 3 }).success).toBe(false);
    expect(OrderSchema.safeParse({ ...fromApp, type: 2 }).success).toBe(false);
  });

  it('estimates take the numbered type too', () => {
    const e = EstimateSchema.parse({ date: '2026-11-30', factoryId: F, type: 1, productId: P, qty: 10, rate: 5, materials: [{ productId: M, qty: 2 }] });
    expect(e.type).toBe('material_supplied');
  });
});

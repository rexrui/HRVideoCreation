/**
 * MerchantContextPort（数据契约 §9.5；实现 ConstantMerchantContext）。
 * 同步常量演示商家；不继承原型 localStorage 口径，P1 不做切换 UI。
 */
import type { MerchantInfo } from '../model/project';

export const DEMO_MERCHANT: MerchantInfo = {
  id: 'demo',
  name: '演示商家',
} as const;

export interface MerchantContextPort {
  getMerchant(): MerchantInfo;
}

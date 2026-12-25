import { describe, it, expect } from 'vitest';
import { SUPPLIER_CATEGORY } from '@/utils/dicts';
import router from '@/router';

describe('v1.1 移动端路由与供应商字典回归校验', () => {
  it('SUPPLIER_CATEGORY 包含同行/庄家与海外代理', () => {
    expect(SUPPLIER_CATEGORY.co_loader).toBe('同行/庄家');
    expect(SUPPLIER_CATEGORY.overseas_agent).toBe('海外代理');
  });

  it('路由表已注册 /m/oauth-callback 与移动端三大核心页面', () => {
    const allPaths = router.getRoutes().map((r) => r.path);
    expect(allPaths).toContain('/m/oauth-callback');
    expect(allPaths).toContain('/m/approvals');
    expect(allPaths).toContain('/m/reports');
    expect(allPaths).toContain('/m/alerts');
  });
});

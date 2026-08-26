module.exports = {
  code: 'customs_mock',
  name: '报关接口（模拟）',
  
  // 提交报关申报
  async send(payload) {
    const { orderId, declNo, hsCode, cargoDesc, cargoWeight } = payload;
    // 模拟 2s 延迟
    await new Promise(r => setTimeout(r, 2000));
    return {
      ok: true,
      customsNo: `CN${Date.now()}`,   // 海关编号
      status: 'submitted',
      message: '申报已提交（模拟）',
    };
  },

  // 查询申报状态
  async query(payload) {
    const { customsNo } = payload;
    return {
      customsNo,
      status: 'approved',           // submitted | approved | rejected
      approvedAt: new Date().toISOString(),
      message: '已放行（模拟）',
    };
  },
};

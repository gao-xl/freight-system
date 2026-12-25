// 业务字典与状态映射
export const ORDER_STATUS = {
  draft: { text: '草稿', type: 'info' },
  confirmed: { text: '已确认', type: 'primary' },
  in_progress: { text: '进行中', type: 'warning' },
  completed: { text: '已完成', type: 'success' },
  cancelled: { text: '已取消', type: 'danger' },
};
export const ORDER_TYPE = { import: '进口', export: '出口', transit: '中转' };
export const MODE = { sea: '海运', air: '空运', land: '陆运', rail: '铁路' };
export const SERVICE_TYPE = { fcl: '整箱', lcl: '拼箱', charter: '包船', express: '快件' };

export const BOOKING_STATUS = {
  new: { text: '新订舱', type: 'info' },
  confirmed: { text: '已确认', type: 'primary' },
  loading: { text: '装船中', type: 'warning' },
  shipped: { text: '已出运', type: 'success' },
  cancelled: { text: '已取消', type: 'danger' },
};
export const CUSTOMS_STATUS = {
  prepared: { text: '制作中', type: 'info' },
  submitted: { text: '已申报', type: 'primary' },
  inspecting: { text: '查验中', type: 'warning' },
  released: { text: '已放行', type: 'success' },
  rejected: { text: '退单', type: 'danger' },
  closed: { text: '已结关', type: 'success' },
};
export const DOC_STATUS = {
  draft: { text: '草稿', type: 'info' },
  issued: { text: '已签发', type: 'primary' },
  sent: { text: '已寄送', type: 'warning' },
  received: { text: '已收妥', type: 'success' },
  archived: { text: '已归档', type: 'info' },
};
export const DOC_TYPE = {
  bl: '海运提单',
  packing_list: '装箱单',
  invoice: '商业发票',
  certificate_of_origin: '原产地证',
  insurance: '保险单',
  other: '其他',
};
// 单证状态机流转（与后端 DOC_FLOW 对应）
export const DOC_FLOW = {
  draft: ['issued', 'archived'],
  issued: ['sent', 'archived'],
  sent: ['received', 'archived'],
  received: ['archived'],
  archived: [],
};
export const TRACK_STAGE = {
  booked: '已订舱',
  picked_up: '已提货',
  received: '已收货',
  loaded: '已装船',
  in_transit: '运输中',
  arrived: '已到港',
  cleared: '已清关',
  delivered: '已送达',
};
export const FIN_DIRECTION = {
  receivable: { text: '应收', type: 'danger' },
  payable: { text: '应付', type: 'success' },
};
export const FIN_CATEGORY = {
  commission: '佣金/返佣',
  ocean_freight: '海运运费',
  air_freight: '空运运费',
  local_charge: '本地操作费',
  customs_fee: '报关/关税',
  document_fee: '单证费',
  warehouse_fee: '仓储费',
  transport_fee: '运输费',
  port_fee: '港口码头',
  other: '其他',
};
export const TRANSPORT_SCOPE = { domestic: '国内', international: '国际' };
export const FIN_STATUS = {
  unpaid: { text: '未收/付', type: 'danger' },
  partial: { text: '部分', type: 'warning' },
  paid: { text: '已收/付', type: 'success' },
  waived: { text: '豁免', type: 'info' },
};
export const CUSTOMER_TYPE = {
  shipper: '发货人',
  consignee: '收货人',
  forwarder: '货代',
  importer: '进口商',
  exporter: '出口商',
  other: '其他',
};
export const SUPPLIER_CATEGORY = {
  carrier: '船公司',
  airline: '航空公司',
  customs_broker: '报关行',
  truck: '车队',
  warehouse: '仓储',
  co_loader: '同行/庄家',
  overseas_agent: '海外代理',
  other: '其他',
};
export const QUOTATION_STATUS = {
  draft: { text: '草稿', type: 'info' },
  sent: { text: '已发送', type: 'primary' },
  confirmed: { text: '已确认', type: 'success' },
  converted: { text: '已转订单', type: 'success' },
  expired: { text: '已过期', type: 'warning' },
  cancelled: { text: '已取消', type: 'danger' },
};
export const QUO_ITEM_CATEGORY = {
  ocean_freight: '海运运费',
  air_freight: '空运运费',
  local_charge: '本地操作费',
  customs_fee: '报关/关税',
  document_fee: '单证费',
  warehouse_fee: '仓储费',
  transport_fee: '运输费',
  other: '其他',
};
export const QUO_ITEM_DIRECTION = { revenue: '收入', cost: '成本' };

// 多币种字典（ISO 4217 三位大写）
export const CURRENCIES = [
  { value: 'CNY', label: '人民币' },
  { value: 'USD', label: '美元' },
  { value: 'EUR', label: '欧元' },
  { value: 'HKD', label: '港币' },
  { value: 'JPY', label: '日元' },
  { value: 'GBP', label: '英镑' },
  { value: 'KRW', label: '韩元' },
  { value: 'SGD', label: '新加坡元' },
  { value: 'AUD', label: '澳元' },
  { value: 'TWD', label: '新台币' },
  { value: 'THB', label: '泰铢' },
  { value: 'VND', label: '越南盾' },
];
export const CURRENCY_MAP = Object.fromEntries(CURRENCIES.map((c) => [c.value, c.label]));

export const dictText = (map, key) => map[key] ?? key;
export const statusOf = (map, key) => map[key] || { text: key, type: 'info' };
// 统一金额格式化（唯一出口）：千分位 + 最多 2 位小数；
// 传入 currency 时追加币种后缀，未传时仅返回数字（避免对账单"折合本币"等列误标币种）
export const money = (v, currency = '') => {
  const n = Number(v);
  if (!Number.isFinite(n)) return '-';
  const text = n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return currency ? `${text} ${currency}` : text;
};

// P0 借记通知单
export const DEBIT_NOTE_STATUS = {
  draft: { text: '草稿', type: 'info' },
  issued: { text: '已签发', type: 'primary' },
  paid: { text: '已支付', type: 'success' },
  cancelled: { text: '已取消', type: 'danger' },
};

// P0 提单
export const BL_TYPE = { master: '主单(MBL)', house: '分单(HBL)' };
export const BL_STATUS = {
  draft: { text: '草稿', type: 'info' },
  issued: { text: '已签发', type: 'primary' },
  surrendered: { text: '已电放', type: 'warning' },
  voided: { text: '已作废', type: 'danger' },
};
// F1 邮件自动建单：收件意图与任务状态
export const EMAIL_INTENT = {
  booking_confirmation: { text: '订舱确认', type: 'primary' },
  arrival_notice: { text: '到货通知', type: 'warning' },
  shipping_instruction: { text: '补料/委托', type: 'success' },
  quotation_request: { text: '询价', type: 'warning' },
  other: { text: '其他', type: 'info' },
};
export const EMAIL_TASK_STATUS = {
  pending: { text: '待确认', type: 'warning' },
  auto_created: { text: '已自动建单', type: 'primary' },
  converted: { text: '已建单', type: 'success' },
  ignored: { text: '已忽略', type: 'info' },
};

'use strict';

// FCL 开箱参考数据单一真源（供 0002 迁移、bootstrapService 与向导 Step 3 共用）

const DEFAULT_FLOW_NODES = [
  // 出口 FCL 节点
  {
    bizType: 'export',
    nodeCode: 'booked',
    nodeName: '订舱',
    sort: 10,
    required: true,
    enabled: true,
  },
  {
    bizType: 'export',
    nodeCode: 'gate_in',
    nodeName: '进港',
    sort: 20,
    required: true,
    enabled: true,
  },
  {
    bizType: 'export',
    nodeCode: 'customs',
    nodeName: '报关',
    sort: 30,
    required: true,
    enabled: true,
  },
  {
    bizType: 'export',
    nodeCode: 'loaded',
    nodeName: '装船',
    sort: 40,
    required: true,
    enabled: true,
  },
  {
    bizType: 'export',
    nodeCode: 'arrived',
    nodeName: '到港',
    sort: 50,
    required: false,
    enabled: true,
  },
  {
    bizType: 'export',
    nodeCode: 'cleared',
    nodeName: '清关',
    sort: 60,
    required: false,
    enabled: true,
  },
  {
    bizType: 'export',
    nodeCode: 'delivered',
    nodeName: '送达',
    sort: 70,
    required: false,
    enabled: true,
  },
  // 进口 FCL 节点
  {
    bizType: 'import',
    nodeCode: 'booked',
    nodeName: '订舱',
    sort: 10,
    required: true,
    enabled: true,
  },
  {
    bizType: 'import',
    nodeCode: 'arrived',
    nodeName: '到港',
    sort: 20,
    required: true,
    enabled: true,
  },
  {
    bizType: 'import',
    nodeCode: 'customs',
    nodeName: '报关',
    sort: 30,
    required: true,
    enabled: true,
  },
  {
    bizType: 'import',
    nodeCode: 'cleared',
    nodeName: '清关',
    sort: 40,
    required: true,
    enabled: true,
  },
  {
    bizType: 'import',
    nodeCode: 'delivered',
    nodeName: '送达',
    sort: 50,
    required: false,
    enabled: true,
  },
];

const DEFAULT_PORTS = [
  { code: 'CNTAO', name: '青岛港', country: 'CN', enabled: true, sort: 10, remark: 'Qingdao' },
  { code: 'CNSHA', name: '上海港', country: 'CN', enabled: true, sort: 20, remark: 'Shanghai' },
  { code: 'CNNGB', name: '宁波港', country: 'CN', enabled: true, sort: 30, remark: 'Ningbo' },
  { code: 'CNSZX', name: '深圳港', country: 'CN', enabled: true, sort: 40, remark: 'Shenzhen' },
  {
    code: 'CNNSA',
    name: '广州南沙港',
    country: 'CN',
    enabled: true,
    sort: 45,
    remark: 'Guangzhou Nansha',
  },
  { code: 'CNXMN', name: '厦门港', country: 'CN', enabled: true, sort: 50, remark: 'Xiamen' },
  {
    code: 'CNTXG',
    name: '天津新港',
    country: 'CN',
    enabled: true,
    sort: 60,
    remark: 'Tianjin Xingang',
  },
  { code: 'KRPUS', name: '釜山港', country: 'KR', enabled: true, sort: 65, remark: 'Busan' },
  { code: 'USLAX', name: '洛杉矶', country: 'US', enabled: true, sort: 70, remark: 'Los Angeles' },
  { code: 'USLGB', name: '长滩', country: 'US', enabled: true, sort: 80, remark: 'Long Beach' },
  { code: 'NLRTM', name: '鹿特丹', country: 'NL', enabled: true, sort: 90, remark: 'Rotterdam' },
  { code: 'DEHAM', name: '汉堡', country: 'DE', enabled: true, sort: 100, remark: 'Hamburg' },
  { code: 'SGSIN', name: '新加坡', country: 'SG', enabled: true, sort: 110, remark: 'Singapore' },
  { code: 'JPTYO', name: '东京', country: 'JP', enabled: true, sort: 120, remark: 'Tokyo' },
];

const BASE_EXCHANGE_RATES = [
  { baseCurrency: 'USD', targetCurrency: 'CNY', rate: 7.2 },
  { baseCurrency: 'EUR', targetCurrency: 'CNY', rate: 7.8 },
  { baseCurrency: 'HKD', targetCurrency: 'CNY', rate: 0.92 },
  { baseCurrency: 'JPY', targetCurrency: 'CNY', rate: 0.048 },
  { baseCurrency: 'GBP', targetCurrency: 'CNY', rate: 9.1 },
];

const DEFAULT_FCL_FEE_TEMPLATES = [
  {
    name: '海出整箱标准费用（FCL 出口）',
    remark: '海运整箱出口常用应收/应付费用组合（开箱预设）',
    items: [
      {
        direction: 'receivable',
        category: 'ocean_freight',
        description: '海运费 40HQ (应收)',
        amount: 2800,
        currency: 'USD',
      },
      {
        direction: 'payable',
        category: 'ocean_freight',
        description: '船司海运费成本 (应付)',
        amount: 2200,
        currency: 'USD',
      },
      {
        direction: 'receivable',
        category: 'local_charge',
        description: '码头操作费 THC',
        amount: 900,
        currency: 'CNY',
      },
      {
        direction: 'receivable',
        category: 'document_fee',
        description: '文件费 DOC',
        amount: 450,
        currency: 'CNY',
      },
      {
        direction: 'receivable',
        category: 'customs_fee',
        description: '出口报关费',
        amount: 300,
        currency: 'CNY',
      },
    ],
  },
  {
    name: '海进整箱标准费用（FCL 进口）',
    remark: '海运整箱进口常用应收费用组合（开箱预设）',
    items: [
      {
        direction: 'receivable',
        category: 'ocean_freight',
        description: '进口海运费及换单费',
        amount: 1950,
        currency: 'USD',
      },
      {
        direction: 'receivable',
        category: 'customs_fee',
        description: '进口清关费',
        amount: 500,
        currency: 'CNY',
      },
      {
        direction: 'receivable',
        category: 'local_charge',
        description: '目的港港杂费',
        amount: 800,
        currency: 'CNY',
      },
    ],
  },
];

module.exports = {
  DEFAULT_FLOW_NODES,
  DEFAULT_PORTS,
  BASE_EXCHANGE_RATES,
  DEFAULT_FCL_FEE_TEMPLATES,
};

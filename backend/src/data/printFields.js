'use strict';

// 打印字段变量库
// 按单据类型（docType）提供可打印字段元数据，供设计器左侧字段库展示。
// key 语法：`数据源.字段`，支持聚合嵌套（order.customer.name）。

const FIELDS = {
  bl: [
    // 提单（P0：增加 BL 模型字段，支持主单/分单套打）
    { key: 'bl.blNo', label: '提单号', group: '提单', type: 'string' },
    { key: 'bl.blType', label: '提单类型', group: '提单', type: 'string' },
    { key: 'bl.vessel', label: '船名', group: '提单', type: 'string' },
    { key: 'bl.voyage', label: '航次', group: '提单', type: 'string' },
    { key: 'bl.containerNo', label: '箱号', group: '提单', type: 'string' },
    { key: 'bl.packageCount', label: '件数', group: '提单', type: 'number' },
    { key: 'bl.grossWeight', label: '毛重(kg)', group: '提单', type: 'number' },
    { key: 'bl.volume', label: '体积(m³)', group: '提单', type: 'number' },
    { key: 'bl.shipperName', label: '发货人', group: '提单', type: 'string' },
    { key: 'bl.shipperAddress', label: '发货人地址', group: '提单', type: 'string' },
    { key: 'bl.consigneeName', label: '收货人', group: '提单', type: 'string' },
    { key: 'bl.consigneeAddress', label: '收货人地址', group: '提单', type: 'string' },
    { key: 'bl.notifyParty', label: '通知方', group: '提单', type: 'string' },
    { key: 'bl.placeOfReceipt', label: '收货地', group: '提单', type: 'string' },
    { key: 'bl.portOfLoading', label: '装货港', group: '提单', type: 'string' },
    { key: 'bl.portOfDischarge', label: '卸货港', group: '提单', type: 'string' },
    { key: 'bl.placeOfDelivery', label: '交货地', group: '提单', type: 'string' },
    { key: 'bl.freightClause', label: '运费条款', group: '提单', type: 'string' },
    { key: 'bl.originalCount', label: '正本份数', group: '提单', type: 'number' },
    { key: 'bl.issueDate', label: '签发日期', group: '提单', type: 'date' },
    { key: 'bl.carrier.name', label: '承运人', group: '提单', type: 'string' },
    { key: 'bl.masterBl.blNo', label: '主单号', group: '提单', type: 'string' },
    { key: 'order.orderNo', label: '订单号', group: '订单', type: 'string' },
    { key: 'order.customer.name', label: '客户名称', group: '客户', type: 'string' },
    { key: 'order.cargoDesc', label: '货描', group: '订单', type: 'string' },
    { key: 'order.etd', label: '预计发运', group: '订单', type: 'date' },
    { key: 'order.eta', label: '预计到港', group: '订单', type: 'date' },
  ],
  invoice: [
    // 发票（D3 修正：取数改按 Invoice 模型，字段库补齐 Invoice 自身字段）
    { key: 'invoice.invoiceNo', label: '发票号', group: '发票', type: 'string' },
    { key: 'invoice.invoiceType', label: '发票类型', group: '发票', type: 'string' },
    { key: 'invoice.amount', label: '开票金额(不含税)', group: '发票', type: 'money' },
    { key: 'invoice.taxRate', label: '税率(%)', group: '发票', type: 'string' },
    { key: 'invoice.taxAmount', label: '税额', group: '发票', type: 'money' },
    { key: 'invoice.totalAmount', label: '含税总额', group: '发票', type: 'money' },
    { key: 'invoice.currency', label: '币种', group: '发票', type: 'string' },
    { key: 'invoice.status', label: '开票状态', group: '发票', type: 'string' },
    { key: 'invoice.issuedAt', label: '开票日期', group: '发票', type: 'date' },
    { key: 'invoice.customer.name', label: '开票客户', group: '发票', type: 'string' },
    { key: 'invoice.supplier.name', label: '开票供应商', group: '发票', type: 'string' },
    { key: 'order.orderNo', label: '订单号', group: '订单', type: 'string' },
    { key: 'order.customer.name', label: '客户名称', group: '客户', type: 'string' },
    { key: 'order.cargoDesc', label: '货描', group: '订单', type: 'string' },
    { key: 'order.totalAmount', label: '订单金额', group: '订单', type: 'money' },
    { key: 'order.currency', label: '订单币种', group: '订单', type: 'string' },
  ],
  packing_list: [
    // 装箱单
    { key: 'order.orderNo', label: '订单号', group: '订单', type: 'string' },
    { key: 'order.customer.name', label: '客户名称', group: '客户', type: 'string' },
    { key: 'order.cargoDesc', label: '货描', group: '订单', type: 'string' },
    { key: 'order.packageCount', label: '件数', group: '订单', type: 'number' },
    { key: 'order.cargoWeight', label: '重量(t)', group: '订单', type: 'number' },
    { key: 'order.cargoVolume', label: '体积(m³)', group: '订单', type: 'number' },
    { key: 'order.containerNo', label: '箱号', group: '订单', type: 'string' },
  ],
  quotation: [
    // 报价单
    { key: 'quotation.quoteNo', label: '报价单号', group: '报价', type: 'string' },
    { key: 'quotation.customer.name', label: '客户名称', group: '客户', type: 'string' },
    { key: 'quotation.mode', label: '运输方式', group: '报价', type: 'string' },
    { key: 'quotation.serviceType', label: '服务类型', group: '报价', type: 'string' },
    { key: 'quotation.originPort', label: '起运港', group: '报价', type: 'string' },
    { key: 'quotation.destPort', label: '目的港', group: '报价', type: 'string' },
    { key: 'quotation.cargoDesc', label: '货描', group: '报价', type: 'string' },
    { key: 'quotation.items', label: '费用明细', group: '报价', type: 'table' },
    { key: 'quotation.totalAmount', label: '总额', group: '报价', type: 'money' },
    { key: 'quotation.validUntil', label: '有效期', group: '报价', type: 'date' },
  ],
  debit_note: [
    // 借记通知单（P0：增加 DebitNote 模型字段）
    { key: 'debitNote.debitNoteNo', label: '借记通知单号', group: '单据', type: 'string' },
    { key: 'debitNote.amount', label: '金额(不含税)', group: '单据', type: 'money' },
    { key: 'debitNote.taxRate', label: '税率(%)', group: '单据', type: 'string' },
    { key: 'debitNote.taxAmount', label: '税额', group: '单据', type: 'money' },
    { key: 'debitNote.totalAmount', label: '含税总额', group: '单据', type: 'money' },
    { key: 'debitNote.currency', label: '币种', group: '单据', type: 'string' },
    { key: 'debitNote.status', label: '状态', group: '单据', type: 'string' },
    { key: 'debitNote.issuedAt', label: '签发日期', group: '单据', type: 'date' },
    { key: 'debitNote.supplier.name', label: '供应商', group: '单据', type: 'string' },
    { key: 'debitNote.bl.blNo', label: '关联提单号', group: '提单', type: 'string' },
    { key: 'order.orderNo', label: '订单号', group: '订单', type: 'string' },
    { key: 'order.customer.name', label: '客户名称', group: '客户', type: 'string' },
    { key: 'order.originPort', label: '起运港', group: '订单', type: 'string' },
    { key: 'order.destPort', label: '目的港', group: '订单', type: 'string' },
    { key: 'order.cargoDesc', label: '货描', group: '订单', type: 'string' },
    { key: 'order.packageCount', label: '件数', group: '订单', type: 'number' },
    { key: 'order.cargoWeight', label: '重量(t)', group: '订单', type: 'number' },
    { key: 'order.cargoVolume', label: '体积(m³)', group: '订单', type: 'number' },
    { key: 'order.containerNo', label: '箱号', group: '订单', type: 'string' },
    { key: 'order.totalAmount', label: '订单总额', group: '订单', type: 'money' },
    { key: 'order.currency', label: '币种', group: '订单', type: 'string' },
    { key: 'booking.vesselName', label: '船名', group: '订舱', type: 'string' },
    { key: 'booking.voyageNo', label: '航次', group: '订舱', type: 'string' },
    { key: 'booking.bookingNo', label: '订舱号', group: '订舱', type: 'string' },
    { key: 'booking.supplier.name', label: '承运人', group: '订舱', type: 'string' },
    { key: 'finance', label: '费用明细', group: '财务', type: 'table' },
  ],
  customs: [
    // 报关单
    { key: 'order.orderNo', label: '订单号', group: '订单', type: 'string' },
    { key: 'order.customer.name', label: '客户名称', group: '客户', type: 'string' },
    { key: 'customs.declNo', label: '报关单号', group: '报关', type: 'string' },
    { key: 'customs.type', label: '报关类型', group: '报关', type: 'string' },
    { key: 'customs.hsCode', label: 'HS编码', group: '报关', type: 'string' },
    { key: 'customs.customsValue', label: '报关货值', group: '报关', type: 'money' },
    { key: 'customs.status', label: '报关状态', group: '报关', type: 'string' },
    { key: 'customs.submitDate', label: '申报日期', group: '报关', type: 'date' },
  ],
  statement: [
    // 对账单（D4：支持按客户+周期聚合，summary 来自 statementSummary）
    { key: 'order.orderNo', label: '订单号', group: '订单', type: 'string' },
    { key: 'order.customer.name', label: '客户名称', group: '客户', type: 'string' },
    { key: 'statementSummary.statementNo', label: '账单号', group: '汇总', type: 'string' },
    { key: 'statementSummary.periodFrom', label: '对账期间(起)', group: '汇总', type: 'string' },
    { key: 'statementSummary.periodTo', label: '对账期间(止)', group: '汇总', type: 'string' },
    {
      key: 'statementSummary.openingReceivable',
      label: '期初应收(未收)',
      group: '汇总',
      type: 'money',
    },
    { key: 'statementSummary.periodReceivable', label: '本期应收', group: '汇总', type: 'money' },
    { key: 'statementSummary.received', label: '本期已收', group: '汇总', type: 'money' },
    { key: 'statementSummary.receivableBalance', label: '未收余额', group: '汇总', type: 'money' },
    { key: 'statementSummary.payableBalance', label: '未付余额', group: '汇总', type: 'money' },
    { key: 'statementSummary.orderCount', label: '订单数', group: '汇总', type: 'number' },
    { key: 'finance', label: '财务明细', group: '财务', type: 'table' },
  ],
  order: [
    // 订单操作单
    { key: 'order.orderNo', label: '订单号', group: '订单', type: 'string' },
    { key: 'order.customer.name', label: '客户名称', group: '客户', type: 'string' },
    { key: 'order.type', label: '进出口', group: '订单', type: 'string' },
    { key: 'order.mode', label: '运输方式', group: '订单', type: 'string' },
    { key: 'order.originPort', label: '起运港', group: '订单', type: 'string' },
    { key: 'order.destPort', label: '目的港', group: '订单', type: 'string' },
    { key: 'order.cargoDesc', label: '货描', group: '订单', type: 'string' },
    { key: 'order.packageCount', label: '件数', group: '订单', type: 'number' },
    { key: 'order.cargoWeight', label: '重量(t)', group: '订单', type: 'number' },
    { key: 'order.cargoVolume', label: '体积(m³)', group: '订单', type: 'number' },
    { key: 'order.etd', label: '预计发运', group: '订单', type: 'date' },
    { key: 'order.eta', label: '预计到港', group: '订单', type: 'date' },
    { key: 'order.totalAmount', label: '总金额', group: '订单', type: 'money' },
  ],
  settlement: [
    // 结算单
    { key: 'order.orderNo', label: '订单号', group: '订单', type: 'string' },
    { key: 'order.customer.name', label: '客户名称', group: '客户', type: 'string' },
    { key: 'finance', label: '结算明细', group: '财务', type: 'table' },
  ],
  // D5 入货通知单：通知客户送货进港的关键单据，出口业务核心
  gate_in_notice: [
    { key: 'order.orderNo', label: '订单号', group: '订单', type: 'string' },
    { key: 'order.customer.name', label: '客户名称', group: '客户', type: 'string' },
    { key: 'order.originPort', label: '起运港', group: '订单', type: 'string' },
    { key: 'order.destPort', label: '目的港', group: '订单', type: 'string' },
    { key: 'order.terminal', label: '码头', group: '订单', type: 'string' },
    { key: 'order.cargoDesc', label: '货描', group: '订单', type: 'string' },
    { key: 'order.packageCount', label: '件数', group: '订单', type: 'number' },
    { key: 'order.cargoWeight', label: '重量(t)', group: '订单', type: 'number' },
    { key: 'order.cargoVolume', label: '体积(m³)', group: '订单', type: 'number' },
    { key: 'order.containerNo', label: '箱号', group: '订单', type: 'string' },
    { key: 'order.openTime', label: '开港时间', group: '订单', type: 'date' },
    { key: 'order.cutoffTime', label: '截港时间', group: '订单', type: 'date' },
    { key: 'booking.vesselName', label: '船名', group: '订舱', type: 'string' },
    { key: 'booking.voyageNo', label: '航次', group: '订舱', type: 'string' },
    { key: 'booking.bookingNo', label: '订舱号', group: '订舱', type: 'string' },
    { key: 'booking.containerType', label: '箱型', group: '订舱', type: 'string' },
    { key: 'booking.containerQty', label: '箱量', group: '订舱', type: 'number' },
    { key: 'booking.supplier.name', label: '承运人', group: '订舱', type: 'string' },
    { key: 'order.etd', label: '预计发运', group: '订单', type: 'date' },
    { key: 'order.eta', label: '预计到港', group: '订单', type: 'date' },
  ],
  // D5 订舱确认单：向客户确认舱位已订妥的凭证，含船名/航次/截关时间
  booking_confirmation: [
    { key: 'order.orderNo', label: '订单号', group: '订单', type: 'string' },
    { key: 'order.customer.name', label: '客户名称', group: '客户', type: 'string' },
    { key: 'order.originPort', label: '起运港', group: '订单', type: 'string' },
    { key: 'order.destPort', label: '目的港', group: '订单', type: 'string' },
    { key: 'order.cargoDesc', label: '货描', group: '订单', type: 'string' },
    { key: 'order.packageCount', label: '件数', group: '订单', type: 'number' },
    { key: 'order.cargoWeight', label: '重量(t)', group: '订单', type: 'number' },
    { key: 'order.cargoVolume', label: '体积(m³)', group: '订单', type: 'number' },
    { key: 'booking.bookingNo', label: '订舱号', group: '订舱', type: 'string' },
    { key: 'booking.vesselName', label: '船名', group: '订舱', type: 'string' },
    { key: 'booking.voyageNo', label: '航次', group: '订舱', type: 'string' },
    { key: 'booking.supplier.name', label: '承运人', group: '订舱', type: 'string' },
    { key: 'booking.containerType', label: '箱型', group: '订舱', type: 'string' },
    { key: 'booking.containerQty', label: '箱量', group: '订舱', type: 'number' },
    { key: 'booking.bookingDate', label: '订舱日期', group: '订舱', type: 'date' },
    { key: 'booking.etd', label: '预计发运', group: '订舱', type: 'date' },
    { key: 'order.terminal', label: '码头', group: '订单', type: 'string' },
    { key: 'order.cutoffTime', label: '截关时间', group: '订单', type: 'date' },
    { key: 'order.openTime', label: '开港时间', group: '订单', type: 'date' },
    { key: 'booking.remark', label: '备注', group: '订舱', type: 'string' },
  ],
};

// 默认模板 content（区块化 JSON）
function defaultContent(docType) {
  const base = {
    blocks: [
      { type: 'header', title: '货运单据', align: 'center', fontSize: 18, bold: true },
      { type: 'fields', label: '单据信息', columns: 2, fields: [] },
      { type: 'footer', text: '本单由货代管理系统生成' },
    ],
  };
  const fields = (FIELDS[docType] || [])
    .slice(0, 8)
    .map((f) => ({ key: f.key, label: f.label, show: true, type: f.type }));
  base.blocks[1].fields = fields;
  return base;
}

module.exports = { FIELDS, defaultContent };

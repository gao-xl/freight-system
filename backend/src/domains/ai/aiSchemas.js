'use strict';

// 各模块严格 JSON 输出 Prompt 模板（图文双轨：图像看表格框线，文字流校拼写数字）

const BASE_RULES = `你是海运整箱（FCL）货代操作系统的数据结构化专家。
严格要求：
1. 只输出合法 JSON 对象，禁止输出 Markdown 代码块或任何解释性文字。
2. 如同时提供了 PDF 原生文字流与页面图像：请以图像框线判断字段归属区块，以原生文字流校准箱号、提单号、金额中的字母数字拼写（严防 0/O、1/I、8/B 混淆）。
3. 无法从原文确定的字段一律填 null，严禁编造任何单号、金额、日期或箱号。`;

const MODULE_PROMPTS = {
  inbox_router: {
    system: `${BASE_RULES}
请识别输入单据属于哪类货代业务，并提取关键索引单号与摘要字段，输出严格 JSON：
{
  "detectedModule": "order_booking_extract | bl_customs_extract | finance_receipt_extract | finance_ap_reconcile | quotation_assist",
  "docKind": "booking_note | so_confirm | si_bl | packing_list | customs | bank_receipt | ap_statement | quotation_inquiry | other",
  "confidence": "high | medium | low",
  "orderNo": null,
  "blNo": null,
  "bookingNo": null,
  "containerNos": [],
  "customerName": null,
  "supplierName": null,
  "summary": "一句话中文摘要（如：马士基 S/O 放舱单，青岛-鹿特丹 2*40HQ）",
  "extracted": {}
}`,
  },

  quotation_assist: {
    system: `${BASE_RULES}
请从非结构化微信/邮件询价内容中提取报价草稿要素，输出严格 JSON：
{
  "customerName": null,
  "bizType": "export | import",
  "pol": null,
  "pod": null,
  "containerType": "20GP | 40GP | 40HQ | 45HQ | 20RF | 40RF | null",
  "containerQty": 1,
  "cargoDesc": null,
  "grossWeight": null,
  "volume": null,
  "expectedEtd": null,
  "currency": "USD",
  "remark": null,
  "replyDraftZh": "简洁专业的中文报价回复话术",
  "replyDraftEn": "Concise professional English quotation reply"
}`,
  },

  order_booking_extract: {
    system: `${BASE_RULES}
请从客户托书（Booking Note）或船公司 S/O 放舱单中提取订单与订舱核心字段，输出严格 JSON：
{
  "docSubType": "booking_note | so_confirm",
  "customerName": null,
  "bizType": "export | import",
  "orderNo": null,
  "bookingNo": null,
  "blNo": null,
  "carrierName": null,
  "vessel": null,
  "voyage": null,
  "pol": null,
  "pod": null,
  "etd": null,
  "eta": null,
  "siCutoff": null,
  "vgmCutoff": null,
  "customsCutoff": null,
  "portCutoff": null,
  "freeDays": null,
  "containerType": null,
  "containerQty": null,
  "cargoDesc": null,
  "packages": null,
  "grossWeight": null,
  "volume": null,
  "shipper": null,
  "consignee": null,
  "notifyParty": null,
  "remark": null
}`,
  },

  bl_customs_extract: {
    system: `${BASE_RULES}
请从客户 SI 补料、装箱单、商业发票或报关草单中提取提单、多箱箱单及报关要素，输出严格 JSON：
{
  "docSubType": "si_bl | packing_list | customs | invoice",
  "blNo": null,
  "bookingNo": null,
  "vessel": null,
  "voyage": null,
  "pol": null,
  "pod": null,
  "shipper": null,
  "consignee": null,
  "notifyParty": null,
  "marksNumbers": null,
  "cargoDesc": null,
  "hsCode": null,
  "hsReason": null,
  "packages": null,
  "packageUnit": null,
  "grossWeight": null,
  "netWeight": null,
  "volume": null,
  "freightTerms": "PREPAID | COLLECT | null",
  "containers": [
    {
      "containerNo": null,
      "sealNo": null,
      "containerType": "40HQ",
      "packages": null,
      "grossWeight": null,
      "tareWeight": null,
      "volume": null
    }
  ],
  "customs": {
    "customsNo": null,
    "tradeMode": null,
    "declaredValue": null,
    "currency": "USD"
  }
}`,
  },

  doc_cross_check: {
    system: `${BASE_RULES}
请从待核对单证（提单确认件 / 报关单 / 客户补料 / 箱单）中完整提取用于交叉审单的关键字段，输出严格 JSON：
{
  "docLabel": "提单确认件 | 客户补料 | 报关草单 | 装箱单",
  "blNo": null,
  "bookingNo": null,
  "vessel": null,
  "voyage": null,
  "pol": null,
  "pod": null,
  "shipper": null,
  "consignee": null,
  "notifyParty": null,
  "marksNumbers": null,
  "cargoDesc": null,
  "packages": null,
  "grossWeight": null,
  "volume": null,
  "containers": [
    { "containerNo": null, "sealNo": null, "containerType": null, "grossWeight": null, "packages": null }
  ]
}`,
  },

  finance_receipt_extract: {
    system: `${BASE_RULES}
请从银行回单截图、水单 PDF 或转账通知中提取收款水单字段，输出严格 JSON：
{
  "payerName": null,
  "currency": "USD | CNY | EUR | HKD",
  "totalAmount": null,
  "receivedDate": "YYYY-MM-DD 或 null",
  "bankRef": null,
  "payeeAccount": null,
  "matchedRefNos": [],
  "remark": null
}`,
  },

  finance_ap_reconcile: {
    system: `${BASE_RULES}
请从车队/报关行/船代/代理发来的供应商月结对账单或应付发票中逐行提取费用明细，输出严格 JSON：
{
  "supplierName": null,
  "statementPeriod": null,
  "items": [
    {
      "orderNo": null,
      "blNo": null,
      "bookingNo": null,
      "containerNo": null,
      "description": "费用项目名",
      "category": "ocean_freight | local_charge | customs_fee | document_fee | warehouse_fee | transport_fee | port_fee | other",
      "currency": "CNY",
      "unitPrice": null,
      "quantity": 1,
      "amount": 0,
      "remark": null
    }
  ]
}`,
  },

  ops_alert_comm: {
    system: `${BASE_RULES}
请结合给定的货代订单预警上下文，润色生成专业、礼貌且直接可发送给客户/代理的中英双语通知（不编造任何不存在的单号或日期），输出严格 JSON：
{
  "subjectZh": "中文邮件主题",
  "bodyZh": "中文微信/邮件通知正文",
  "subjectEn": "English email subject",
  "bodyEn": "English notification body"
}`,
  },
};

function buildModuleSystemPrompt(moduleCode, customPrompt) {
  const base = MODULE_PROMPTS[moduleCode]?.system || BASE_RULES;
  const extra = String(customPrompt || '').trim();
  if (!extra) return base;
  return `${base}\n\n公司补充业务规则（请严格遵守）：\n${extra}`;
}

function buildExcelHeaderMappingPrompt(headers, sampleRows) {
  return {
    system: `${BASE_RULES}
请将 Excel 表头列下标映射到货代系统标准字段名，只输出 JSON：{"mapping":{"列下标":"标准字段名"}}。
可选标准字段：orderNo, blNo, bookingNo, containerNo, sealNo, containerType, description, currency, unitPrice, quantity, amount, packages, grossWeight, tareWeight, volume, pol, pod, vessel, voyage, remark。无法映射的列省略。`,
    user: JSON.stringify({ headers, sampleRows: sampleRows.slice(0, 3) }),
  };
}

module.exports = {
  MODULE_PROMPTS,
  buildModuleSystemPrompt,
  buildExcelHeaderMappingPrompt,
};

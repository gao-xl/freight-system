import re

with open('backend/src/controllers/financeController.js', 'r', encoding='utf-8') as f:
    text = f.read()

# Helper to find a block by name (either const name = ... or async function name)
def get_block(name):
    # try to find const name =
    pattern = r'(?://[^\n]*\n)*const\s+' + name + r'\s*=\s*(?:asyncHandler\()?async\s*\([^)]*\)\s*=>\s*\{'
    m = re.search(pattern, text)
    if not m:
        pattern = r'(?://[^\n]*\n)*async\s+function\s+' + name + r'\s*\([^)]*\)\s*\{'
        m = re.search(pattern, text)
    if not m:
        pattern = r'(?://[^\n]*\n)*function\s+' + name + r'\s*\([^)]*\)\s*\{'
        m = re.search(pattern, text)
    if not m:
        return ""
    
    start = m.start()
    # match braces
    braces = 0
    in_str = False
    str_char = ''
    i = start
    first_brace_found = False
    while i < len(text):
        c = text[i]
        if not in_str:
            if c in ('"', "'", '`'):
                in_str = True
                str_char = c
            elif c == '{':
                braces += 1
                first_brace_found = True
            elif c == '}':
                braces -= 1
                if first_brace_found and braces == 0:
                    # check if ends with `);`
                    end = i + 1
                    if text[end:end+2] == ');':
                        end += 2
                    elif text[end:end+1] == ';':
                        end += 1
                    return text[start:end]
        else:
            if c == '\\':
                i += 1
            elif c == str_char:
                in_str = False
        i += 1
    return text[start:i]

imports = """const { FinanceRecord, Order, Customer, Supplier, Invoice, AccountingPeriod, PaymentRecord, CompanyProfile, CompanyAccount, InvoiceTitle, User } = require('../models');
const { crudController } = require('./baseController');
const { ok, fail, asyncHandler, genCode } = require('../utils/response');
const { Op } = require('sequelize');
const { scopedWhere, scopedFindOne } = require('../middleware/dataScope');
const { exportBuffer } = require('../services/exportService');
const { sequelize } = require('../models');
const { financeSummaryByCurrency, checkCustomerCredit } = require('../services/currencyService');
const currencySvc = require('../services/currencyService');
const finance = require('../domains/finance/financeService');
const { buildDigitalTaxExcel, validateInvoice, countRemarkChars, getTaxInfo, TAX_CODE_MAP, TRANSPORT_MODE_MAP } = require('../services/digitalTaxInvoiceService');
const { periodCodeFromDate, getOrCreatePeriod, buildPeriodDefaults, recordsOfPeriod, summarize, computePeriodSummary, assertRecordEditable, assertRecordsEditable, assertBodyEditable, assertOrderEditable } = require('../services/periodGuard');
const reconciliation = require('../domains/finance/reconciliationService');
const { nextNumber } = require('../services/numberingService');
const events = require('../services/eventBus');
const auditService = require('../core/auditService');

"""
# Wait, dataAccess is used in financeController?
# Ah, looking at line 1: const { FinanceRecord, Order, ... } = require('../services/dataAccess');
# I will just extract lines 1 to 35 as imports.
lines = text.split('\n')
imports = '\n'.join(lines[0:34]) + '\n\n'
helpers = '\n'.join(lines[35:130]) + '\n\n'

invoice_funcs = ['invoiceList', 'createInvoice', 'issueInvoice', 'batchIssueInvoice', 'createInvoiceFromFees', 'cancelInvoice', 'digitalTaxPreview', 'exportDigitalTax', 'issueInvoiceNo', 'enrichInvoiceItems', 'extractVehiclePlate', 'loadSellerInfo', 'loadInvoiceForDigitalTax']
payment_funcs = ['writeoff', 'batchWriteoff', 'createPayment', 'paymentList', 'syncInvoiceStatusByNo']
statement_funcs = ['periods', 'ensurePeriods', 'closePeriod', 'lockPeriod', 'unlockPeriod', 'periodStatement']
reconcile_funcs = ['reconcile', 'currencyReconcile', 'reconcileReceivable', 'reconcilePayable', 'reconcilePerShipment', 'exportReconciliation', 'autoMatchReconcile']
finance_funcs = ['base', 'summary', 'monthlyTrend', 'profitCompare', 'exportExcel', 'currencySummary', 'creditCheck', 'batchCreate', 'aging', 'reverse', 'getReversals']

def gen_file(funcs):
    out = imports
    if 'issueInvoiceNo' in funcs or 'createInvoice' in funcs:
        out += get_block('issueInvoiceNo') + '\n\n'
    if 'enrichInvoiceItems' in funcs or 'createInvoice' in funcs:
        out += get_block('enrichInvoiceItems') + '\n\n'
    if 'extractVehiclePlate' in funcs or 'createInvoice' in funcs:
        out += get_block('extractVehiclePlate') + '\n\n'
    if 'loadSellerInfo' in funcs:
        out += get_block('loadSellerInfo') + '\n\n'
    if 'loadInvoiceForDigitalTax' in funcs:
        out += get_block('loadInvoiceForDigitalTax') + '\n\n'
    if 'syncInvoiceStatusByNo' in funcs:
        out += get_block('syncInvoiceStatusByNo') + '\n\n'
    if 'parseJsonArray' in funcs or 'loadInvoiceForDigitalTax' in funcs or 'syncInvoiceStatusByNo' in funcs:
        out += get_block('parseJsonArray') + '\n\n'
        
    if 'base' in funcs:
        out += get_block('beforeWrite') + '\n\n'
        # base is a special case
        out += "const base = crudController({\n  name: 'finance',\n  model: FinanceRecord,\n  searchFields: ['description', 'invoiceNo'],\n  includes: [{ model: Order, as: 'order', attributes: ['id', 'orderNo'] }],\n  order: [['id', 'DESC']],\n  scoped: true,\n  beforeWrite,\n});\n\n"
        
    for f in funcs:
        if f not in ['issueInvoiceNo', 'enrichInvoiceItems', 'extractVehiclePlate', 'loadSellerInfo', 'loadInvoiceForDigitalTax', 'syncInvoiceStatusByNo', 'parseJsonArray', 'base', 'beforeWrite']:
            out += get_block(f) + '\n\n'
            
    exports = [f for f in funcs if f not in ['issueInvoiceNo', 'enrichInvoiceItems', 'extractVehiclePlate', 'loadSellerInfo', 'loadInvoiceForDigitalTax', 'syncInvoiceStatusByNo', 'parseJsonArray', 'beforeWrite']]
    
    if 'base' in funcs:
        exports.remove('base')
        out += "module.exports = {\n  ...base,\n  " + ", ".join(exports) + "\n};\n"
    else:
        out += "module.exports = {\n  " + ", ".join(exports) + "\n};\n"
    return out

import os
os.makedirs('backend/src/domains/finance', exist_ok=True)

with open('backend/src/domains/finance/invoiceController.js', 'w', encoding='utf-8') as f:
    f.write(gen_file(invoice_funcs))
    
with open('backend/src/domains/finance/paymentController.js', 'w', encoding='utf-8') as f:
    f.write(gen_file(payment_funcs))
    
with open('backend/src/domains/finance/statementController.js', 'w', encoding='utf-8') as f:
    f.write(gen_file(statement_funcs))
    
with open('backend/src/domains/finance/reconciliationController.js', 'w', encoding='utf-8') as f:
    f.write(gen_file(reconcile_funcs))
    
with open('backend/src/domains/finance/financeController.js', 'w', encoding='utf-8') as f:
    f.write(gen_file(finance_funcs))
    
print("Split successful")

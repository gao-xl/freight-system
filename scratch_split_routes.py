import re
import os

with open('backend/src/routes/index.js', 'r', encoding='utf-8') as f:
    lines = f.readlines()

# 1. Extract imports and middlewares
imports_lines = []
middlewares = []
routes = []

for line in lines:
    if line.startswith('const ') and 'require(' in line:
        imports_lines.append(line)
    elif line.startswith('router.use('):
        middlewares.append(line)
    elif line.startswith('router.get(') or line.startswith('router.post(') or line.startswith('router.put(') or line.startswith('router.delete('):
        routes.append(line)
    elif line.startswith('/**') or line.startswith(' *') or line.startswith(' */'):
        # Swagger docs
        routes.append(line)
    elif line.strip() == '' or line.startswith('//'):
        routes.append(line)

# Route groups definition
groups = {
    'auth': ['/auth', '/login', '/logout', '/2fa', '/password'],
    'order': ['/orders', '/bookings', '/customs', '/tracking', '/documents', '/yards', '/batch/bookings', '/portal/orders'],
    'customer': ['/customers', '/suppliers', '/portal/subscriptions'],
    'finance': ['/finance', '/invoices', '/payments', '/statements'],
    'quotation': ['/quotations', '/rates', '/portal/rates', '/fee-templates'],
    'system': ['/system', '/roles', '/users', '/company', '/audit-logs', '/api-keys', '/custom-fields'],
    'integration': ['/integrations', '/alerts', '/messages', '/tasks', '/releases', '/dashboard', '/print', '/batch/print', '/ports']
}

def get_group(path):
    for group, prefixes in groups.items():
        for prefix in prefixes:
            if path.startswith(prefix) or path == prefix.strip('/'):
                return group
    return 'system' # default fallback

file_routes = {g: [] for g in groups}
file_routes['system'] = []

current_comments = []
for line in routes:
    if line.strip() == '' or line.startswith('//') or line.startswith('/**') or line.startswith(' *') or line.startswith(' */'):
        current_comments.append(line)
    else:
        # extract path
        m = re.search(r"router\.(?:get|post|put|delete)\('([^']+)'", line)
        if m:
            path = m.group(1)
            group = get_group(path)
            
            # Special case for P1-1: modify finance routes to use new controllers
            if group == 'finance' and path.startswith('/finance'):
                # Map old finance.xxxx to new controllers
                # Let's just do it manually here
                if 'invoice' in path or 'digital-tax' in path:
                    line = line.replace('finance.', 'invoice.')
                elif 'payments' in path or 'writeoff' in path:
                    line = line.replace('finance.', 'payment.')
                elif 'periods' in path:
                    line = line.replace('finance.', 'statement.')
                elif 'reconcile' in path:
                    line = line.replace('finance.', 'reconciliation.')
            
            file_routes[group].extend(current_comments)
            file_routes[group].append(line)
            current_comments = []

# Write sub-route files
os.makedirs('backend/src/routes', exist_ok=True)
for group, r_lines in file_routes.items():
    if not r_lines: continue
    
    # Extract required controllers
    needed_controllers = set()
    for line in r_lines:
        if line.startswith('router.'):
            # find all word characters before a dot
            # e.g. auth.login -> auth
            # guard('finance', ...) -> ignore
            parts = re.findall(r'[\s,]([a-zA-Z0-9_]+)\.[a-zA-Z0-9_]+', line)
            for p in parts:
                if p not in ['router', 'console', 'JSON', 'Math', 'Object']:
                    needed_controllers.add(p)
                    
    # Generate imports for this file
    file_imports = ["const router = require('express').Router();"]
    for imp in imports_lines:
        # match const { a, b } = or const a = 
        m = re.match(r'const\s+(?:\{\s*([^}]+)\s*\}|([a-zA-Z0-9_]+))\s*=\s*require\(([^)]+)\);', imp)
        if m:
            vars_in_braces = m.group(1)
            var_single = m.group(2)
            
            # check if any is needed
            needed = False
            if var_single and var_single in needed_controllers:
                needed = True
            elif vars_in_braces:
                for v in vars_in_braces.split(','):
                    v = v.strip()
                    if v in needed_controllers or v in ['guard', 'authRequired', 'requireRole', 'requirePermission', 'validate', 'S']:
                        needed = True
            
            # For simplicity, just include all middleware imports and controller imports that match
            if 'middleware' in imp or 'validation' in imp or needed:
                file_imports.append(imp)
                
    # Add new finance controllers
    if group == 'finance':
        file_imports.append("const invoice = require('../domains/finance/invoiceController');")
        file_imports.append("const payment = require('../domains/finance/paymentController');")
        file_imports.append("const statement = require('../domains/finance/statementController');")
        file_imports.append("const reconciliation = require('../domains/finance/reconciliationController');")
        # Ensure base finance is also there
        file_imports.append("const finance = require('../domains/finance/financeController');")
                
    with open(f'backend/src/routes/{group}.js', 'w', encoding='utf-8') as f:
        f.write('\n'.join(file_imports) + '\n\n')
        f.writelines(r_lines)
        f.write('\nmodule.exports = router;\n')

# Rewrite index.js
with open('backend/src/routes/index.js', 'w', encoding='utf-8') as f:
    f.write("const router = require('express').Router();\n")
    for imp in imports_lines:
        if 'middleware' in imp:
            f.write(imp)
    f.write("\n// 全局中间件\n")
    for m in middlewares:
        f.write(m)
    f.write("\n// 模块路由\n")
    for group in file_routes.keys():
        if file_routes[group]:
            f.write(f"router.use('/', require('./{group}'));\n")
    f.write("router.use('/api-keys', require('./apiKey'));\n")
    f.write("\nmodule.exports = router;\n")

print("Routes split successfully")

import os
import glob

directory = 'backend/src/domains/finance'
files = ['invoiceController.js', 'paymentController.js', 'statementController.js', 'reconciliationController.js', 'financeController.js']

for f in files:
    path = os.path.join(directory, f)
    with open(path, 'r', encoding='utf-8') as file:
        content = file.read()
    
    # 1. require('../ -> require('../../
    content = content.replace("require('../", "require('../../")
    # 2. require('./baseController') -> require('../../controllers/baseController')
    content = content.replace("require('./baseController')", "require('../../controllers/baseController')")
    # 3. require('../../domains/finance/financeService') -> require('./financeService')
    content = content.replace("require('../../domains/finance/financeService')", "require('./financeService')")
    # 4. require('../../domains/finance/reconciliationService') -> require('./reconciliationService')
    content = content.replace("require('../../domains/finance/reconciliationService')", "require('./reconciliationService')")
    
    with open(path, 'w', encoding='utf-8') as file:
        file.write(content)

print("Imports fixed")

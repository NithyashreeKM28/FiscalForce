"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.resetAndSeed = resetAndSeed;
const bcryptjs_1 = __importDefault(require("bcryptjs"));
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const database_1 = require("./database");
function resetAndSeed() {
    (0, database_1.initializeDatabase)();
    const uploadDirectory = path_1.default.resolve(process.cwd(), 'uploads');
    const uploadedFiles = database_1.db.prepare('SELECT stored_name FROM request_documents').all();
    for (const file of uploadedFiles) {
        const storedName = path_1.default.basename(file.stored_name);
        const target = path_1.default.resolve(uploadDirectory, storedName);
        if (path_1.default.dirname(target) === uploadDirectory && fs_1.default.existsSync(target))
            fs_1.default.unlinkSync(target);
    }
    database_1.db.exec(`
  DELETE FROM cash_transfer_ledger;
  DELETE FROM gps_history;
  DELETE FROM cash_transfers;
  DELETE FROM cash_vans;
  DELETE FROM cash_reservations;
  DELETE FROM request_documents;
  DELETE FROM cash_denominations;
  DELETE FROM withdrawal_history;
  DELETE FROM audit_logs;
  DELETE FROM funding_options;
  DELETE FROM alerts;
  DELETE FROM notifications;
  DELETE FROM request_history;
  DELETE FROM customer_requests;
  DELETE FROM bank_accounts;
  DELETE FROM branches;
  DELETE FROM banks;
  DELETE FROM users;
`);
    const hash = bcryptjs_1.default.hashSync('Demo@123', 10);
    const insertUser = database_1.db.prepare('INSERT INTO users(name,email,password_hash,role,bank_id,branch_id) VALUES(?,?,?,?,?,?)');
    const banks = [
        { name: 'State Bank of India', code: 'SBI', liquidity: 1250000000, required: 800000000 },
        { name: 'Canara Bank', code: 'CAN', liquidity: 920000000, required: 600000000 },
        { name: 'HDFC Bank', code: 'HDFC', liquidity: 1550000000, required: 1000000000 },
        { name: 'ICICI Bank', code: 'ICICI', liquidity: 1320000000, required: 900000000 },
        { name: 'Bank of Baroda', code: 'BOB', liquidity: 780000000, required: 500000000 }
    ];
    const bankIds = [];
    for (const bank of banks) {
        const result = database_1.db.prepare('INSERT INTO banks(name,code,available_liquidity,required_liquidity) VALUES(?,?,?,?)')
            .run(bank.name, bank.code, bank.liquidity, bank.required);
        bankIds.push(Number(result.lastInsertRowid));
    }
    const branchNames = [
        ['SBI MG Road', 'SBI Indiranagar', 'SBI Whitefield'],
        ['Canara Central', 'Canara Jayanagar', 'Canara Yelahanka'],
        ['HDFC Brigade Road', 'HDFC Koramangala', 'HDFC Electronic City'],
        ['ICICI Residency Road', 'ICICI Malleshwaram', 'ICICI Marathahalli'],
        ['BoB Richmond Road', 'BoB Rajajinagar', 'BoB Hebbal']
    ];
    const locations = [
        { address: 'MG Road, Bengaluru', lat: 12.9751, lng: 77.6050 },
        { address: 'Indiranagar, Bengaluru', lat: 12.9784, lng: 77.6408 },
        { address: 'Whitefield, Bengaluru', lat: 12.9698, lng: 77.7499 },
        { address: 'Jayanagar, Bengaluru', lat: 12.9250, lng: 77.5838 },
        { address: 'Yelahanka, Bengaluru', lat: 13.1007, lng: 77.5963 },
        { address: 'Koramangala, Bengaluru', lat: 12.9352, lng: 77.6245 },
        { address: 'Electronic City, Bengaluru', lat: 12.8452, lng: 77.6602 },
        { address: 'Malleshwaram, Bengaluru', lat: 13.0035, lng: 77.5700 },
        { address: 'Marathahalli, Bengaluru', lat: 12.9591, lng: 77.6974 },
        { address: 'Richmond Road, Bengaluru', lat: 12.9653, lng: 77.6014 },
        { address: 'Rajajinagar, Bengaluru', lat: 13.0108, lng: 77.5550 },
        { address: 'Hebbal, Bengaluru', lat: 13.0358, lng: 77.5970 },
        { address: 'Church Street, Bengaluru', lat: 12.9756, lng: 77.6050 },
        { address: 'Banashankari, Bengaluru', lat: 12.9255, lng: 77.5468 },
        { address: 'Kengeri, Bengaluru', lat: 12.9177, lng: 77.4838 }
    ];
    const branchIds = [];
    const branchInsert = database_1.db.prepare(`INSERT INTO branches
  (bank_id,name,address,latitude,longitude,cash_available,minimum_reserve,operational_reserve,expected_inflows,expected_outflows)
  VALUES(?,?,?,?,?,?,?,?,?,?)`);
    const denominationsInsert = database_1.db.prepare('INSERT INTO cash_denominations(branch_id,denomination,note_count) VALUES(?,?,?)');
    for (let bankIndex = 0; bankIndex < bankIds.length; bankIndex++) {
        for (let branchIndex = 0; branchIndex < 3; branchIndex++) {
            const globalIndex = bankIndex * 3 + branchIndex;
            const location = locations[globalIndex];
            const cash = globalIndex === 2 ? 620000 : globalIndex === 5 ? 420000 : 3000000 + (globalIndex % 4) * 650000;
            const result = branchInsert.run(bankIds[bankIndex], branchNames[bankIndex][branchIndex], location.address, location.lat, location.lng, cash, 750000, 450000, 350000, 500000);
            const id = Number(result.lastInsertRowid);
            branchIds.push(id);
            for (const [denomination, count] of [[500, 3000], [200, 1500], [100, 2000], [50, 1000], [20, 800], [10, 1000]]) {
                denominationsInsert.run(id, denomination, globalIndex === 2 ? Math.floor(count / 4) : count);
            }
        }
    }
    const customerIds = [];
    for (let i = 0; i < 18; i++) {
        const name = i === 0 ? 'Aarav Sharma' : `Demo Customer ${String(i).padStart(2, '0')}`;
        const email = i === 0 ? 'customer@liquiditylink.demo' : `customer${i + 1}@liquiditylink.demo`;
        const result = insertUser.run(name, email, hash, 'customer', null, null);
        customerIds.push(Number(result.lastInsertRowid));
    }
    for (let i = 0; i < bankIds.length; i++) {
        insertUser.run(`${banks[i].code} Bank Admin`, `bank${i + 1}@liquidflow.demo`, hash, 'bank_admin', bankIds[i], null);
    }
    insertUser.run('SBI Bank Administrator', 'bank@liquidflow.demo', hash, 'bank_admin', bankIds[0], null);
    insertUser.run('SBI Branch Manager', 'branch@liquidflow.demo', hash, 'branch_manager', bankIds[0], branchIds[0]);
    insertUser.run('SBI Bank Administrator (Legacy Demo)', 'bank@liquiditylink.demo', hash, 'bank_admin', bankIds[0], null);
    insertUser.run('SBI Branch Administrator (Legacy Demo)', 'branch@liquiditylink.demo', hash, 'branch_admin', bankIds[0], branchIds[0]);
    insertUser.run('Cash Operations Manager', 'ops@liquidflow.demo', hash, 'cash_ops', bankIds[0], null);
    insertUser.run('Platform Administrator', 'platform@liquidflow.demo', hash, 'platform_admin', null, null);
    insertUser.run('Platform Administrator (Legacy Demo)', 'platform@liquiditylink.demo', hash, 'platform_admin', null, null);
    const driverIds = [];
    for (let i = 0; i < 5; i++) {
        const driver = insertUser.run(`Fleet Driver ${i + 1}`, `driver${i + 1}@liquidflow.demo`, hash, 'driver', bankIds[0], null);
        driverIds.push(Number(driver.lastInsertRowid));
    }
    const accountInsert = database_1.db.prepare(`INSERT INTO bank_accounts
  (user_id,bank_id,account_number,account_name,account_type,verification_status,withdrawal_limit,balance)
  VALUES(?,?,?,?,?,?,?,?)`);
    const accountIds = [];
    for (let i = 0; i < 20; i++) {
        const customerIndex = i < 3 ? 0 : i - 2;
        const bankIndex = i < 3 ? i : i % 5;
        const result = accountInsert.run(customerIds[customerIndex], bankIds[bankIndex], `•••• ${4821 + i}`, i < 3 ? ['Primary Savings', 'Everyday Savings', 'Salary Account'][i] : 'Savings Account', i === 2 ? 'Current' : 'Savings', 'Verified', 500000, 1250000 - i * 12000);
        accountIds.push(Number(result.lastInsertRowid));
    }
    for (let i = 0; i < 5; i++) {
        const bankId = bankIds[i];
        const fundingInsert = database_1.db.prepare(`INSERT INTO funding_options
    (bank_id,name,available_amount,estimated_cost,available_by,eligible,collateral) VALUES(?,?,?,?,?,?,?)`);
        fundingInsert.run(bankId, 'Interbank borrowing', 30000000, 18000, '1:30 PM', 1, 'Unsecured');
        fundingInsert.run(bankId, 'Secured repo funding', 40000000, 25000, '1:00 PM', 1, 'Government securities');
        fundingInsert.run(bankId, 'Credit facility', 20000000, 22000, '2:30 PM', 1, 'Bank guarantee');
        database_1.db.prepare(`INSERT INTO alerts(bank_id,branch_id,severity,category,description,recommended_action,status)
    VALUES(?,?,?,?,?,?,?)`).run(bankId, branchIds[i * 3 + 2], 'Critical', 'Cash shortage', `${branchNames[i][2]} is below its configured minimum reserve.`, 'Review cash redistribution recommendations.', 'Open');
    }
    const historical = database_1.db.prepare('INSERT INTO withdrawal_history(branch_id,amount,demand_date,replenishment) VALUES(?,?,?,?)');
    for (let branchIndex = 0; branchIndex < branchIds.length; branchIndex++) {
        for (let day = 1; day <= 35; day++) {
            const date = new Date();
            date.setDate(date.getDate() - day);
            const weekendFactor = [0, 6].includes(date.getDay()) ? 0.72 : 1;
            const monthEndFactor = date.getDate() >= 26 ? 1.35 : 1;
            const amount = Math.round((380000 + (branchIndex % 3) * 75000) * weekendFactor * monthEndFactor);
            historical.run(branchIds[branchIndex], amount, date.toISOString().slice(0, 10), day % 7 === 0 ? 1 : 0);
        }
    }
    const vanInsert = database_1.db.prepare('INSERT INTO cash_vans(bank_id,vehicle_code,capacity,status,driver_id,latitude,longitude,last_gps_at) VALUES(?,?,?,?,?,?,?,CURRENT_TIMESTAMP)');
    for (let i = 0; i < 5; i++) {
        const branch = locations[i];
        vanInsert.run(bankIds[0], `LL-VAN-${String(i + 1).padStart(2, '0')}`, 5000000, 'Available', driverIds[i], branch.lat, branch.lng);
    }
    const requestInsert = database_1.db.prepare(`INSERT INTO customer_requests
  (public_id,customer_id,account_id,bank_id,branch_id,amount,purpose,urgency,status,required_denominations)
  VALUES(?,?,?,?,?,?,?,?,?,?)`);
    for (let i = 0; i < 10; i++) {
        const bankIndex = i % 5;
        const accountIndex = i;
        const customerIndex = i < 3 ? 0 : i - 2;
        const branchId = branchIds[bankIndex * 3 + (i % 3)];
        const id = requestInsert.run(`LF-DEMO-${String(i + 1).padStart(4, '0')}`, customerIds[customerIndex], accountIds[accountIndex], bankIds[bankIndex], branchId, [50000, 25000, 100000][i % 3], 'Personal/Household', i % 4 === 0 ? 'Urgent' : 'Normal', 'Pending', JSON.stringify({ 500: Math.floor([50000, 25000, 100000][i % 3] / 500) })).lastInsertRowid;
        database_1.db.prepare('INSERT INTO request_history(request_id,status,note) VALUES(?,?,?)').run(id, 'Pending', 'Seeded demonstration request');
    }
    console.log('LIQUIDFLOW demo data created: 5 banks, 15 branches, 20 accounts, 10 pending requests, 5 vans, 5 drivers.');
    console.log('Password for all demo users: Demo@123');
}
if (require.main === module)
    resetAndSeed();

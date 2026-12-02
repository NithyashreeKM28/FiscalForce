"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.db = void 0;
exports.initializeDatabase = initializeDatabase;
const better_sqlite3_1 = __importDefault(require("better-sqlite3"));
const path_1 = __importDefault(require("path"));
exports.db = new better_sqlite3_1.default(path_1.default.join(process.cwd(), 'liquiditylink.db'));
exports.db.pragma('journal_mode = WAL');
exports.db.pragma('foreign_keys = ON');
function initializeDatabase() {
    exports.db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL,
      bank_id INTEGER,
      branch_id INTEGER,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS banks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      code TEXT UNIQUE NOT NULL,
      available_liquidity INTEGER NOT NULL DEFAULT 0,
      required_liquidity INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS branches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bank_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      address TEXT,
      latitude REAL,
      longitude REAL,
      cash_available INTEGER NOT NULL DEFAULT 0,
      minimum_reserve INTEGER NOT NULL DEFAULT 0,
      operational_reserve INTEGER NOT NULL DEFAULT 0,
      expected_inflows INTEGER NOT NULL DEFAULT 0,
      expected_outflows INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY(bank_id) REFERENCES banks(id)
    );
    CREATE TABLE IF NOT EXISTS bank_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      bank_id INTEGER NOT NULL,
      account_number TEXT NOT NULL,
      account_name TEXT NOT NULL,
      account_type TEXT NOT NULL DEFAULT 'Savings',
      verification_status TEXT NOT NULL DEFAULT 'Verified',
      withdrawal_limit INTEGER NOT NULL DEFAULT 1000000,
      balance INTEGER NOT NULL DEFAULT 0,
      UNIQUE(bank_id, account_number),
      FOREIGN KEY(user_id) REFERENCES users(id),
      FOREIGN KEY(bank_id) REFERENCES banks(id)
    );
    CREATE TABLE IF NOT EXISTS customer_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      public_id TEXT UNIQUE NOT NULL,
      customer_id INTEGER NOT NULL,
      account_id INTEGER NOT NULL,
      bank_id INTEGER NOT NULL,
      branch_id INTEGER,
      amount INTEGER NOT NULL,
      purpose TEXT NOT NULL,
      urgency TEXT NOT NULL DEFAULT 'Normal',
      status TEXT NOT NULL DEFAULT 'Pending',
      estimated_time TEXT,
      response_reason TEXT,
      collection_token TEXT,
      scheduled_at TEXT,
      required_denominations TEXT NOT NULL DEFAULT '{}',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(customer_id) REFERENCES users(id),
      FOREIGN KEY(account_id) REFERENCES bank_accounts(id),
      FOREIGN KEY(bank_id) REFERENCES banks(id),
      FOREIGN KEY(branch_id) REFERENCES branches(id)
    );
    CREATE TABLE IF NOT EXISTS request_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id INTEGER NOT NULL,
      status TEXT NOT NULL,
      note TEXT,
      actor_id INTEGER,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(request_id) REFERENCES customer_requests(id)
    );
    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(user_id) REFERENCES users(id)
    );
    CREATE TABLE IF NOT EXISTS alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bank_id INTEGER NOT NULL,
      branch_id INTEGER,
      severity TEXT NOT NULL,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      recommended_action TEXT,
      status TEXT NOT NULL DEFAULT 'Open',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(bank_id) REFERENCES banks(id),
      FOREIGN KEY(branch_id) REFERENCES branches(id)
    );
    CREATE TABLE IF NOT EXISTS funding_options (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bank_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      available_amount INTEGER NOT NULL,
      estimated_cost INTEGER NOT NULL,
      available_by TEXT NOT NULL,
      eligible INTEGER NOT NULL DEFAULT 1,
      collateral TEXT,
      FOREIGN KEY(bank_id) REFERENCES banks(id)
    );
    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_id INTEGER,
      bank_id INTEGER,
      action TEXT NOT NULL,
      entity_type TEXT,
      entity_id TEXT,
      details TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS cash_denominations (
      branch_id INTEGER NOT NULL,
      denomination INTEGER NOT NULL,
      note_count INTEGER NOT NULL DEFAULT 0 CHECK(note_count >= 0),
      PRIMARY KEY(branch_id, denomination),
      FOREIGN KEY(branch_id) REFERENCES branches(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS cash_reservations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id INTEGER NOT NULL UNIQUE,
      branch_id INTEGER NOT NULL,
      amount INTEGER NOT NULL CHECK(amount > 0),
      denominations TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'Reserved',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(request_id) REFERENCES customer_requests(id),
      FOREIGN KEY(branch_id) REFERENCES branches(id)
    );
    CREATE TABLE IF NOT EXISTS request_documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id INTEGER NOT NULL,
      customer_id INTEGER NOT NULL,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL UNIQUE,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(request_id) REFERENCES customer_requests(id),
      FOREIGN KEY(customer_id) REFERENCES users(id)
    );
    CREATE TABLE IF NOT EXISTS cash_vans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bank_id INTEGER NOT NULL,
      vehicle_code TEXT NOT NULL,
      capacity INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'Available',
      driver_id INTEGER,
      latitude REAL,
      longitude REAL,
      last_gps_at TEXT,
      FOREIGN KEY(bank_id) REFERENCES banks(id),
      FOREIGN KEY(driver_id) REFERENCES users(id)
    );
    CREATE TABLE IF NOT EXISTS cash_transfers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      public_id TEXT UNIQUE NOT NULL,
      bank_id INTEGER NOT NULL,
      source_branch_id INTEGER NOT NULL,
      destination_branch_id INTEGER NOT NULL,
      amount INTEGER NOT NULL CHECK(amount > 0),
      status TEXT NOT NULL DEFAULT 'Proposed',
      vehicle_id INTEGER,
      driver_id INTEGER,
      approved_by INTEGER,
      created_by INTEGER NOT NULL,
      delay_reason TEXT,
      source_denominations TEXT NOT NULL DEFAULT '{}',
      destination_denominations TEXT NOT NULL DEFAULT '{}',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(bank_id) REFERENCES banks(id),
      FOREIGN KEY(source_branch_id) REFERENCES branches(id),
      FOREIGN KEY(destination_branch_id) REFERENCES branches(id),
      FOREIGN KEY(vehicle_id) REFERENCES cash_vans(id),
      FOREIGN KEY(driver_id) REFERENCES users(id)
    );
    CREATE TABLE IF NOT EXISTS cash_transfer_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transfer_id INTEGER NOT NULL,
      event TEXT NOT NULL,
      amount INTEGER NOT NULL,
      details TEXT,
      actor_id INTEGER,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(transfer_id) REFERENCES cash_transfers(id)
    );
    CREATE TABLE IF NOT EXISTS gps_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      vehicle_id INTEGER NOT NULL,
      transfer_id INTEGER,
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      source TEXT NOT NULL DEFAULT 'simulated',
      recorded_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(vehicle_id) REFERENCES cash_vans(id),
      FOREIGN KEY(transfer_id) REFERENCES cash_transfers(id)
    );
    CREATE TABLE IF NOT EXISTS withdrawal_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      branch_id INTEGER NOT NULL,
      amount INTEGER NOT NULL,
      demand_date TEXT NOT NULL,
      replenishment INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY(branch_id) REFERENCES branches(id)
    );
  `);
    const addColumn = (table, column, definition) => {
        const columns = exports.db.prepare(`PRAGMA table_info(${table})`).all();
        if (!columns.some(item => item.name === column))
            exports.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    };
    addColumn('branches', 'operational_reserve', 'INTEGER NOT NULL DEFAULT 0');
    addColumn('branches', 'expected_inflows', 'INTEGER NOT NULL DEFAULT 0');
    addColumn('branches', 'expected_outflows', 'INTEGER NOT NULL DEFAULT 0');
    addColumn('bank_accounts', 'account_type', "TEXT NOT NULL DEFAULT 'Savings'");
    addColumn('bank_accounts', 'verification_status', "TEXT NOT NULL DEFAULT 'Verified'");
    addColumn('bank_accounts', 'withdrawal_limit', 'INTEGER NOT NULL DEFAULT 1000000');
    addColumn('customer_requests', 'scheduled_at', 'TEXT');
    addColumn('customer_requests', 'required_denominations', "TEXT NOT NULL DEFAULT '{}'");
    addColumn('cash_reservations', 'denominations', "TEXT NOT NULL DEFAULT '{}'");
    addColumn('cash_transfers', 'delay_reason', 'TEXT');
    exports.db.exec(`
    CREATE INDEX IF NOT EXISTS idx_request_bank_status ON customer_requests(bank_id,status);
    CREATE INDEX IF NOT EXISTS idx_request_customer ON customer_requests(customer_id,created_at);
    CREATE INDEX IF NOT EXISTS idx_transfer_bank_status ON cash_transfers(bank_id,status);
    CREATE INDEX IF NOT EXISTS idx_gps_vehicle_time ON gps_history(vehicle_id,recorded_at);
  `);
}

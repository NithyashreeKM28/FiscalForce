"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
require("dotenv/config");
const express_1 = __importDefault(require("express"));
const cors_1 = __importDefault(require("cors"));
const bcryptjs_1 = __importDefault(require("bcryptjs"));
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const http_1 = require("http");
const socket_io_1 = require("socket.io");
const zod_1 = require("zod");
const multer_1 = __importDefault(require("multer"));
const path_1 = __importDefault(require("path"));
const crypto_1 = __importDefault(require("crypto"));
const fs_1 = __importDefault(require("fs"));
const helmet_1 = __importDefault(require("helmet"));
const express_rate_limit_1 = __importDefault(require("express-rate-limit"));
const database_1 = require("./database");
const seed_1 = require("./seed");
(0, database_1.initializeDatabase)();
const app = (0, express_1.default)();
const httpServer = (0, http_1.createServer)(app);
const io = new socket_io_1.Server(httpServer, { cors: { origin: process.env.CORS_ORIGIN || 'http://localhost:5173' } });
const port = Number(process.env.PORT || 4000);
if (!process.env.JWT_SECRET && process.env.NODE_ENV === 'production')
    throw new Error('JWT_SECRET must be configured in production');
const secret = process.env.JWT_SECRET || 'local-development-only-secret';
io.use((socket, next) => {
    const token = socket.handshake.auth.token;
    if (typeof token !== 'string')
        return next(new Error('Authentication required'));
    try {
        socket.data.user = jsonwebtoken_1.default.verify(token, secret);
        next();
    }
    catch {
        next(new Error('Invalid or expired session'));
    }
});
app.use((0, helmet_1.default)());
app.use((0, cors_1.default)({ origin: process.env.CORS_ORIGIN || 'http://localhost:5173' }));
app.use(express_1.default.json({ limit: '1mb' }));
const authenticationLimiter = (0, express_rate_limit_1.default)({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });
const uploadDirectory = path_1.default.join(process.cwd(), 'uploads');
fs_1.default.mkdirSync(uploadDirectory, { recursive: true });
const upload = (0, multer_1.default)({
    storage: multer_1.default.diskStorage({
        destination: uploadDirectory,
        filename: (_req, file, callback) => callback(null, `${crypto_1.default.randomUUID()}${path_1.default.extname(file.originalname).toLowerCase()}`)
    }),
    limits: { fileSize: 5 * 1024 * 1024, files: 3 },
    fileFilter: (_req, file, callback) => {
        const allowed = new Map([['application/pdf', '.pdf'], ['image/jpeg', '.jpg'], ['image/png', '.png']]);
        if (allowed.get(file.mimetype) !== path_1.default.extname(file.originalname).toLowerCase()) {
            callback(new Error('Only PDF, JPG and PNG documents are accepted'));
            return;
        }
        callback(null, true);
    }
});
app.get('/api/requests/:id/documents', auth, (req, res) => {
    const request = database_1.db.prepare('SELECT customer_id FROM customer_requests WHERE id=?').get(req.params.id);
    if (!request || request.customer_id !== req.user.id)
        return res.status(404).json({ error: 'Request not found' });
    res.json(database_1.db.prepare('SELECT id,original_name,mime_type,size_bytes,created_at FROM request_documents WHERE request_id=? AND customer_id=? ORDER BY created_at').all(req.params.id, req.user.id));
});
app.get('/api/requests/:id/collection-token', auth, (req, res) => {
    const request = database_1.db.prepare(`SELECT public_id,status,collection_token,amount FROM customer_requests WHERE id=? AND customer_id=?`).get(req.params.id, req.user.id);
    if (!request)
        return res.status(404).json({ error: 'Request not found' });
    if (!['Ready for Collection', 'Approved'].includes(request.status))
        return res.status(409).json({ error: 'Collection token is not available yet' });
    res.json({ requestId: request.public_id, token: request.collection_token, amount: request.amount });
});
function auth(req, res, next) {
    const token = req.headers.authorization?.replace('Bearer ', '');
    if (!token)
        return res.status(401).json({ error: 'Authentication required' });
    try {
        req.user = jsonwebtoken_1.default.verify(token, secret);
        next();
    }
    catch {
        res.status(401).json({ error: 'Invalid or expired session' });
    }
}
function bankScope(req, res, next) {
    if (!req.user || !['bank_admin', 'branch_admin', 'branch_manager', 'cash_ops'].includes(req.user.role)) {
        return res.status(403).json({ error: 'Bank access required' });
    }
    next();
}
function audit(actorId, bankId, action, entityType, entityId, details) {
    database_1.db.prepare('INSERT INTO audit_logs(actor_id,bank_id,action,entity_type,entity_id,details) VALUES(?,?,?,?,?,?)')
        .run(actorId, bankId, action, entityType, entityId, JSON.stringify(details));
}
function notify(userId, title, message) {
    database_1.db.prepare('INSERT INTO notifications(user_id,title,message) VALUES(?,?,?)').run(userId, title, message);
    io.to(`user:${userId}`).emit('notification', { title, message });
}
function commitments(branchId) {
    const requests = database_1.db.prepare("SELECT COALESCE(SUM(amount),0) amount FROM cash_reservations WHERE branch_id=? AND status='Reserved'").get(branchId);
    const transfers = database_1.db.prepare("SELECT COALESCE(SUM(amount),0) amount FROM cash_transfers WHERE source_branch_id=? AND status IN ('Approved','Loading')").get(branchId);
    return requests.amount + transfers.amount;
}
function accountCommitments(accountId) {
    const result = database_1.db.prepare(`SELECT COALESCE(SUM(cr.amount),0) amount FROM cash_reservations cr
    JOIN customer_requests r ON r.id=cr.request_id WHERE r.account_id=? AND cr.status='Reserved'`).get(accountId);
    return result.amount;
}
function allocatable(branch, branchId) {
    return Math.max(0, branch.cash_available - Math.max(branch.operational_reserve || 0, branch.minimum_reserve) - commitments(branchId));
}
function denominationCheck(branchId, request, amount, ignoreRequestId, ignoreTransferId) {
    const total = Object.entries(request).reduce((sum, [denomination, count]) => sum + Number(denomination) * count, 0);
    if (total !== amount)
        return { valid: false, reason: 'Requested denomination total must exactly match the withdrawal amount' };
    const rows = database_1.db.prepare('SELECT denomination,note_count FROM cash_denominations WHERE branch_id=?').all(branchId);
    const inventory = new Map(rows.map(row => [row.denomination, row.note_count]));
    const activeRequests = database_1.db.prepare("SELECT request_id,denominations FROM cash_reservations WHERE branch_id=? AND status='Reserved'").all(branchId);
    for (const reservation of activeRequests) {
        if (reservation.request_id === ignoreRequestId)
            continue;
        const reserved = JSON.parse(reservation.denominations || '{}');
        for (const [denomination, count] of Object.entries(reserved))
            inventory.set(Number(denomination), (inventory.get(Number(denomination)) || 0) - count);
    }
    const activeTransfers = database_1.db.prepare("SELECT id,source_denominations FROM cash_transfers WHERE source_branch_id=? AND status IN ('Approved','Loading')").all(branchId);
    for (const transfer of activeTransfers) {
        if (transfer.id === ignoreTransferId)
            continue;
        const reserved = JSON.parse(transfer.source_denominations || '{}');
        for (const [denomination, count] of Object.entries(reserved))
            inventory.set(Number(denomination), (inventory.get(Number(denomination)) || 0) - count);
    }
    for (const [denomination, count] of Object.entries(request)) {
        if (!Number.isInteger(count) || count < 0 || count > (inventory.get(Number(denomination)) || 0)) {
            return { valid: false, reason: `Insufficient ₹${denomination} denomination inventory` };
        }
    }
    return { valid: true };
}
function denominationPlan(branchId, amount) {
    const rows = database_1.db.prepare('SELECT denomination,note_count FROM cash_denominations WHERE branch_id=? ORDER BY denomination DESC').all(branchId);
    const reserved = {};
    const requests = database_1.db.prepare("SELECT denominations FROM cash_reservations WHERE branch_id=? AND status='Reserved'").all(branchId);
    const transfers = database_1.db.prepare("SELECT source_denominations FROM cash_transfers WHERE source_branch_id=? AND status IN ('Approved','Loading')").all(branchId);
    for (const item of [...requests.map(row => row.denominations), ...transfers.map(row => row.source_denominations)]) {
        for (const [denomination, count] of Object.entries(JSON.parse(item || '{}')))
            reserved[Number(denomination)] = (reserved[Number(denomination)] || 0) + count;
    }
    let remaining = amount;
    const plan = {};
    for (const row of rows) {
        const available = Math.max(0, row.note_count - (reserved[row.denomination] || 0));
        const count = Math.min(available, Math.floor(remaining / row.denomination));
        if (count > 0)
            plan[String(row.denomination)] = count;
        remaining -= count * row.denomination;
    }
    return remaining === 0 ? plan : null;
}
function assertTransferBank(user, transfer) {
    return Boolean(user && transfer && user.bankId === transfer.bank_id
        && (!user.branchId || [transfer.source_branch_id, transfer.destination_branch_id].includes(user.branchId)));
}
function assertRequestBranch(user, request) {
    return Boolean(user && request && user.bankId === request.bank_id && (!user.branchId || user.branchId === request.branch_id));
}
function requireBankFinancialRole(req, res) {
    if (!['bank_admin', 'cash_ops'].includes(req.user?.role || '')) {
        res.status(403).json({ error: 'Bank finance or cash-operations authorization required' });
        return false;
    }
    return true;
}
app.get('/api/health', (_req, res) => res.json({ status: 'ok', service: 'LIQUIDFLOW Middleware', simulation: true }));
app.post('/api/auth/register', authenticationLimiter, (req, res) => {
    const parsed = zod_1.z.object({ name: zod_1.z.string().min(2), email: zod_1.z.string().email(), password: zod_1.z.string().min(8) }).safeParse(req.body);
    if (!parsed.success)
        return res.status(400).json({ error: 'Invalid registration details', issues: parsed.error.issues });
    const existing = database_1.db.prepare('SELECT id FROM users WHERE email=?').get(parsed.data.email);
    if (existing)
        return res.status(409).json({ error: 'Email already registered' });
    const result = database_1.db.prepare('INSERT INTO users(name,email,password_hash,role) VALUES(?,?,?,?)')
        .run(parsed.data.name, parsed.data.email, bcryptjs_1.default.hashSync(parsed.data.password, 10), 'customer');
    const user = database_1.db.prepare('SELECT id,name,email,role,bank_id,branch_id FROM users WHERE id=?').get(result.lastInsertRowid);
    const token = jsonwebtoken_1.default.sign({ id: Number(result.lastInsertRowid), role: 'customer', bankId: null, branchId: null }, secret, { expiresIn: '8h' });
    res.status(201).json({ token, user });
});
app.post('/api/auth/login', authenticationLimiter, (req, res) => {
    const parsed = zod_1.z.object({ email: zod_1.z.string().email(), password: zod_1.z.string().min(1) }).safeParse(req.body);
    if (!parsed.success)
        return res.status(400).json({ error: 'Invalid credentials' });
    const user = database_1.db.prepare('SELECT * FROM users WHERE email=?').get(parsed.data.email);
    if (!user || !bcryptjs_1.default.compareSync(parsed.data.password, user.password_hash)) {
        return res.status(401).json({ error: 'Invalid email or password' });
    }
    const token = jsonwebtoken_1.default.sign({ id: user.id, role: user.role, bankId: user.bank_id, branchId: user.branch_id }, secret, { expiresIn: '8h' });
    res.json({ token, user: { id: user.id, name: user.name, email: user.email, role: user.role, bankId: user.bank_id, branchId: user.branch_id } });
});
app.get('/api/auth/me', auth, (req, res) => {
    const user = database_1.db.prepare('SELECT id,name,email,role,bank_id,branch_id FROM users WHERE id=?').get(req.user.id);
    res.json(user);
});
app.get('/api/customers/accounts', auth, (req, res) => {
    if (req.user.role !== 'customer')
        return res.status(403).json({ error: 'Customer access required' });
    const accounts = database_1.db.prepare(`
    SELECT ba.id,ba.account_number,ba.account_name,ba.account_type,ba.verification_status,ba.withdrawal_limit,ba.balance,b.id bank_id,b.name bank_name,b.code bank_code
    FROM bank_accounts ba JOIN banks b ON b.id=ba.bank_id WHERE ba.user_id=? ORDER BY b.name
  `).all(req.user.id);
    res.json(accounts);
});
app.get('/api/banks', auth, (_req, res) => {
    res.json(database_1.db.prepare('SELECT id,name,code FROM banks ORDER BY name').all());
});
app.post('/api/customers/accounts', auth, (req, res) => {
    if (req.user.role !== 'customer')
        return res.status(403).json({ error: 'Customer access required' });
    const parsed = zod_1.z.object({
        bankId: zod_1.z.number().int().positive(),
        accountNumber: zod_1.z.string().regex(/^\d{8,18}$/),
        accountName: zod_1.z.string().min(2),
        accountType: zod_1.z.enum(['Savings', 'Current'])
    }).safeParse(req.body);
    if (!parsed.success)
        return res.status(400).json({ error: 'Invalid simulated account details', issues: parsed.error.issues });
    const bank = database_1.db.prepare('SELECT id FROM banks WHERE id=?').get(parsed.data.bankId);
    if (!bank)
        return res.status(404).json({ error: 'Participating bank not found' });
    try {
        const account = database_1.db.prepare(`INSERT INTO bank_accounts(user_id,bank_id,account_number,account_name,account_type,verification_status,withdrawal_limit,balance)
      VALUES(?,?,?,?,?,'Verified',500000,600000)`).run(req.user.id, parsed.data.bankId, `•••• ${parsed.data.accountNumber.slice(-4)}`, parsed.data.accountName, parsed.data.accountType);
        audit(req.user.id, parsed.data.bankId, 'ACCOUNT_LINKED', 'bank_account', String(account.lastInsertRowid), { simulation: true });
        res.status(201).json(database_1.db.prepare(`SELECT ba.id,ba.account_number,ba.account_name,ba.account_type,ba.verification_status,ba.withdrawal_limit,ba.balance,b.id bank_id,b.name bank_name,b.code bank_code
      FROM bank_accounts ba JOIN banks b ON b.id=ba.bank_id WHERE ba.id=?`).get(account.lastInsertRowid));
    }
    catch (error) {
        if (error instanceof Error && error.message.includes('UNIQUE'))
            return res.status(409).json({ error: 'This account is already linked' });
        throw error;
    }
});
app.delete('/api/customers/accounts/:id', auth, (req, res) => {
    const account = database_1.db.prepare('SELECT id FROM bank_accounts WHERE id=? AND user_id=?').get(req.params.id, req.user.id);
    if (!account)
        return res.status(404).json({ error: 'Linked account not found' });
    const active = database_1.db.prepare("SELECT id FROM customer_requests WHERE account_id=? AND status IN ('Submitted','Pending','Under Review','Approved','Ready for Collection')").get(req.params.id);
    if (active)
        return res.status(409).json({ error: 'Account has an active cash request' });
    database_1.db.prepare('DELETE FROM bank_accounts WHERE id=?').run(req.params.id);
    res.status(204).end();
});
app.get('/api/customer/branches', auth, (req, res) => {
    const bankId = Number(req.query.bankId);
    if (!Number.isInteger(bankId))
        return res.status(400).json({ error: 'bankId is required' });
    if (req.user.role === 'customer' && !database_1.db.prepare('SELECT id FROM bank_accounts WHERE user_id=? AND bank_id=?').get(req.user.id, bankId))
        return res.status(403).json({ error: 'Link an account with this bank before viewing branch availability' });
    const rows = database_1.db.prepare('SELECT id,bank_id,name,address,latitude,longitude,cash_available,minimum_reserve,operational_reserve FROM branches WHERE bank_id=?').all(bankId);
    res.json(rows.map(branch => {
        const available = allocatable(branch, branch.id);
        return { id: branch.id, bankId: branch.bank_id, name: branch.name, address: branch.address, latitude: branch.latitude, longitude: branch.longitude,
            availability: available >= 500000 ? 'Good' : available >= 100000 ? 'Limited' : 'Low',
            availabilityScore: Math.max(0, Math.min(100, Math.round(available / 500000 * 100))) };
    }));
});
app.patch('/api/requests/:id/branch', auth, (req, res) => {
    const parsed = zod_1.z.number().int().positive().safeParse(req.body.branchId);
    if (!parsed.success)
        return res.status(400).json({ error: 'Valid branchId is required' });
    const request = database_1.db.prepare('SELECT * FROM customer_requests WHERE id=? AND customer_id=?').get(req.params.id, req.user.id);
    if (!request)
        return res.status(404).json({ error: 'Request not found' });
    if (!['Submitted', 'Pending', 'Under Review'].includes(request.status))
        return res.status(409).json({ error: 'Branch cannot be changed after bank approval' });
    const branch = database_1.db.prepare('SELECT * FROM branches WHERE id=? AND bank_id=?').get(parsed.data, request.bank_id);
    if (!branch)
        return res.status(400).json({ error: 'Branch must belong to the requested bank' });
    const available = allocatable(branch, branch.id);
    database_1.db.prepare('UPDATE customer_requests SET branch_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(branch.id, request.id);
    database_1.db.prepare('INSERT INTO request_history(request_id,status,note,actor_id) VALUES(?,?,?,?)').run(request.id, request.status, `Customer selected ${branch.name}; indicative availability ${available >= request.amount ? 'sufficient' : 'insufficient'}`, req.user.id);
    audit(req.user.id, request.bank_id, 'ALTERNATIVE_BRANCH_SELECTED', 'customer_request', request.public_id, { branchId: branch.id });
    io.to(`user:${req.user.id}`).to(`bank:${request.bank_id}`).emit('request-update', { requestId: request.public_id, status: request.status, branchId: branch.id });
    res.json({ id: request.id, branchId: branch.id, branchName: branch.name, availability: available >= request.amount ? 'Good' : 'Limited' });
});
app.post('/api/requests/:id/documents', auth, upload.single('document'), (req, res) => {
    if (req.user.role !== 'customer')
        return res.status(403).json({ error: 'Customer access required' });
    const request = database_1.db.prepare('SELECT id FROM customer_requests WHERE id=? AND customer_id=?').get(req.params.id, req.user.id);
    if (!request) {
        if (req.file)
            fs_1.default.unlinkSync(req.file.path);
        return res.status(404).json({ error: 'Request not found' });
    }
    if (!req.file)
        return res.status(400).json({ error: 'Select a PDF, JPG or PNG document' });
    const signature = fs_1.default.readFileSync(req.file.path).subarray(0, 8);
    const validSignature = req.file.mimetype === 'application/pdf' ? signature.subarray(0, 5).toString() === '%PDF-'
        : req.file.mimetype === 'image/jpeg' ? signature[0] === 0xff && signature[1] === 0xd8 && signature[2] === 0xff
            : signature.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    if (!validSignature) {
        fs_1.default.unlinkSync(req.file.path);
        return res.status(400).json({ error: 'File contents do not match the permitted document type' });
    }
    const document = database_1.db.prepare(`INSERT INTO request_documents(request_id,customer_id,original_name,stored_name,mime_type,size_bytes)
    VALUES(?,?,?,?,?,?)`).run(req.params.id, req.user.id, path_1.default.basename(req.file.originalname), req.file.filename, req.file.mimetype, req.file.size);
    audit(req.user.id, null, 'DOCUMENT_UPLOADED', 'request_document', String(document.lastInsertRowid), { requestId: req.params.id, mimeType: req.file.mimetype, size: req.file.size });
    res.status(201).json({ id: Number(document.lastInsertRowid), name: path_1.default.basename(req.file.originalname), mimeType: req.file.mimetype, size: req.file.size });
});
app.get('/api/bank/requests/:id/documents', auth, bankScope, (req, res) => {
    const request = database_1.db.prepare('SELECT * FROM customer_requests WHERE id=?').get(req.params.id);
    if (!assertRequestBranch(req.user, request))
        return res.status(404).json({ error: 'Request not found' });
    res.json(database_1.db.prepare('SELECT id,original_name,mime_type,size_bytes,created_at FROM request_documents WHERE request_id=? ORDER BY created_at').all(req.params.id));
});
app.get('/api/bank/documents/:id/download', auth, bankScope, (req, res) => {
    const document = database_1.db.prepare(`SELECT d.*,r.branch_id FROM request_documents d JOIN customer_requests r ON r.id=d.request_id
    WHERE d.id=? AND r.bank_id=?`).get(req.params.id, req.user.bankId);
    if (!document || (req.user.branchId && document.branch_id !== req.user.branchId))
        return res.status(404).json({ error: 'Document not found' });
    res.download(path_1.default.join(uploadDirectory, document.stored_name), document.original_name);
});
app.get('/api/bank/fleet/vehicles', auth, bankScope, (req, res) => {
    const vehicles = database_1.db.prepare(`SELECT v.*,u.name driver_name FROM cash_vans v LEFT JOIN users u ON u.id=v.driver_id WHERE v.bank_id=? ORDER BY v.vehicle_code`).all(req.user.bankId);
    const drivers = database_1.db.prepare("SELECT id,name,email FROM users WHERE bank_id=? AND role='driver' ORDER BY name").all(req.user.bankId);
    res.json({ vehicles, drivers });
});
app.post('/api/platform/reset-demo-data', auth, (req, res) => {
    if (req.user.role !== 'platform_admin')
        return res.status(403).json({ error: 'Platform administrator access required' });
    (0, seed_1.resetAndSeed)();
    io.emit('demo-reset');
    res.json({ message: 'LIQUIDFLOW demonstration data was reset', banks: 5, branches: 15, customerAccounts: 20, pendingRequests: 10, vehicles: 5, drivers: 5 });
});
app.get('/api/platform/summary', auth, (req, res) => {
    if (req.user.role !== 'platform_admin')
        return res.status(403).json({ error: 'Platform administrator access required' });
    const count = (table, where = '') => database_1.db.prepare(`SELECT COUNT(*) count FROM ${table} ${where}`).get().count;
    res.json({
        banks: count('banks'), branches: count('branches'), customers: count('users', "WHERE role='customer'"),
        accounts: count('bank_accounts'), requests: count('customer_requests'), pendingRequests: count('customer_requests', "WHERE status IN ('Submitted','Pending','Under Review')"),
        vans: count('cash_vans'), drivers: count('users', "WHERE role='driver'"), transfers: count('cash_transfers', "WHERE status NOT IN ('Completed','Cancelled')")
    });
});
app.post('/api/availability/compare', auth, (req, res) => {
    const parsed = zod_1.z.object({ amount: zod_1.z.number().positive(), latitude: zod_1.z.number().optional(), longitude: zod_1.z.number().optional() }).safeParse(req.body);
    if (!parsed.success)
        return res.status(400).json({ error: 'Amount is required' });
    const linkedBanks = database_1.db.prepare('SELECT DISTINCT bank_id FROM bank_accounts WHERE user_id=?').all(req.user.id);
    const comparisons = linkedBanks.map(({ bank_id }) => {
        const bank = database_1.db.prepare('SELECT id,name FROM banks WHERE id=?').get(bank_id);
        const branches = database_1.db.prepare('SELECT * FROM branches WHERE bank_id=?').all(bank_id);
        const candidates = branches.map(branch => {
            const available = allocatable(branch, branch.id);
            const lat = parsed.data.latitude ?? 12.9716;
            const lng = parsed.data.longitude ?? 77.5946;
            const distance = 6371 * 2 * Math.asin(Math.sqrt(Math.sin((branch.latitude - lat) * Math.PI / 360) ** 2 +
                Math.cos(lat * Math.PI / 180) * Math.cos(branch.latitude * Math.PI / 180) * Math.sin((branch.longitude - lng) * Math.PI / 360) ** 2));
            return { ...branch, available, distanceKm: Number(distance.toFixed(1)) };
        }).sort((a, b) => Number(b.available >= parsed.data.amount) - Number(a.available >= parsed.data.amount) || a.distanceKm - b.distanceKm);
        const alternative = candidates[0];
        const canCover = Boolean(alternative && alternative.available >= parsed.data.amount);
        return {
            bankId: bank.id,
            bankName: bank.name,
            available: canCover,
            amountCovered: Math.min(alternative?.available || 0, parsed.data.amount),
            estimatedTime: canCover ? '1-2 hours' : alternative?.available ? 'Same day' : '24-48 hours',
            confidence: canCover ? 92 : alternative?.available ? 76 : 48,
            branch: alternative?.name || 'No suitable branch found',
            branchId: alternative?.id || null,
            distanceKm: alternative?.distanceKm ?? null,
            availabilityScore: canCover ? 92 : alternative?.available ? 76 : 48,
            freshness: 'Simulated live inventory'
        };
    });
    res.json(comparisons);
});
app.post('/api/requests', auth, (req, res) => {
    if (req.user.role !== 'customer')
        return res.status(403).json({ error: 'Customer access required' });
    const parsed = zod_1.z.object({
        accountId: zod_1.z.number().int().positive(),
        branchId: zod_1.z.number().int().positive().optional(),
        amount: zod_1.z.number().int().min(10).refine(value => value % 10 === 0, 'Cash amount must be divisible by ₹10'),
        purpose: zod_1.z.string().min(2).max(200),
        urgency: zod_1.z.enum(['Normal', 'Urgent']),
        scheduledAt: zod_1.z.string().refine(value => !Number.isNaN(Date.parse(value)), 'Invalid collection date').optional(),
        denominations: zod_1.z.record(zod_1.z.string(), zod_1.z.number().int().nonnegative()).default({})
    }).safeParse(req.body);
    if (!parsed.success)
        return res.status(400).json({ error: 'Invalid request details' });
    const account = database_1.db.prepare('SELECT ba.*,b.name bank_name FROM bank_accounts ba JOIN banks b ON b.id=ba.bank_id WHERE ba.id=? AND ba.user_id=?')
        .get(parsed.data.accountId, req.user.id);
    if (!account)
        return res.status(404).json({ error: 'Linked account not found' });
    if (account.verification_status !== 'Verified')
        return res.status(403).json({ error: 'Account is not eligible for cash withdrawal' });
    if (parsed.data.amount > account.withdrawal_limit)
        return res.status(400).json({ error: `Request exceeds the configured ₹${account.withdrawal_limit.toLocaleString('en-IN')} account limit` });
    if (parsed.data.amount > account.balance)
        return res.status(400).json({ error: 'Request exceeds simulated available account balance' });
    const denominationTotal = Object.entries(parsed.data.denominations).reduce((sum, [denomination, count]) => sum + Number(denomination) * count, 0);
    if (Object.keys(parsed.data.denominations).length && denominationTotal !== parsed.data.amount) {
        return res.status(400).json({ error: 'Requested denomination total must match the withdrawal amount' });
    }
    if (parsed.data.branchId) {
        const branch = database_1.db.prepare('SELECT id FROM branches WHERE id=? AND bank_id=?').get(parsed.data.branchId, account.bank_id);
        if (!branch)
            return res.status(400).json({ error: 'Selected branch does not belong to this account bank' });
    }
    const publicId = `LF-${new Date().getFullYear()}-${crypto_1.default.randomBytes(4).toString('hex').toUpperCase()}`;
    const result = database_1.db.transaction(() => {
        const insert = database_1.db.prepare(`INSERT INTO customer_requests(public_id,customer_id,account_id,bank_id,branch_id,amount,purpose,urgency,status)
      VALUES(?,?,?,?,?,?,?,?,'Submitted')`);
        const request = insert.run(publicId, req.user.id, account.id, account.bank_id, parsed.data.branchId || null, parsed.data.amount, parsed.data.purpose, parsed.data.urgency);
        database_1.db.prepare('UPDATE customer_requests SET scheduled_at=?,required_denominations=? WHERE id=?')
            .run(parsed.data.scheduledAt || null, JSON.stringify(parsed.data.denominations), request.lastInsertRowid);
        database_1.db.prepare('INSERT INTO request_history(request_id,status,note,actor_id) VALUES(?,?,?,?)')
            .run(request.lastInsertRowid, 'Submitted', 'Request received by LIQUIDFLOW middleware', req.user.id);
        audit(req.user.id, account.bank_id, 'REQUEST_CREATED', 'customer_request', publicId, { amount: parsed.data.amount, bankId: account.bank_id });
        return request.lastInsertRowid;
    })();
    notify(req.user.id, 'Request submitted', `${publicId} was routed to ${account.bank_name}.`);
    io.to(`bank:${account.bank_id}`).emit('bank-request', { requestId: publicId });
    const request = database_1.db.prepare('SELECT * FROM customer_requests WHERE id=?').get(result);
    const branch = parsed.data.branchId ? database_1.db.prepare('SELECT * FROM branches WHERE id=?').get(parsed.data.branchId) : null;
    const available = branch ? allocatable(branch, branch.id) : 0;
    const alternatives = branch && available < parsed.data.amount
        ? database_1.db.prepare('SELECT * FROM branches WHERE bank_id=? AND id<>?').all(account.bank_id, branch.id).map((candidate) => ({
            id: candidate.id, name: candidate.name, address: candidate.address, availabilityScore: Math.max(0, Math.min(100, Math.round(allocatable(candidate, candidate.id) / parsed.data.amount * 100)))
        })).filter((candidate) => candidate.availabilityScore >= 100)
        : [];
    res.status(201).json({ ...request, branchAvailability: branch ? available >= parsed.data.amount : null, alternativeBranches: alternatives });
});
app.get('/api/requests', auth, (req, res) => {
    if (req.user.role !== 'customer')
        return res.status(403).json({ error: 'Customer access required' });
    const rows = database_1.db.prepare(`
    SELECT r.*,b.name bank_name,br.name branch_name,ba.account_number
    FROM customer_requests r JOIN banks b ON b.id=r.bank_id
    LEFT JOIN branches br ON br.id=r.branch_id JOIN bank_accounts ba ON ba.id=r.account_id
    WHERE r.customer_id=? ORDER BY r.created_at DESC
  `).all(req.user.id);
    res.json(rows);
});
app.get('/api/requests/:id', auth, (req, res) => {
    const request = database_1.db.prepare('SELECT r.*,b.name bank_name,br.name branch_name,ba.account_number FROM customer_requests r JOIN banks b ON b.id=r.bank_id LEFT JOIN branches br ON br.id=r.branch_id JOIN bank_accounts ba ON ba.id=r.account_id WHERE r.id=?').get(req.params.id);
    if (!request)
        return res.status(404).json({ error: 'Request not found' });
    if (req.user.role === 'customer' && request.customer_id !== req.user.id)
        return res.status(403).json({ error: 'Forbidden' });
    if (['bank_admin', 'branch_admin', 'branch_manager', 'cash_ops'].includes(req.user.role) && req.user.bankId !== request.bank_id)
        return res.status(403).json({ error: 'Forbidden' });
    if (!['customer', 'bank_admin', 'branch_admin', 'branch_manager', 'cash_ops', 'platform_admin'].includes(req.user.role))
        return res.status(403).json({ error: 'Forbidden' });
    if (req.user.branchId && req.user.branchId !== request.branch_id)
        return res.status(403).json({ error: 'Assigned branch access only' });
    res.json(request);
});
app.patch('/api/requests/:id/cancel', auth, (req, res) => {
    const request = database_1.db.prepare('SELECT * FROM customer_requests WHERE id=?').get(req.params.id);
    if (!request || request.customer_id !== req.user.id)
        return res.status(404).json({ error: 'Request not found' });
    if (!['Submitted', 'Pending', 'Under Review', 'Cash Availability Checked', 'Approved', 'Ready for Collection'].includes(request.status))
        return res.status(409).json({ error: 'Request cannot be cancelled at this stage' });
    database_1.db.transaction(() => {
        database_1.db.prepare("UPDATE customer_requests SET status='Cancelled',updated_at=CURRENT_TIMESTAMP WHERE id=?").run(request.id);
        database_1.db.prepare('INSERT INTO request_history(request_id,status,note,actor_id) VALUES(?,?,?,?)').run(request.id, 'Cancelled', 'Cancelled by customer', req.user.id);
        database_1.db.prepare("UPDATE cash_reservations SET status='Released' WHERE request_id=? AND status='Reserved'").run(request.id);
        audit(req.user.id, request.bank_id, 'REQUEST_CANCELLED', 'customer_request', request.public_id, { statusBefore: request.status });
    })();
    notify(req.user.id, 'Request cancelled', `${request.public_id} was cancelled.`);
    io.to(`user:${request.customer_id}`).to(`bank:${request.bank_id}`).emit('request-update', { requestId: request.public_id, status: 'Cancelled' });
    res.json({ id: request.id, status: 'Cancelled' });
});
app.get('/api/bank/requests', auth, bankScope, (req, res) => {
    const status = req.query.status;
    const params = [req.user.bankId];
    let where = 'r.bank_id=?';
    if (req.user.branchId) {
        where += ' AND r.branch_id=?';
        params.push(req.user.branchId);
    }
    if (status) {
        where += ' AND r.status=?';
        params.push(status);
    }
    const rows = database_1.db.prepare(`
    SELECT r.*,u.name customer_name,ba.account_number,b.name bank_name,br.name branch_name
    FROM customer_requests r JOIN users u ON u.id=r.customer_id JOIN bank_accounts ba ON ba.id=r.account_id
    JOIN banks b ON b.id=r.bank_id LEFT JOIN branches br ON br.id=r.branch_id
    WHERE ${where} ORDER BY r.created_at DESC
  `).all(...params);
    res.json(rows);
});
app.post('/api/bank/requests/:id/approve', auth, bankScope, (req, res) => {
    const request = database_1.db.prepare('SELECT * FROM customer_requests WHERE id=?').get(req.params.id);
    if (!assertRequestBranch(req.user, request))
        return res.status(404).json({ error: 'Request not found' });
    if (!['Submitted', 'Pending', 'Under Review', 'Cash Availability Checked'].includes(request.status))
        return res.status(409).json({ error: 'Request is not eligible for approval' });
    const branchId = req.body.branchId || request.branch_id;
    const branch = branchId ? database_1.db.prepare('SELECT * FROM branches WHERE id=? AND bank_id=?').get(branchId, req.user.bankId) : null;
    if (!branch)
        return res.status(400).json({ error: 'A valid bank branch is required' });
    const account = database_1.db.prepare('SELECT balance FROM bank_accounts WHERE id=? AND user_id=?').get(request.account_id, request.customer_id);
    if (!account || account.balance - accountCommitments(request.account_id) < request.amount)
        return res.status(409).json({ error: 'Insufficient available account balance after existing withdrawal reservations' });
    if (allocatable(branch, branch.id) < request.amount) {
        const alternatives = database_1.db.prepare('SELECT * FROM branches WHERE bank_id=?').all(request.bank_id).map((candidate) => ({
            id: candidate.id, name: candidate.name, allocatableCash: allocatable(candidate, candidate.id)
        })).filter((candidate) => candidate.allocatableCash >= request.amount);
        return res.status(409).json({ error: 'Insufficient allocatable cash at the selected branch', alternativeBranches: alternatives });
    }
    const requestedDenominations = JSON.parse(request.required_denominations || '{}');
    const denominations = Object.keys(requestedDenominations).length ? requestedDenominations : denominationPlan(branch.id, request.amount);
    if (!denominations)
        return res.status(409).json({ error: 'The branch cannot fulfil the requested amount using its available note denominations' });
    const denominationResult = Object.keys(denominations).length ? denominationCheck(branch.id, denominations, request.amount) : { valid: true };
    if (!denominationResult.valid)
        return res.status(409).json({ error: denominationResult.reason });
    const token = crypto_1.default.randomBytes(18).toString('hex');
    try {
        database_1.db.transaction(() => {
            database_1.db.prepare('INSERT INTO cash_reservations(request_id,branch_id,amount,denominations) VALUES(?,?,?,?)').run(request.id, branch.id, request.amount, JSON.stringify(denominations));
            database_1.db.prepare("UPDATE customer_requests SET status='Ready for Collection',branch_id=?,estimated_time=?,collection_token=?,required_denominations=?,updated_at=CURRENT_TIMESTAMP WHERE id=?")
                .run(branch.id, req.body.estimatedTime || 'Within 2 hours', token, JSON.stringify(denominations), request.id);
            database_1.db.prepare('INSERT INTO request_history(request_id,status,note,actor_id) VALUES(?,?,?,?)').run(request.id, 'Cash Availability Checked', 'Cash, account eligibility and configured denominations verified', req.user.id);
            database_1.db.prepare('INSERT INTO request_history(request_id,status,note,actor_id) VALUES(?,?,?,?)').run(request.id, 'Approved', `Approved for collection at ${branch.name}`, req.user.id);
            database_1.db.prepare('INSERT INTO request_history(request_id,status,note,actor_id) VALUES(?,?,?,?)').run(request.id, 'Ready for Collection', `Collection token issued; estimate: ${req.body.estimatedTime || 'Within 2 hours'}`, req.user.id);
            audit(req.user.id, req.user.bankId, 'REQUEST_APPROVED', 'customer_request', request.public_id, { branchId: branch.id });
        })();
    }
    catch (error) {
        if (error instanceof Error && error.message.includes('UNIQUE'))
            return res.status(409).json({ error: 'Request cash is already reserved' });
        throw error;
    }
    notify(request.customer_id, 'Request approved', `${request.public_id} is approved. Collection token: ${token}.`);
    io.to(`user:${request.customer_id}`).to(`bank:${request.bank_id}`).emit('request-update', { requestId: request.public_id, status: 'Ready for Collection' });
    io.to(`bank:${request.bank_id}`).emit('cash-reserved', { branchId: branch.id, amount: request.amount });
    res.json(database_1.db.prepare('SELECT * FROM customer_requests WHERE id=?').get(request.id));
});
app.post('/api/bank/requests/:id/reject', auth, bankScope, (req, res) => {
    const request = database_1.db.prepare('SELECT * FROM customer_requests WHERE id=?').get(req.params.id);
    if (!assertRequestBranch(req.user, request))
        return res.status(404).json({ error: 'Request not found' });
    if (!['Submitted', 'Pending', 'Under Review', 'Cash Availability Checked'].includes(request.status))
        return res.status(409).json({ error: 'Request is not eligible for rejection' });
    const reason = zod_1.z.string().min(5).safeParse(req.body.reason);
    if (!reason.success)
        return res.status(400).json({ error: 'A rejection reason is required' });
    database_1.db.prepare("UPDATE customer_requests SET status='Rejected',response_reason=?,estimated_time=?,updated_at=CURRENT_TIMESTAMP WHERE id=?")
        .run(reason.data, req.body.estimatedTime || null, request.id);
    database_1.db.prepare('INSERT INTO request_history(request_id,status,note,actor_id) VALUES(?,?,?,?)').run(request.id, 'Rejected', reason.data, req.user.id);
    audit(req.user.id, req.user.bankId, 'REQUEST_REJECTED', 'customer_request', request.public_id, { reason: reason.data });
    notify(request.customer_id, 'Request update', `${request.public_id} was rejected: ${reason.data}`);
    io.to(`user:${request.customer_id}`).to(`bank:${request.bank_id}`).emit('request-update', { requestId: request.public_id, status: 'Rejected' });
    res.json(database_1.db.prepare('SELECT * FROM customer_requests WHERE id=?').get(request.id));
});
app.post('/api/bank/requests/:id/respond', auth, bankScope, (req, res) => {
    const request = database_1.db.prepare('SELECT * FROM customer_requests WHERE id=?').get(req.params.id);
    if (!assertRequestBranch(req.user, request))
        return res.status(404).json({ error: 'Request not found' });
    const parsed = zod_1.z.object({ status: zod_1.z.enum(['Under Review', 'Delayed', 'Pending', 'Cash Availability Checked']), estimatedTime: zod_1.z.string().max(100).optional(), reason: zod_1.z.string().max(500).optional() }).safeParse(req.body);
    if (!parsed.success)
        return res.status(400).json({ error: 'Unsupported request status or response details' });
    const { status, estimatedTime, reason } = parsed.data;
    database_1.db.prepare("UPDATE customer_requests SET status=?,estimated_time=?,response_reason=?,updated_at=CURRENT_TIMESTAMP WHERE id=?")
        .run(status, estimatedTime || null, reason || null, request.id);
    database_1.db.prepare('INSERT INTO request_history(request_id,status,note,actor_id) VALUES(?,?,?,?)').run(request.id, status, reason || null, req.user.id);
    audit(req.user.id, req.user.bankId, 'REQUEST_STATUS_UPDATED', 'customer_request', request.public_id, { status, estimatedTime, reason });
    notify(request.customer_id, 'Request status updated', `${request.public_id} is now ${status}.`);
    io.to(`user:${request.customer_id}`).to(`bank:${request.bank_id}`).emit('request-update', { requestId: request.public_id, status });
    res.json(database_1.db.prepare('SELECT * FROM customer_requests WHERE id=?').get(request.id));
});
app.post('/api/bank/requests/:id/complete', auth, bankScope, (req, res) => {
    const request = database_1.db.prepare('SELECT * FROM customer_requests WHERE id=?').get(req.params.id);
    if (!assertRequestBranch(req.user, request))
        return res.status(404).json({ error: 'Request not found' });
    if (request.status !== 'Ready for Collection' && request.status !== 'Approved')
        return res.status(409).json({ error: 'Only ready-for-collection requests can be completed' });
    if (!req.body.token || req.body.token !== request.collection_token)
        return res.status(400).json({ error: 'A valid customer collection QR token is required' });
    const reservation = database_1.db.prepare("SELECT * FROM cash_reservations WHERE request_id=? AND status='Reserved'").get(request.id);
    if (!reservation)
        return res.status(409).json({ error: 'Active cash reservation not found' });
    const denominations = JSON.parse(request.required_denominations || '{}');
    const actualDenominations = Object.keys(denominations).length ? denominations : { 500: Math.floor(request.amount / 500), 100: Math.ceil((request.amount % 500) / 100) };
    const check = denominationCheck(reservation.branch_id, actualDenominations, request.amount, request.id);
    if (!check.valid)
        return res.status(409).json({ error: check.reason });
    database_1.db.transaction(() => {
        const branch = database_1.db.prepare('SELECT cash_available FROM branches WHERE id=?').get(reservation.branch_id);
        if (branch.cash_available < request.amount)
            throw new Error('Insufficient physical cash for collection');
        const debited = database_1.db.prepare('UPDATE bank_accounts SET balance=balance-? WHERE id=? AND balance>=?').run(request.amount, request.account_id, request.amount);
        if (debited.changes !== 1)
            throw new Error('Insufficient account balance for verified collection');
        database_1.db.prepare('UPDATE branches SET cash_available=cash_available-? WHERE id=?').run(request.amount, reservation.branch_id);
        for (const [denomination, count] of Object.entries(actualDenominations)) {
            database_1.db.prepare('UPDATE cash_denominations SET note_count=note_count-? WHERE branch_id=? AND denomination=?')
                .run(count, reservation.branch_id, Number(denomination));
        }
        database_1.db.prepare("UPDATE cash_reservations SET status='Consumed' WHERE id=?").run(reservation.id);
        database_1.db.prepare("UPDATE customer_requests SET status='Completed',updated_at=CURRENT_TIMESTAMP WHERE id=?").run(request.id);
        database_1.db.prepare('INSERT INTO request_history(request_id,status,note,actor_id) VALUES(?,?,?,?)').run(request.id, 'Collected', 'QR token verified; cash handed over', req.user.id);
        database_1.db.prepare('INSERT INTO request_history(request_id,status,note,actor_id) VALUES(?,?,?,?)').run(request.id, 'Completed', 'Cash inventory reconciled', req.user.id);
        audit(req.user.id, req.user.bankId, 'REQUEST_COMPLETED', 'customer_request', request.public_id, { amount: request.amount, branchId: reservation.branch_id });
        database_1.db.prepare('INSERT INTO withdrawal_history(branch_id,amount,demand_date) VALUES(?,?,?)').run(reservation.branch_id, request.amount, new Date().toISOString().slice(0, 10));
    })();
    io.to(`bank:${request.bank_id}`).emit('cash-balance-updated', { branchId: reservation.branch_id, amount: -request.amount });
    io.to(`user:${request.customer_id}`).to(`bank:${request.bank_id}`).emit('request-update', { requestId: request.public_id, status: 'Completed' });
    notify(request.customer_id, 'Collection completed', `${request.public_id} has been completed.`);
    res.json(database_1.db.prepare('SELECT * FROM customer_requests WHERE id=?').get(request.id));
});
app.post('/api/bank/collection/verify', auth, bankScope, (req, res) => {
    const token = zod_1.z.string().min(20).safeParse(req.body.token);
    if (!token.success)
        return res.status(400).json({ error: 'A valid collection token is required' });
    const request = database_1.db.prepare(`SELECT r.*,u.name customer_name,b.name bank_name,br.name branch_name
    FROM customer_requests r JOIN users u ON u.id=r.customer_id JOIN banks b ON b.id=r.bank_id
    LEFT JOIN branches br ON br.id=r.branch_id WHERE r.collection_token=? AND r.bank_id=?`).get(token.data, req.user.bankId);
    if (!request || (req.user.branchId && request.branch_id !== req.user.branchId))
        return res.status(404).json({ error: 'Collection token not found' });
    if (request.status !== 'Ready for Collection')
        return res.status(409).json({ error: `Request is ${request.status}, not ready for collection` });
    res.json({ requestId: request.public_id, customer: request.customer_name, amount: request.amount, branch: request.branch_name, status: request.status });
});
app.get('/api/bank/liquidity/overview', auth, bankScope, (req, res) => {
    const bank = database_1.db.prepare('SELECT * FROM banks WHERE id=?').get(req.user.bankId);
    const branches = database_1.db.prepare('SELECT * FROM branches WHERE bank_id=? ORDER BY name').all(req.user.bankId)
        .filter(branch => !req.user.branchId || branch.id === req.user.branchId);
    const requests = database_1.db.prepare('SELECT status,urgency,amount,branch_id FROM customer_requests WHERE bank_id=?').all(req.user.bankId)
        .filter((request) => !req.user.branchId || request.branch_id === req.user.branchId);
    const physicalCash = branches.reduce((sum, b) => sum + b.cash_available, 0);
    const allocatableCash = branches.reduce((sum, branch) => sum + allocatable(branch, branch.id), 0);
    const reserve = branches.reduce((sum, branch) => sum + Math.max(branch.operational_reserve, branch.minimum_reserve), 0);
    const inflows = branches.reduce((sum, branch) => sum + branch.expected_inflows, 0);
    const outflows = branches.reduce((sum, branch) => sum + branch.expected_outflows, 0);
    const branchRequired = branches.reduce((sum, branch) => sum + branch.minimum_reserve, 0);
    const pending = requests.filter(r => ['Submitted', 'Pending', 'Under Review', 'Delayed'].includes(r.status));
    const approved = requests.filter(r => ['Approved', 'Ready for Collection'].includes(r.status));
    const activeTransfers = database_1.db.prepare("SELECT COUNT(*) count FROM cash_transfers WHERE bank_id=? AND status IN ('Approved','Loading','In Transit','Arrived')").get(req.user.bankId);
    const activeVans = database_1.db.prepare("SELECT COUNT(*) count FROM cash_vans WHERE bank_id=? AND status!='Available'").get(req.user.bankId);
    const mayViewFinancial = ['bank_admin', 'cash_ops'].includes(req.user.role);
    const projectedCash = physicalCash + inflows - outflows;
    res.json({
        availableLiquidity: mayViewFinancial ? bank.available_liquidity : null,
        requiredLiquidity: mayViewFinancial ? bank.required_liquidity : null,
        projectedLiquidity: mayViewFinancial ? bank.available_liquidity : null,
        fundingGap: mayViewFinancial ? Math.max(0, bank.required_liquidity - bank.available_liquidity) : null,
        physicalCash,
        allocatableCash,
        operationalReserve: reserve,
        committedCash: branches.reduce((sum, branch) => sum + commitments(branch.id), 0),
        expectedInflows: inflows,
        expectedOutflows: outflows,
        projectedPhysicalCash: projectedCash,
        projectedCashGap: Math.max(0, branchRequired - projectedCash),
        branchShortages: branches.filter(b => b.cash_available < b.minimum_reserve).length,
        pendingRequests: pending.length,
        pendingAmount: pending.reduce((sum, r) => sum + r.amount, 0),
        urgentRequests: pending.filter(r => r.urgency === 'Urgent').length,
        approvedAmount: approved.reduce((sum, r) => sum + r.amount, 0),
        completedRequests: requests.filter(r => r.status === 'Completed').length,
        activeTransfers: activeTransfers.count,
        activeVans: activeVans.count,
        branches
    });
});
app.get('/api/bank/branches', auth, bankScope, (req, res) => {
    const branchId = req.user.branchId;
    const rows = branchId
        ? database_1.db.prepare('SELECT * FROM branches WHERE id=? AND bank_id=?').all(branchId, req.user.bankId)
        : database_1.db.prepare('SELECT * FROM branches WHERE bank_id=? ORDER BY name').all(req.user.bankId);
    res.json(rows.map(branch => ({
        ...branch,
        commitments: commitments(branch.id),
        allocatableCash: allocatable(branch, branch.id),
        projectedCash: branch.cash_available + branch.expected_inflows - branch.expected_outflows,
        projectedGap: Math.max(0, branch.minimum_reserve - (branch.cash_available + branch.expected_inflows - branch.expected_outflows))
    })));
});
app.post('/api/bank/branches/:id/inventory', auth, bankScope, (req, res) => {
    const parsed = zod_1.z.object({ cashAvailable: zod_1.z.number().nonnegative(), minimumReserve: zod_1.z.number().nonnegative().optional() }).safeParse(req.body);
    if (!parsed.success)
        return res.status(400).json({ error: 'Invalid inventory values' });
    const branch = database_1.db.prepare('SELECT * FROM branches WHERE id=? AND bank_id=?').get(req.params.id, req.user.bankId);
    if (!branch)
        return res.status(404).json({ error: 'Branch not found' });
    if (req.user.branchId && req.user.branchId !== branch.id)
        return res.status(403).json({ error: 'Branch access denied' });
    if (parsed.data.cashAvailable < commitments(branch.id))
        return res.status(409).json({ error: 'Physical cash cannot be set below existing cash commitments' });
    database_1.db.prepare('UPDATE branches SET cash_available=?,minimum_reserve=COALESCE(?,minimum_reserve) WHERE id=?')
        .run(parsed.data.cashAvailable, parsed.data.minimumReserve, branch.id);
    audit(req.user.id, req.user.bankId, 'INVENTORY_UPDATED', 'branch', String(branch.id), parsed.data);
    res.json(database_1.db.prepare('SELECT * FROM branches WHERE id=?').get(branch.id));
});
app.get('/api/bank/branches/:id/denominations', auth, bankScope, (req, res) => {
    const branch = database_1.db.prepare('SELECT id FROM branches WHERE id=? AND bank_id=?').get(req.params.id, req.user.bankId);
    if (!branch || (req.user.branchId && req.user.branchId !== Number(req.params.id)))
        return res.status(404).json({ error: 'Branch not found' });
    res.json(database_1.db.prepare('SELECT denomination,note_count,denomination*note_count amount FROM cash_denominations WHERE branch_id=? ORDER BY denomination DESC').all(req.params.id));
});
app.put('/api/bank/branches/:id/denominations', auth, bankScope, (req, res) => {
    const parsed = zod_1.z.object({ inventory: zod_1.z.array(zod_1.z.object({ denomination: zod_1.z.number().int().refine(value => [500, 200, 100, 50, 20, 10].includes(value)), noteCount: zod_1.z.number().int().nonnegative() })).superRefine((inventory, context) => {
            if (new Set(inventory.map(item => item.denomination)).size !== inventory.length)
                context.addIssue({ code: 'custom', message: 'Each denomination must appear once' });
        }) }).safeParse(req.body);
    if (!parsed.success)
        return res.status(400).json({ error: 'Invalid denomination inventory' });
    const branchId = Number(req.params.id);
    const branch = database_1.db.prepare('SELECT id,cash_available FROM branches WHERE id=? AND bank_id=?').get(branchId, req.user.bankId);
    if (!branch || (req.user.branchId && req.user.branchId !== branchId))
        return res.status(404).json({ error: 'Branch not found' });
    const inventory = new Map(database_1.db.prepare('SELECT denomination,note_count FROM cash_denominations WHERE branch_id=?').all(branchId).map(item => [item.denomination, item.note_count]));
    for (const item of parsed.data.inventory)
        inventory.set(item.denomination, item.noteCount);
    const denominationsValue = [...inventory].reduce((sum, [denomination, noteCount]) => sum + denomination * noteCount, 0);
    if (denominationsValue > branch.cash_available)
        return res.status(400).json({ error: 'Denomination inventory value cannot exceed recorded physical cash' });
    const reserved = new Map();
    const reservationRows = database_1.db.prepare("SELECT denominations FROM cash_reservations WHERE branch_id=? AND status='Reserved'").all(branchId);
    const transferRows = database_1.db.prepare("SELECT source_denominations FROM cash_transfers WHERE source_branch_id=? AND status IN ('Approved','Loading')").all(branchId);
    for (const value of [...reservationRows.map(row => row.denominations), ...transferRows.map(row => row.source_denominations)]) {
        for (const [denomination, count] of Object.entries(JSON.parse(value || '{}')))
            reserved.set(Number(denomination), (reserved.get(Number(denomination)) || 0) + count);
    }
    for (const [denomination, count] of reserved) {
        if ((inventory.get(denomination) || 0) < count)
            return res.status(409).json({ error: `Inventory cannot be reduced below ${count} reserved ₹${denomination} notes` });
    }
    database_1.db.transaction(() => {
        for (const item of parsed.data.inventory) {
            database_1.db.prepare(`INSERT INTO cash_denominations(branch_id,denomination,note_count) VALUES(?,?,?)
        ON CONFLICT(branch_id,denomination) DO UPDATE SET note_count=excluded.note_count`).run(branchId, item.denomination, item.noteCount);
        }
        audit(req.user.id, req.user.bankId, 'DENOMINATIONS_UPDATED', 'branch', String(branchId), parsed.data.inventory);
    })();
    io.to(`bank:${req.user.bankId}`).emit('cash-balance-updated', { branchId, type: 'denominations' });
    res.json(database_1.db.prepare('SELECT denomination,note_count FROM cash_denominations WHERE branch_id=? ORDER BY denomination DESC').all(branchId));
});
app.get('/api/bank/liquidity/projections', auth, bankScope, (req, res) => {
    const branches = database_1.db.prepare('SELECT * FROM branches WHERE bank_id=?').all(req.user.bankId);
    const horizons = [{ label: '1 hour', hours: 1 }, { label: '4 hours', hours: 4 }, { label: '8 hours', hours: 8 }, { label: '24 hours', hours: 24 }, { label: '7 days', hours: 168 }];
    const projections = horizons.map(({ label, hours }) => {
        const projectedCash = branches.reduce((sum, branch) => sum + branch.cash_available
            + branch.expected_inflows * Math.min(1, hours / 24) - branch.expected_outflows * Math.min(1, hours / 24), 0);
        const requiredCash = branches.reduce((sum, branch) => sum + Math.max(branch.minimum_reserve, branch.operational_reserve), 0);
        const totalAllocatable = branches.reduce((sum, branch) => sum + allocatable(branch, branch.id), 0);
        const forecastDemand = branches.reduce((sum, branch) => {
            const historical = database_1.db.prepare(`SELECT AVG(amount) average FROM withdrawal_history
        WHERE branch_id=? AND demand_date>=date('now','-28 days')`).get(branch.id);
            return sum + (historical.average || 0) * (hours / 24);
        }, 0);
        return { horizon: label, hours, projectedPhysicalCash: Math.round(projectedCash), projectedAllocatableCash: Math.max(0, Math.round(totalAllocatable + projectedCash - branches.reduce((sum, b) => sum + b.cash_available, 0))), projectedDemand: Math.round(forecastDemand), requiredReserve: requiredCash, projectedGap: Math.max(0, Math.round(forecastDemand + requiredCash - projectedCash)) };
    });
    res.json({ model: 'Simulated cashflow baseline', projections });
});
app.get('/api/bank/forecasts', auth, bankScope, (req, res) => {
    const branches = database_1.db.prepare('SELECT * FROM branches WHERE bank_id=? ORDER BY name').all(req.user.bankId)
        .filter(branch => !req.user.branchId || branch.id === req.user.branchId);
    const forecasts = branches.map(branch => {
        const rows = database_1.db.prepare(`SELECT CAST(strftime('%w',demand_date) AS INTEGER) weekday,AVG(amount) average,COUNT(*) samples
      FROM withdrawal_history WHERE branch_id=? AND demand_date>=date('now','-35 days') GROUP BY weekday`).all(branch.id);
        const weekday = new Date().getDay();
        const match = rows.find(row => row.weekday === weekday);
        const baseline = match?.average || (rows.reduce((sum, row) => sum + row.average, 0) / Math.max(1, rows.length));
        const monthEndFactor = new Date().getDate() >= 26 ? 1.2 : 1;
        const forecastDemand = Math.round(baseline * monthEndFactor);
        const actual = database_1.db.prepare(`SELECT COALESCE(AVG(amount),0) average,COUNT(*) samples FROM withdrawal_history
      WHERE branch_id=? AND demand_date>=date('now','-7 days')`).get(branch.id);
        const baselineAccuracy = actual.average > 0 ? Math.max(0, Math.round((1 - Math.abs(forecastDemand - actual.average) / actual.average) * 100)) : null;
        return { branchId: branch.id, branchName: branch.name, horizon: '24 hours', predictedDemand: forecastDemand, actualRecentDemand: Math.round(actual.average), baselineAccuracy, actualSampleCount: actual.samples, allocatableCash: allocatable(branch, branch.id), shortage: Math.max(0, forecastDemand - allocatable(branch, branch.id)), confidence: Math.min(90, Math.max(55, 50 + (match?.samples || 0) * 2)), sampleCount: match?.samples || 0, model: 'Simulated weekday-average baseline', seasonality: 'Weekday and month-end factors only; festivals/agricultural events are not configured' };
    });
    res.json(forecasts);
});
app.get('/api/bank/fleet/map', auth, bankScope, (req, res) => {
    const branches = database_1.db.prepare('SELECT id,name,address,latitude,longitude,cash_available,minimum_reserve,operational_reserve FROM branches WHERE bank_id=?').all(req.user.bankId)
        .filter(branch => !req.user.branchId || branch.id === req.user.branchId);
    const vehicles = database_1.db.prepare(`SELECT v.*,u.name driver_name,t.public_id transfer_code,t.source_branch_id,t.destination_branch_id,t.amount transfer_amount,t.status transfer_status
    FROM cash_vans v LEFT JOIN users u ON u.id=v.driver_id LEFT JOIN cash_transfers t ON t.vehicle_id=v.id AND t.status IN ('Approved','Loading','In Transit','Arrived')
    WHERE v.bank_id=?`).all(req.user.bankId)
        .filter(vehicle => !req.user.branchId || vehicle.source_branch_id === req.user.branchId || vehicle.destination_branch_id === req.user.branchId);
    res.json({ branches: branches.map(branch => ({ ...branch, allocatableCash: allocatable(branch, branch.id), status: branch.cash_available < branch.minimum_reserve ? 'Critical' : allocatable(branch, branch.id) > 2000000 ? 'Surplus' : 'Moderate' })), vehicles, simulation: true });
});
app.get('/api/bank/transfers/recommendations', auth, bankScope, (req, res) => {
    const branches = database_1.db.prepare('SELECT * FROM branches WHERE bank_id=? ORDER BY name').all(req.user.bankId)
        .filter(branch => !req.user.branchId || branch.id === req.user.branchId);
    const sources = branches.map(branch => ({ ...branch, surplus: Math.max(0, allocatable(branch, branch.id) - 1000000) })).filter(branch => branch.surplus > 0);
    const destinations = branches.map(branch => ({ ...branch, shortage: Math.max(0, branch.minimum_reserve + branch.expected_outflows - branch.cash_available - branch.expected_inflows) })).filter(branch => branch.shortage > 0);
    const recommendations = [];
    for (const destination of destinations) {
        const source = sources.filter(candidate => candidate.id !== destination.id && candidate.surplus > 0)
            .sort((a, b) => Math.hypot(a.latitude - destination.latitude, a.longitude - destination.longitude) - Math.hypot(b.latitude - destination.latitude, b.longitude - destination.longitude))[0];
        if (!source)
            continue;
        const amount = Math.min(destination.shortage, source.surplus, 5000000);
        recommendations.push({
            sourceBranchId: source.id, sourceBranch: source.name, sourceSurplus: source.surplus,
            destinationBranchId: destination.id, destinationBranch: destination.name, destinationShortage: destination.shortage,
            amount, distanceKm: Number((6371 * Math.hypot(source.latitude - destination.latitude, destination.longitude - source.longitude) * Math.PI / 180).toFixed(1)),
            estimatedTravelMinutes: Math.max(15, Math.round(20 + Math.abs(source.latitude - destination.latitude) * 900)),
            reason: `Transfer ₹${amount.toLocaleString('en-IN')} to cover projected reserve shortage at ${destination.name}.`
        });
    }
    res.json(recommendations);
});
app.get('/api/bank/transfers', auth, bankScope, (req, res) => {
    const clauses = ['t.bank_id=?'];
    const params = [req.user.bankId];
    if (req.user.branchId) {
        clauses.push('(t.source_branch_id=? OR t.destination_branch_id=?)');
        params.push(req.user.branchId, req.user.branchId);
    }
    const rows = database_1.db.prepare(`SELECT t.*,s.name source_branch,d.name destination_branch,v.vehicle_code,u.name driver_name
    FROM cash_transfers t JOIN branches s ON s.id=t.source_branch_id JOIN branches d ON d.id=t.destination_branch_id
    LEFT JOIN cash_vans v ON v.id=t.vehicle_id LEFT JOIN users u ON u.id=t.driver_id
    WHERE ${clauses.join(' AND ')} ORDER BY t.created_at DESC`).all(...params);
    res.json(rows);
});
app.post('/api/bank/transfers', auth, bankScope, (req, res) => {
    if (!['bank_admin', 'cash_ops'].includes(req.user.role))
        return res.status(403).json({ error: 'Cash operations authorization required' });
    const parsed = zod_1.z.object({ sourceBranchId: zod_1.z.number().int().positive(), destinationBranchId: zod_1.z.number().int().positive(), amount: zod_1.z.number().int().positive() }).safeParse(req.body);
    if (!parsed.success)
        return res.status(400).json({ error: 'Source, destination and positive amount are required' });
    if (parsed.data.sourceBranchId === parsed.data.destinationBranchId)
        return res.status(400).json({ error: 'Source and destination must differ' });
    const source = database_1.db.prepare('SELECT * FROM branches WHERE id=? AND bank_id=?').get(parsed.data.sourceBranchId, req.user.bankId);
    const destination = database_1.db.prepare('SELECT * FROM branches WHERE id=? AND bank_id=?').get(parsed.data.destinationBranchId, req.user.bankId);
    if (!source || !destination)
        return res.status(404).json({ error: 'Source or destination branch was not found' });
    if (allocatable(source, source.id) < parsed.data.amount)
        return res.status(409).json({ error: 'Transfer exceeds source allocatable cash' });
    const van = database_1.db.prepare('SELECT id FROM cash_vans WHERE bank_id=? AND capacity>=? AND status=\'Available\' LIMIT 1').get(req.user.bankId, parsed.data.amount);
    if (!van)
        return res.status(409).json({ error: 'No available cash van has enough capacity' });
    const denominations = denominationPlan(source.id, parsed.data.amount);
    if (!denominations)
        return res.status(409).json({ error: 'Source branch cannot meet the transfer amount using its available denominations' });
    const publicId = `TR-${crypto_1.default.randomBytes(4).toString('hex').toUpperCase()}`;
    const result = database_1.db.prepare(`INSERT INTO cash_transfers(public_id,bank_id,source_branch_id,destination_branch_id,amount,created_by,source_denominations)
    VALUES(?,?,?,?,?,?,?)`).run(publicId, req.user.bankId, source.id, destination.id, parsed.data.amount, req.user.id, JSON.stringify(denominations));
    database_1.db.prepare('INSERT INTO cash_transfer_ledger(transfer_id,event,amount,details,actor_id) VALUES(?,?,?,?,?)')
        .run(result.lastInsertRowid, 'PROPOSED', parsed.data.amount, 'Transfer recommendation created', req.user.id);
    audit(req.user.id, req.user.bankId, 'TRANSFER_PROPOSED', 'cash_transfer', publicId, { sourceBranchId: source.id, destinationBranchId: destination.id, amount: parsed.data.amount });
    io.to(`bank:${req.user.bankId}`).emit('transfer-update', { transferId: publicId, status: 'Proposed' });
    res.status(201).json(database_1.db.prepare('SELECT * FROM cash_transfers WHERE id=?').get(result.lastInsertRowid));
});
app.post('/api/bank/transfers/:id/approve', auth, bankScope, (req, res) => {
    if (!['bank_admin', 'cash_ops'].includes(req.user.role))
        return res.status(403).json({ error: 'Cash operations authorization required' });
    const transfer = database_1.db.prepare('SELECT * FROM cash_transfers WHERE id=?').get(req.params.id);
    if (!assertTransferBank(req.user, transfer))
        return res.status(404).json({ error: 'Transfer not found' });
    if (transfer.status !== 'Proposed')
        return res.status(409).json({ error: 'Only proposed transfers can be approved' });
    const parsed = zod_1.z.object({ vehicleId: zod_1.z.number().int().positive(), driverId: zod_1.z.number().int().positive() }).safeParse(req.body);
    if (!parsed.success)
        return res.status(400).json({ error: 'Vehicle and driver assignment is required' });
    const vehicle = database_1.db.prepare('SELECT * FROM cash_vans WHERE id=? AND bank_id=?').get(parsed.data.vehicleId, req.user.bankId);
    const driver = database_1.db.prepare("SELECT id FROM users WHERE id=? AND bank_id=? AND role='driver'").get(parsed.data.driverId, req.user.bankId);
    if (!vehicle || !driver || vehicle.status !== 'Available' || vehicle.capacity < transfer.amount)
        return res.status(409).json({ error: 'Selected vehicle or driver is unavailable or under-capacity' });
    const source = database_1.db.prepare('SELECT * FROM branches WHERE id=?').get(transfer.source_branch_id);
    if (allocatable(source, source.id) < transfer.amount)
        return res.status(409).json({ error: 'Source branch no longer has sufficient allocatable cash' });
    const denominationCheckResult = denominationCheck(source.id, JSON.parse(transfer.source_denominations), transfer.amount, undefined, transfer.id);
    if (!denominationCheckResult.valid)
        return res.status(409).json({ error: denominationCheckResult.reason });
    database_1.db.transaction(() => {
        database_1.db.prepare("UPDATE cash_transfers SET status='Approved',vehicle_id=?,driver_id=?,approved_by=?,updated_at=CURRENT_TIMESTAMP WHERE id=?")
            .run(vehicle.id, parsed.data.driverId, req.user.id, transfer.id);
        database_1.db.prepare("UPDATE cash_vans SET status='Assigned',driver_id=? WHERE id=?").run(parsed.data.driverId, vehicle.id);
        database_1.db.prepare('INSERT INTO cash_transfer_ledger(transfer_id,event,amount,details,actor_id) VALUES(?,?,?,?,?)')
            .run(transfer.id, 'APPROVED', transfer.amount, `Vehicle ${vehicle.vehicle_code} and driver assigned`, req.user.id);
        audit(req.user.id, transfer.bank_id, 'TRANSFER_APPROVED', 'cash_transfer', transfer.public_id, { vehicleId: vehicle.id, driverId: parsed.data.driverId });
    })();
    io.to(`bank:${transfer.bank_id}`).emit('transfer-update', { transferId: transfer.public_id, status: 'Approved' });
    notify(parsed.data.driverId, 'Cash transfer assigned', `${transfer.public_id} is ready for loading.`);
    res.json(database_1.db.prepare('SELECT * FROM cash_transfers WHERE id=?').get(transfer.id));
});
app.get('/api/driver/trips', auth, (req, res) => {
    if (req.user.role !== 'driver')
        return res.status(403).json({ error: 'Driver access required' });
    res.json(database_1.db.prepare(`SELECT t.*,s.name source_branch,s.latitude source_latitude,s.longitude source_longitude,
      d.name destination_branch,d.latitude destination_latitude,d.longitude destination_longitude,v.vehicle_code
    FROM cash_transfers t JOIN branches s ON s.id=t.source_branch_id JOIN branches d ON d.id=t.destination_branch_id
    JOIN cash_vans v ON v.id=t.vehicle_id WHERE t.driver_id=? AND t.status NOT IN ('Completed','Cancelled') ORDER BY t.created_at DESC`)
        .all(req.user.id));
});
app.post('/api/driver/trips/:id/load', auth, (req, res) => {
    if (req.user.role !== 'driver')
        return res.status(403).json({ error: 'Driver access required' });
    const transfer = database_1.db.prepare('SELECT * FROM cash_transfers WHERE id=? AND driver_id=?').get(req.params.id, req.user.id);
    if (!transfer)
        return res.status(404).json({ error: 'Assigned trip not found' });
    if (transfer.status !== 'Approved')
        return res.status(409).json({ error: 'Trip is not approved for loading' });
    database_1.db.prepare("UPDATE cash_transfers SET status='Loading',updated_at=CURRENT_TIMESTAMP WHERE id=?").run(transfer.id);
    database_1.db.prepare('INSERT INTO cash_transfer_ledger(transfer_id,event,amount,details,actor_id) VALUES(?,?,?,?,?)').run(transfer.id, 'LOADING_CONFIRMED', transfer.amount, 'Driver confirmed cash loading', req.user.id);
    audit(req.user.id, transfer.bank_id, 'CASH_LOADED', 'cash_transfer', transfer.public_id, { amount: transfer.amount });
    io.to(`bank:${transfer.bank_id}`).emit('transfer-update', { transferId: transfer.public_id, status: 'Loading' });
    res.json(database_1.db.prepare('SELECT * FROM cash_transfers WHERE id=?').get(transfer.id));
});
app.post('/api/driver/trips/:id/start', auth, (req, res) => {
    if (req.user.role !== 'driver')
        return res.status(403).json({ error: 'Driver access required' });
    const transfer = database_1.db.prepare('SELECT * FROM cash_transfers WHERE id=? AND driver_id=?').get(req.params.id, req.user.id);
    if (!transfer)
        return res.status(404).json({ error: 'Assigned trip not found' });
    if (transfer.status !== 'Loading')
        return res.status(409).json({ error: 'Confirm loading before dispatch' });
    const source = database_1.db.prepare('SELECT cash_available FROM branches WHERE id=?').get(transfer.source_branch_id);
    const denominations = JSON.parse(transfer.source_denominations);
    const check = denominationCheck(transfer.source_branch_id, denominations, transfer.amount, undefined, transfer.id);
    if (source.cash_available < transfer.amount || !check.valid)
        return res.status(409).json({ error: check.valid ? 'Insufficient source branch cash' : check.reason });
    database_1.db.transaction(() => {
        database_1.db.prepare('UPDATE branches SET cash_available=cash_available-? WHERE id=?').run(transfer.amount, transfer.source_branch_id);
        for (const [denomination, count] of Object.entries(denominations))
            database_1.db.prepare('UPDATE cash_denominations SET note_count=note_count-? WHERE branch_id=? AND denomination=?').run(count, transfer.source_branch_id, Number(denomination));
        database_1.db.prepare("UPDATE cash_transfers SET status='In Transit',updated_at=CURRENT_TIMESTAMP WHERE id=?").run(transfer.id);
        database_1.db.prepare("UPDATE cash_vans SET status='In Transit' WHERE id=?").run(transfer.vehicle_id);
        database_1.db.prepare('INSERT INTO cash_transfer_ledger(transfer_id,event,amount,details,actor_id) VALUES(?,?,?,?,?)').run(transfer.id, 'DISPATCHED', transfer.amount, 'Source inventory reduced; amount moved to in-transit ledger', req.user.id);
        audit(req.user.id, transfer.bank_id, 'CASH_DISPATCHED', 'cash_transfer', transfer.public_id, { amount: transfer.amount });
    })();
    io.to(`bank:${transfer.bank_id}`).emit('transfer-update', { transferId: transfer.public_id, status: 'In Transit' });
    io.to(`bank:${transfer.bank_id}`).emit('cash-balance-updated', { branchId: transfer.source_branch_id, amount: -transfer.amount });
    res.json(database_1.db.prepare('SELECT * FROM cash_transfers WHERE id=?').get(transfer.id));
});
app.post('/api/driver/trips/:id/gps', auth, (req, res) => {
    if (req.user.role !== 'driver')
        return res.status(403).json({ error: 'Driver access required' });
    const parsed = zod_1.z.object({ latitude: zod_1.z.number().min(-90).max(90).optional(), longitude: zod_1.z.number().min(-180).max(180).optional(), simulated: zod_1.z.boolean().default(true) }).safeParse(req.body);
    if (!parsed.success)
        return res.status(400).json({ error: 'Invalid GPS coordinates' });
    const transfer = database_1.db.prepare('SELECT * FROM cash_transfers WHERE id=? AND driver_id=? AND status=\'In Transit\'').get(req.params.id, req.user.id);
    if (!transfer)
        return res.status(404).json({ error: 'Active trip not found' });
    const source = database_1.db.prepare('SELECT latitude,longitude FROM branches WHERE id=?').get(transfer.source_branch_id);
    const destination = database_1.db.prepare('SELECT latitude,longitude FROM branches WHERE id=?').get(transfer.destination_branch_id);
    const previous = database_1.db.prepare('SELECT latitude,longitude FROM cash_vans WHERE id=?').get(transfer.vehicle_id);
    const fraction = parsed.data.latitude === undefined ? 0.35 : 0;
    const latitude = parsed.data.latitude ?? (previous.latitude + (destination.latitude - previous.latitude) * fraction);
    const longitude = parsed.data.longitude ?? (previous.longitude + (destination.longitude - previous.longitude) * fraction);
    const sourceLabel = parsed.data.latitude === undefined ? 'simulated-playback' : 'device';
    database_1.db.transaction(() => {
        database_1.db.prepare('UPDATE cash_vans SET latitude=?,longitude=?,last_gps_at=CURRENT_TIMESTAMP WHERE id=?').run(latitude, longitude, transfer.vehicle_id);
        database_1.db.prepare('INSERT INTO gps_history(vehicle_id,transfer_id,latitude,longitude,source) VALUES(?,?,?,?,?)').run(transfer.vehicle_id, transfer.id, latitude, longitude, sourceLabel);
    })();
    io.to(`bank:${transfer.bank_id}`).emit('vehicle-location', { vehicleId: transfer.vehicle_id, latitude, longitude, source: sourceLabel });
    res.json({ vehicleId: transfer.vehicle_id, latitude, longitude, source: sourceLabel, sourcePoint: source, destinationPoint: destination });
});
app.post('/api/driver/trips/:id/arrive', auth, (req, res) => {
    if (req.user.role !== 'driver')
        return res.status(403).json({ error: 'Driver access required' });
    const transfer = database_1.db.prepare('SELECT * FROM cash_transfers WHERE id=? AND driver_id=?').get(req.params.id, req.user.id);
    if (!transfer)
        return res.status(404).json({ error: 'Assigned trip not found' });
    if (transfer.status !== 'In Transit')
        return res.status(409).json({ error: 'Trip is not in transit' });
    database_1.db.prepare("UPDATE cash_transfers SET status='Arrived',updated_at=CURRENT_TIMESTAMP WHERE id=?").run(transfer.id);
    database_1.db.prepare("UPDATE cash_vans SET status='Arrived' WHERE id=?").run(transfer.vehicle_id);
    database_1.db.prepare('INSERT INTO cash_transfer_ledger(transfer_id,event,amount,details,actor_id) VALUES(?,?,?,?,?)').run(transfer.id, 'ARRIVED', transfer.amount, 'Driver confirmed arrival at destination', req.user.id);
    audit(req.user.id, transfer.bank_id, 'CASH_ARRIVED', 'cash_transfer', transfer.public_id, { destinationBranchId: transfer.destination_branch_id });
    io.to(`bank:${transfer.bank_id}`).emit('transfer-update', { transferId: transfer.public_id, status: 'Arrived' });
    res.json(database_1.db.prepare('SELECT * FROM cash_transfers WHERE id=?').get(transfer.id));
});
app.post('/api/driver/trips/:id/delay', auth, (req, res) => {
    if (req.user.role !== 'driver')
        return res.status(403).json({ error: 'Driver access required' });
    const reason = zod_1.z.string().min(5).max(300).safeParse(req.body.reason);
    if (!reason.success)
        return res.status(400).json({ error: 'Provide a short delay reason' });
    const transfer = database_1.db.prepare("SELECT * FROM cash_transfers WHERE id=? AND driver_id=? AND status='In Transit'").get(req.params.id, req.user.id);
    if (!transfer)
        return res.status(404).json({ error: 'Active trip not found' });
    database_1.db.prepare('UPDATE cash_transfers SET delay_reason=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(reason.data, transfer.id);
    database_1.db.prepare('INSERT INTO cash_transfer_ledger(transfer_id,event,amount,details,actor_id) VALUES(?,?,?,?,?)').run(transfer.id, 'DELAY_REPORTED', transfer.amount, reason.data, req.user.id);
    database_1.db.prepare(`INSERT INTO alerts(bank_id,branch_id,severity,category,description,recommended_action,status)
    VALUES(?,?, 'Warning','Cash transfer delay',?,?, 'Open')`).run(transfer.bank_id, transfer.destination_branch_id, `${transfer.public_id} delayed: ${reason.data}`, 'Confirm revised arrival estimate with branch operations.');
    audit(req.user.id, transfer.bank_id, 'TRANSFER_DELAY_REPORTED', 'cash_transfer', transfer.public_id, { reason: reason.data });
    io.to(`bank:${transfer.bank_id}`).emit('transfer-update', { transferId: transfer.public_id, status: 'In Transit', delayReason: reason.data });
    notify(transfer.approved_by || req.user.id, 'Cash transfer delay', `${transfer.public_id}: ${reason.data}`);
    res.json(database_1.db.prepare('SELECT * FROM cash_transfers WHERE id=?').get(transfer.id));
});
app.post('/api/bank/transfers/:id/receive', auth, bankScope, (req, res) => {
    const transfer = database_1.db.prepare('SELECT * FROM cash_transfers WHERE id=?').get(req.params.id);
    if (!assertTransferBank(req.user, transfer))
        return res.status(404).json({ error: 'Transfer not found' });
    if (transfer.status !== 'Arrived')
        return res.status(409).json({ error: 'Only arrived cash transfers can be reconciled' });
    const denominations = JSON.parse(transfer.source_denominations);
    const input = req.body.denominations;
    const received = input && typeof input === 'object' ? input : denominations;
    const receivedTotal = Object.entries(received).reduce((sum, [denomination, count]) => sum + Number(denomination) * Number(count), 0);
    if (receivedTotal !== transfer.amount)
        return res.status(400).json({ error: 'Verified received denominations must equal the transfer amount' });
    database_1.db.transaction(() => {
        database_1.db.prepare('UPDATE branches SET cash_available=cash_available+? WHERE id=?').run(transfer.amount, transfer.destination_branch_id);
        for (const [denomination, count] of Object.entries(received))
            database_1.db.prepare(`INSERT INTO cash_denominations(branch_id,denomination,note_count) VALUES(?,?,?)
      ON CONFLICT(branch_id,denomination) DO UPDATE SET note_count=note_count+excluded.note_count`).run(transfer.destination_branch_id, Number(denomination), count);
        database_1.db.prepare("UPDATE cash_transfers SET status='Completed',destination_denominations=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(JSON.stringify(received), transfer.id);
        database_1.db.prepare("UPDATE cash_vans SET status='Available' WHERE id=?").run(transfer.vehicle_id);
        database_1.db.prepare('INSERT INTO cash_transfer_ledger(transfer_id,event,amount,details,actor_id) VALUES(?,?,?,?,?)').run(transfer.id, 'RECEIVED', transfer.amount, 'Destination denominations verified; branch inventory credited', req.user.id);
        database_1.db.prepare('INSERT INTO cash_transfer_ledger(transfer_id,event,amount,details,actor_id) VALUES(?,?,?,?,?)').run(transfer.id, 'COMPLETED', transfer.amount, 'Transfer reconciled and in-transit amount cleared', req.user.id);
        audit(req.user.id, transfer.bank_id, 'CASH_TRANSFER_COMPLETED', 'cash_transfer', transfer.public_id, { amount: transfer.amount, destinationBranchId: transfer.destination_branch_id, denominations: received });
    })();
    io.to(`bank:${transfer.bank_id}`).emit('cash-balance-updated', { branchId: transfer.destination_branch_id, amount: transfer.amount });
    io.to(`bank:${transfer.bank_id}`).emit('transfer-update', { transferId: transfer.public_id, status: 'Completed' });
    res.json(database_1.db.prepare('SELECT * FROM cash_transfers WHERE id=?').get(transfer.id));
});
app.get('/api/bank/funding/options', auth, bankScope, (req, res) => {
    if (!requireBankFinancialRole(req, res))
        return;
    const gap = Number(req.query.gap || 25000000);
    const options = database_1.db.prepare('SELECT * FROM funding_options WHERE bank_id=? AND eligible=1 ORDER BY estimated_cost').all(req.user.bankId);
    res.json(options.map(option => ({ ...option, coversGap: option.available_amount >= gap, feasible: option.available_amount >= gap })));
});
app.post('/api/bank/funding/recommend', auth, bankScope, (req, res) => {
    if (!requireBankFinancialRole(req, res))
        return;
    const parsed = zod_1.z.object({ gap: zod_1.z.number().positive(), requiredBy: zod_1.z.string() }).safeParse(req.body);
    if (!parsed.success)
        return res.status(400).json({ error: 'Gap and deadline are required' });
    const options = database_1.db.prepare('SELECT * FROM funding_options WHERE bank_id=? AND eligible=1').all(req.user.bankId);
    const feasible = options.filter(o => o.available_amount >= parsed.data.gap);
    const recommendation = feasible.sort((a, b) => a.estimated_cost - b.estimated_cost)[0] || null;
    res.json({
        gap: parsed.data.gap,
        requiredBy: parsed.data.requiredBy,
        recommendation,
        explanation: recommendation
            ? `${recommendation.name} covers the full ₹${(parsed.data.gap / 10000000).toFixed(2)} crore gap at the lowest tested estimated cost of ₹${recommendation.estimated_cost.toLocaleString('en-IN')}.`
            : 'No single configured funding option covers the full gap.'
    });
});
app.post('/api/bank/liquidity/simulate', auth, bankScope, (req, res) => {
    const parsed = zod_1.z.object({ withdrawalIncreasePercent: zod_1.z.number().min(0).max(200), delayedReplenishmentHours: zod_1.z.number().int().min(0).max(168).default(0) }).safeParse(req.body);
    if (!parsed.success)
        return res.status(400).json({ error: 'Invalid stress-test input' });
    const increase = parsed.data.withdrawalIncreasePercent;
    const branches = database_1.db.prepare('SELECT * FROM branches WHERE bank_id=?').all(req.user.bankId).filter(branch => !req.user.branchId || branch.id === req.user.branchId);
    const affected = branches.map(b => {
        const historical = database_1.db.prepare(`SELECT COALESCE(AVG(amount),0) average FROM withdrawal_history WHERE branch_id=? AND demand_date>=date('now','-28 days')`).get(b.id);
        const demand = Math.round(historical.average || b.expected_outflows);
        const revisedDemand = Math.round(demand * (1 + increase / 100));
        const projectedCash = b.cash_available + b.expected_inflows - b.expected_outflows * Math.min(1, parsed.data.delayedReplenishmentHours / 24);
        const projectedAllocatable = projectedCash - Math.max(b.operational_reserve, b.minimum_reserve) - commitments(b.id);
        const additionalCash = Math.max(0, revisedDemand - projectedAllocatable);
        const shortageHours = additionalCash > 0 ? Math.max(1, Math.round(projectedAllocatable / Math.max(1, revisedDemand) * 24)) : null;
        return { id: b.id, name: b.name, currentCash: b.cash_available, projectedCash, revisedDemand, additionalCash, shortageHours, status: additionalCash > 0 ? 'Shortage' : 'Covered' };
    });
    res.json({ simulation: true, model: 'Historical daily average scaled by requested demand surge; actual balances unchanged',
        increasePercent: increase, delayedReplenishmentHours: parsed.data.delayedReplenishmentHours, affectedBranches: affected,
        additionalCashRequired: affected.reduce((sum, b) => sum + b.additionalCash, 0) });
});
app.get('/api/bank/alerts', auth, bankScope, (req, res) => {
    if (req.user.role === 'branch_manager' || req.user.role === 'branch_admin') {
        return res.json(database_1.db.prepare('SELECT a.*,br.name branch_name FROM alerts a LEFT JOIN branches br ON br.id=a.branch_id WHERE a.bank_id=? AND a.branch_id=? ORDER BY a.created_at DESC').all(req.user.bankId, req.user.branchId));
    }
    res.json(database_1.db.prepare('SELECT a.*,br.name branch_name FROM alerts a LEFT JOIN branches br ON br.id=a.branch_id WHERE a.bank_id=? ORDER BY a.created_at DESC').all(req.user.bankId));
});
app.post('/api/bank/alerts/:id/resolve', auth, bankScope, (req, res) => {
    const alert = database_1.db.prepare('SELECT * FROM alerts WHERE id=? AND bank_id=?').get(req.params.id, req.user.bankId);
    if (!alert)
        return res.status(404).json({ error: 'Alert not found' });
    if (req.user.branchId && alert.branch_id !== req.user.branchId)
        return res.status(404).json({ error: 'Alert not found' });
    database_1.db.prepare("UPDATE alerts SET status='Resolved' WHERE id=?").run(alert.id);
    res.json(database_1.db.prepare('SELECT * FROM alerts WHERE id=?').get(alert.id));
});
app.get('/api/notifications', auth, (req, res) => {
    res.json(database_1.db.prepare('SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC').all(req.user.id));
});
app.get('/api/bank/audit', auth, bankScope, (req, res) => {
    if (!requireBankFinancialRole(req, res))
        return;
    res.json(database_1.db.prepare('SELECT * FROM audit_logs WHERE bank_id=? ORDER BY created_at DESC LIMIT 100').all(req.user.bankId));
});
app.get('/api/requests/:id/history', auth, (req, res) => {
    const request = database_1.db.prepare('SELECT * FROM customer_requests WHERE id=?').get(req.params.id);
    if (!request)
        return res.status(404).json({ error: 'Request not found' });
    if (req.user.role === 'customer' && request.customer_id !== req.user.id)
        return res.status(403).json({ error: 'Forbidden' });
    if (['bank_admin', 'branch_admin', 'branch_manager', 'cash_ops'].includes(req.user.role) && req.user.bankId !== request.bank_id)
        return res.status(403).json({ error: 'Forbidden' });
    if (!['customer', 'bank_admin', 'branch_admin', 'branch_manager', 'cash_ops', 'platform_admin'].includes(req.user.role))
        return res.status(403).json({ error: 'Forbidden' });
    res.json(database_1.db.prepare('SELECT * FROM request_history WHERE request_id=? ORDER BY created_at ASC').all(request.id));
});
io.on('connection', socket => {
    const user = socket.data.user;
    socket.join(`user:${user.id}`);
    if (user.bankId && ['bank_admin', 'branch_admin', 'branch_manager', 'cash_ops'].includes(user.role))
        socket.join(`bank:${user.bankId}`);
    if (user.branchId)
        socket.join(`branch:${user.branchId}`);
});
app.use((error, _req, res, _next) => {
    if (error instanceof multer_1.default.MulterError)
        return res.status(400).json({ error: error.code === 'LIMIT_FILE_SIZE' ? 'Document exceeds the 5 MB limit' : 'Invalid upload' });
    if (error.message.includes('Only PDF, JPG and PNG'))
        return res.status(400).json({ error: error.message });
    console.error(error);
    res.status(500).json({ error: 'The request could not be completed' });
});
httpServer.listen(port, () => console.log(`LIQUIDFLOW middleware listening on http://localhost:${port}`));

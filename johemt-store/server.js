// Johemt Store — standalone server for Seenode
// Node.js (no framework) + PostgreSQL (pg) when DATABASE_URL is set,
// JSON-file store otherwise (local development only — on Seenode the
// filesystem is ephemeral, so production MUST use the managed Postgres).
// Env vars (set in the Seenode dashboard, never in this repo):
//   PORT         - port to listen on (Seenode Port field; default 80)
//   DATABASE_URL - Postgres connection string from the Seenode database
//   OWNER_PIN    - initial owner-panel PIN (Johemt sets/changes it in Cobros;
//                  after the first change it lives hashed in the database)
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || 80);
const HOST = '0.0.0.0';
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data', 'data.json');
const MAX_BODY = 8 * 1024 * 1024; // 8 MB (photos arrive downscaled by the client)
const PROVINCES = ['Pinar del Río','Artemisa','La Habana','Mayabeque','Matanzas','Cienfuegos','Villa Clara','Sancti Spíritus','Ciego de Ávila','Camagüey','Las Tunas','Holguín','Granma','Santiago de Cuba','Guantánamo','Isla de la Juventud'];
const CATEGORIES = ['Alimentos', 'Electrónica', 'Hogar', 'Cocina', 'Ropa', 'Otros'];
const PAYMENTS = [
  { id: 'transfermovil', name: 'Transfermóvil' },
  { id: 'zelle', name: 'Zelle' },
  { id: 'efectivo', name: 'Efectivo al entregar' },
];
const DEFAULT_SETTINGS = {
  transfermovil: 'Aún no has puesto tus datos de Transfermóvil. Entra al panel del dueño → Cobros y escríbelos ahí.',
  zelle: 'Aún no has puesto tu correo o teléfono de Zelle. Entra al panel del dueño → Cobros y escríbelo ahí.',
  efectivo: 'Paga en efectivo cuando recibas tu pedido en tu casa.',
};
const SEED_PRODUCTS = [
  // ONLY the two real live products. No sample/test products.
  { name: 'Linterna', priceCup: 8000, stock: 4, category: 'Hogar', description: '', emoji: '🏠', photos: [] },
  { name: 'Olla eléctrica 2L + espátula de silicona gratis', priceCup: 30000, stock: 1, category: 'Cocina', description: 'Olla eléctrica 2L, antiadherente, con apagado automático. Incluye espátula de silicona gratis.', emoji: '🍲', photos: ['/img/olla.jpg'] },
];

// ---------- helpers ----------
function svgImg(bg, emoji, label) {
  const s = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="450"><rect width="600" height="450" fill="${bg}"/><text x="300" y="230" font-size="150" text-anchor="middle">${emoji}</text><text x="300" y="400" font-size="34" font-weight="bold" fill="#fff" text-anchor="middle">${label}</text></svg>`;
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(s);
}
function money(n) { return Number(n || 0).toLocaleString('es-CU') + ' CUP'; }
function normPhone(v) {
  v = String(v || '').replace(/[\s\-()]/g, '');
  if (v.startsWith('+53')) v = v.slice(3);
  if (v.startsWith('53') && v.length === 10) v = v.slice(2);
  return v;
}
const isPhone = v => /^\d{8}$/.test(normPhone(v));
const isEmail = v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v || '');
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pw, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}
function checkPassword(pw, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const h = crypto.scryptSync(pw, salt, 64).toString('hex');
  const a = Buffer.from(h, 'hex'), b = Buffer.from(hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function newToken() { return crypto.randomBytes(32).toString('hex'); }
function publicUser(u) {
  if (!u) return null;
  const { passHash, ...rest } = u;
  return rest;
}
function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', c => { size += c.length; if (size > MAX_BODY) { reject(new Error('body too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch (e) { reject(new Error('invalid json')); }
    });
    req.on('error', reject);
  });
}

// ---------- JSON-file store (local dev only) ----------
class JsonStore {
  constructor(file) { this.file = file; this.db = null; }
  load() {
    try { this.db = JSON.parse(fs.readFileSync(this.file, 'utf8')); }
    catch { this.db = null; }
    if (!this.db || !Array.isArray(this.db.products)) {
      this.db = { users: [], products: [], orders: [], sessions: [], settings: { ...DEFAULT_SETTINGS }, ownerPinHash: null, seq: { user: 1, product: 1, order: 1 } };
    }
    return this.db;
  }
  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.db));
  }
  async init() { this.load(); await this.seedIfEmpty(); }
  async seedIfEmpty() {
    if (this.db.products.length === 0) {
      for (const p of SEED_PRODUCTS) this.db.products.push({ id: this.db.seq.product++, ...p });
      this.save();
    }
  }
  async getSettings() { return { ...this.db.settings }; }
  async setSettings(s) { Object.assign(this.db.settings, s); this.save(); }
  async getOwnerPinHash() { return this.db.ownerPinHash; }
  async setOwnerPinHash(h) { this.db.ownerPinHash = h; this.save(); }
  async listProducts() { return this.db.products.map(p => ({ ...p, photos: [...(p.photos || [])] })); }
  async getProduct(id) { return this.db.products.find(p => p.id === Number(id)) || null; }
  async createProduct(p) { const row = { id: this.db.seq.product++, photos: [], ...p }; this.db.products.push(row); this.save(); return row; }
  async updateProduct(id, patch) {
    const p = this.db.products.find(x => x.id === Number(id)); if (!p) return null;
    Object.assign(p, patch); this.save(); return p;
  }
  async deleteProduct(id) { this.db.products = this.db.products.filter(x => x.id !== Number(id)); this.save(); }
  async findUserByKey(key) {
    return this.db.users.find(u => (u.email && u.email.toLowerCase() === key) || (u.phone && normPhone(u.phone) === key)) || null;
  }
  async getUserById(id) { return this.db.users.find(u => u.id === Number(id)) || null; }
  async createUser(u) { const row = { id: this.db.seq.user++, photo: '', province: '', address: '', ...u }; this.db.users.push(row); this.save(); return row; }
  async updateUser(id, patch) { const u = this.db.users.find(x => x.id === Number(id)); if (!u) return null; Object.assign(u, patch); this.save(); return u; }
  async listUsers() { return this.db.users.map(publicUser); }
  async createOrder(o) {
    const row = { id: this.db.seq.order++, status: 'Pendiente', createdAt: new Date().toISOString(), ...o };
    this.db.orders.push(row);
    for (const it of o.items) { const p = this.db.products.find(x => x.id === it.productId); if (p) p.stock = Math.max(0, p.stock - it.qty); }
    this.save(); return row;
  }
  async listOrders() { return [...this.db.orders].reverse(); }
  async listOrdersByCustomer(cid) { return this.db.orders.filter(o => o.customerId === Number(cid)).reverse(); }
  async updateOrderStatus(id, status) { const o = this.db.orders.find(x => x.id === Number(id)); if (!o) return null; o.status = status; this.save(); return o; }
  async createSession(userId, role) {
    const s = { token: newToken(), userId, role, createdAt: Date.now() };
    this.db.sessions.push(s); this.save(); return s.token;
  }
  async getSession(token) { return this.db.sessions.find(s => s.token === token) || null; }
  async deleteSession(token) { this.db.sessions = this.db.sessions.filter(s => s.token !== token); this.save(); }
}

// ---------- Postgres store (Seenode production) ----------
const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY, name TEXT NOT NULL, email TEXT, phone TEXT,
  province TEXT DEFAULT '', address TEXT DEFAULT '', photo TEXT DEFAULT '',
  pass_hash TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_idx ON users (lower(email)) WHERE email <> '';
CREATE UNIQUE INDEX IF NOT EXISTS users_phone_idx ON users (phone) WHERE phone <> '';
CREATE TABLE IF NOT EXISTS products (
  id SERIAL PRIMARY KEY, name TEXT NOT NULL, price_cup INTEGER NOT NULL DEFAULT 0,
  stock INTEGER NOT NULL DEFAULT 0, category TEXT NOT NULL DEFAULT 'Otros',
  description TEXT DEFAULT '', emoji TEXT DEFAULT '🛍️', photos JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS orders (
  id SERIAL PRIMARY KEY, customer_id INTEGER REFERENCES users(id),
  name TEXT NOT NULL, phone TEXT NOT NULL, address TEXT NOT NULL, province TEXT DEFAULT '',
  payment TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'Pendiente',
  total INTEGER NOT NULL DEFAULT 0, items JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY, user_id INTEGER, role TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);
`;
class PgStore {
  constructor(pool) { this.pool = pool; }
  async init() {
    await this.pool.query(SCHEMA);
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
      await this.pool.query('INSERT INTO settings(key,value) VALUES($1,$2) ON CONFLICT (key) DO NOTHING', [k, v]);
    }
    const { rows } = await this.pool.query('SELECT COUNT(*)::int AS n FROM products');
    if (rows[0].n === 0) {
      for (const p of SEED_PRODUCTS) {
        await this.pool.query(
          'INSERT INTO products(name,price_cup,stock,category,description,emoji,photos) VALUES($1,$2,$3,$4,$5,$6,$7)',
          [p.name, p.priceCup, p.stock, p.category, p.description, p.emoji, JSON.stringify(p.photos)]);
      }
    }
  }
  rowProduct(r) { return r ? { id: r.id, name: r.name, priceCup: r.price_cup, stock: r.stock, category: r.category, description: r.description || '', emoji: r.emoji, photos: r.photos || [] } : null; }
  rowUser(r) { return r ? { id: r.id, name: r.name, email: r.email || '', phone: r.phone || '', province: r.province || '', address: r.address || '', photo: r.photo || '' } : null; }
  rowOrder(r) { return r ? { id: r.id, customerId: r.customer_id, name: r.name, phone: r.phone, address: r.address, province: r.province || '', payment: r.payment, status: r.status, total: r.total, items: r.items || [], date: r.created_at } : null; }
  async getSettings() { const { rows } = await this.pool.query('SELECT key,value FROM settings'); return Object.fromEntries(rows.map(r => [r.key, r.value])); }
  async setSettings(s) { for (const [k, v] of Object.entries(s)) await this.pool.query('INSERT INTO settings(key,value) VALUES($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value', [k, v]); }
  async getOwnerPinHash() { const { rows } = await this.pool.query("SELECT value FROM settings WHERE key='owner_pin_hash'"); return rows[0]?.value || null; }
  async setOwnerPinHash(h) { await this.pool.query("INSERT INTO settings(key,value) VALUES('owner_pin_hash',$1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value", [h]); }
  async listProducts() { const { rows } = await this.pool.query('SELECT * FROM products ORDER BY id'); return rows.map(r => this.rowProduct(r)); }
  async getProduct(id) { const { rows } = await this.pool.query('SELECT * FROM products WHERE id=$1', [Number(id)]); return this.rowProduct(rows[0]); }
  async createProduct(p) {
    const { rows } = await this.pool.query(
      'INSERT INTO products(name,price_cup,stock,category,description,emoji,photos) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',
      [p.name, p.priceCup, p.stock, p.category, p.description || '', p.emoji || '🛍️', JSON.stringify(p.photos || [])]);
    return this.rowProduct(rows[0]);
  }
  async updateProduct(id, patch) {
    const cur = await this.getProduct(id); if (!cur) return null;
    const next = { ...cur, ...patch };
    const { rows } = await this.pool.query(
      'UPDATE products SET name=$1,price_cup=$2,stock=$3,category=$4,description=$5,emoji=$6,photos=$7 WHERE id=$8 RETURNING *',
      [next.name, next.priceCup, next.stock, next.category, next.description, next.emoji, JSON.stringify(next.photos || []), Number(id)]);
    return this.rowProduct(rows[0]);
  }
  async deleteProduct(id) { await this.pool.query('DELETE FROM products WHERE id=$1', [Number(id)]); }
  async findUserByKey(key) {
    const { rows } = await this.pool.query('SELECT * FROM users WHERE lower(email)=$1 OR phone=$2 LIMIT 1', [key, key]);
    const r = rows[0]; if (!r) return null;
    return { ...this.rowUser(r), passHash: r.pass_hash };
  }
  async getUserById(id) { const { rows } = await this.pool.query('SELECT * FROM users WHERE id=$1', [Number(id)]); const r = rows[0]; return r ? { ...this.rowUser(r), passHash: r.pass_hash } : null; }
  async createUser(u) {
    const { rows } = await this.pool.query(
      'INSERT INTO users(name,email,phone,province,address,photo,pass_hash) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',
      [u.name, u.email || '', u.phone || '', u.province || '', u.address || '', u.photo || '', u.passHash]);
    return { ...this.rowUser(rows[0]), passHash: rows[0].pass_hash };
  }
  async updateUser(id, patch) {
    const cur = await this.getUserById(id); if (!cur) return null;
    const next = { ...cur, ...patch };
    const { rows } = await this.pool.query(
      'UPDATE users SET name=$1,email=$2,phone=$3,province=$4,address=$5,photo=$6 WHERE id=$7 RETURNING *',
      [next.name, next.email, next.phone, next.province, next.address, next.photo, Number(id)]);
    return { ...this.rowUser(rows[0]), passHash: rows[0].pass_hash };
  }
  async listUsers() { const { rows } = await this.pool.query('SELECT * FROM users ORDER BY id'); return rows.map(r => this.rowUser(r)); }
  async createOrder(o) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      for (const it of o.items) {
        const { rows } = await client.query('SELECT stock FROM products WHERE id=$1 FOR UPDATE', [it.productId]);
        if (!rows[0] || rows[0].stock < it.qty) throw new Error('Sin stock suficiente: ' + it.name);
      }
      const { rows } = await client.query(
        'INSERT INTO orders(customer_id,name,phone,address,province,payment,total,items) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',
        [o.customerId, o.name, o.phone, o.address, o.province || '', o.payment, o.total, JSON.stringify(o.items)]);
      for (const it of o.items) await client.query('UPDATE products SET stock = GREATEST(0, stock - $1) WHERE id=$2', [it.qty, it.productId]);
      await client.query('COMMIT');
      return this.rowOrder(rows[0]);
    } catch (e) { await client.query('ROLLBACK'); throw e; }
    finally { client.release(); }
  }
  async listOrders() { const { rows } = await this.pool.query('SELECT * FROM orders ORDER BY id DESC'); return rows.map(r => this.rowOrder(r)); }
  async listOrdersByCustomer(cid) { const { rows } = await this.pool.query('SELECT * FROM orders WHERE customer_id=$1 ORDER BY id DESC', [Number(cid)]); return rows.map(r => this.rowOrder(r)); }
  async updateOrderStatus(id, status) { const { rows } = await this.pool.query('UPDATE orders SET status=$1 WHERE id=$2 RETURNING *', [status, Number(id)]); return this.rowOrder(rows[0]); }
  async createSession(userId, role) { const t = newToken(); await this.pool.query('INSERT INTO sessions(token,user_id,role) VALUES($1,$2,$3)', [t, userId, role]); return t; }
  async getSession(token) { const { rows } = await this.pool.query('SELECT * FROM sessions WHERE token=$1', [token]); const r = rows[0]; return r ? { token: r.token, userId: r.user_id, role: r.role } : null; }
  async deleteSession(token) { await this.pool.query('DELETE FROM sessions WHERE token=$1', [token]); }
}

// ---------- HTTP layer ----------
let store = null;
let usePostgres = false;

function authToken(req) {
  const h = req.headers.authorization || '';
  return h.startsWith('Bearer ') ? h.slice(7) : null;
}
async function requireUser(req, res) {
  const s = await store.getSession(authToken(req));
  if (!s || s.role !== 'customer') { sendJson(res, 401, { ok: false, error: 'Inicia sesión para continuar.' }); return null; }
  const u = await store.getUserById(s.userId);
  if (!u) { sendJson(res, 401, { ok: false, error: 'Sesión inválida.' }); return null; }
  return u;
}
async function requireOwner(req, res) {
  const s = await store.getSession(authToken(req));
  if (!s || s.role !== 'owner') { sendJson(res, 401, { ok: false, error: 'Solo el dueño.' }); return null; }
  return true;
}
async function verifyOwnerPin(pin) {
  const stored = await store.getOwnerPinHash();
  if (stored) return checkPassword(String(pin), stored);
  if (process.env.OWNER_PIN) {
    const a = crypto.createHash('sha256').update(String(pin)).digest();
    const b = crypto.createHash('sha256').update(process.env.OWNER_PIN).digest();
    return crypto.timingSafeEqual(a, b);
  }
  return false; // no PIN configured anywhere: owner panel stays locked
}

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };

async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;

  // --- static files ---
  if (req.method === 'GET' && p === '/img/olla.jpg') {
    try {
      const buf = Buffer.from(fs.readFileSync(path.join(__dirname, 'public', 'img', 'olla.jpg.b64'), 'utf8').trim(), 'base64');
      res.writeHead(200, { 'Content-Type': 'image/jpeg' });
      return res.end(buf);
    } catch { res.writeHead(404); return res.end('No encontrado'); }
  }
  if (req.method === 'GET' && !p.startsWith('/api/')) {
    let file = p === '/' ? 'index.html' : p.slice(1);
    file = path.normalize(file).replace(/^(\.\.[\/\\])+/, '');
    const full = path.join(__dirname, 'public', file);
    if (!full.startsWith(path.join(__dirname, 'public'))) { res.writeHead(403); return res.end(); }
    try {
      const data = fs.readFileSync(full);
      res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' });
      return res.end(data);
    } catch { res.writeHead(404); return res.end('No encontrado'); }
  }

  // --- API ---
  try {
    const body = (req.method === 'POST' || req.method === 'PUT' || req.method === 'DELETE') ? await readBody(req) : {};

    if (p === '/api/health') return sendJson(res, 200, { ok: true, db: usePostgres ? 'postgres' : 'json', time: new Date().toISOString() });
    if (p === '/api/settings' && req.method === 'GET') {
      const s = await store.getSettings();
      return sendJson(res, 200, { ok: true, settings: s, payments: PAYMENTS, categories: CATEGORIES, provinces: PROVINCES });
    }
    if (p === '/api/products' && req.method === 'GET') {
      const products = await store.listProducts();
      const out = products.map(pr => ({ ...pr, photos: (pr.photos && pr.photos.length ? pr.photos : [svgImg('#c8102e', pr.emoji || '🛍️', pr.name)]) }));
      return sendJson(res, 200, { ok: true, products: out });
    }

    // --- customers ---
    if (p === '/api/auth/register' && req.method === 'POST') {
      const id = String(body.id || '').trim(), pass = String(body.password || ''), name = String(body.name || '').trim();
      if (!isEmail(id) && !isPhone(id)) return sendJson(res, 400, { ok: false, error: 'Escribe un correo válido o un teléfono de Cuba de 8 dígitos.' });
      if (pass.length < 4) return sendJson(res, 400, { ok: false, error: 'La contraseña debe tener al menos 4 caracteres.' });
      if (name.length < 2) return sendJson(res, 400, { ok: false, error: 'Escribe tu nombre.' });
      const key = isEmail(id) ? id.toLowerCase() : normPhone(id);
      if (await store.findUserByKey(key)) return sendJson(res, 400, { ok: false, error: 'Ya existe una cuenta con ese correo o teléfono. Inicia sesión.' });
      const u = await store.createUser({ name, email: isEmail(id) ? id.toLowerCase() : '', phone: isPhone(id) ? normPhone(id) : '', passHash: hashPassword(pass) });
      const token = await store.createSession(u.id, 'customer');
      return sendJson(res, 200, { ok: true, token, user: publicUser(u) });
    }
    if (p === '/api/auth/login' && req.method === 'POST') {
      const id = String(body.id || '').trim(), pass = String(body.password || '');
      const key = isEmail(id) ? id.toLowerCase() : normPhone(id);
      const u = await store.findUserByKey(key);
      if (!u || !checkPassword(pass, u.passHash)) return sendJson(res, 401, { ok: false, error: 'Correo/teléfono o contraseña incorrectos.' });
      const token = await store.createSession(u.id, 'customer');
      return sendJson(res, 200, { ok: true, token, user: publicUser(u) });
    }
    if (p === '/api/auth/logout' && req.method === 'POST') {
      await store.deleteSession(authToken(req)); return sendJson(res, 200, { ok: true });
    }
    if (p === '/api/me' && req.method === 'GET') {
      const u = await requireUser(req, res); if (!u) return;
      return sendJson(res, 200, { ok: true, user: publicUser(u) });
    }
    if (p === '/api/me' && req.method === 'PUT') {
      const u = await requireUser(req, res); if (!u) return;
      const phone = normPhone(body.phone || '');
      if (body.phone && !isPhone(phone)) return sendJson(res, 400, { ok: false, error: 'El teléfono debe tener 8 dígitos.' });
      if (body.photo && String(body.photo).length > 2_000_000) return sendJson(res, 400, { ok: false, error: 'La foto es muy grande.' });
      const upd = await store.updateUser(u.id, {
        name: String(body.name || u.name).trim() || u.name,
        email: String(body.email || '').trim(),
        phone, province: String(body.province || ''), address: String(body.address || '').trim(),
        ...(body.photo !== undefined ? { photo: String(body.photo) } : {}),
      });
      return sendJson(res, 200, { ok: true, user: publicUser(upd) });
    }
    if (p === '/api/my-orders' && req.method === 'GET') {
      const u = await requireUser(req, res); if (!u) return;
      return sendJson(res, 200, { ok: true, orders: await store.listOrdersByCustomer(u.id) });
    }
    if (p === '/api/orders' && req.method === 'POST') {
      const u = await requireUser(req, res); if (!u) return;
      const phone = normPhone(body.phone || '');
      const address = String(body.address || '').trim();
      if (!isPhone(phone)) return sendJson(res, 400, { ok: false, error: 'Pon un teléfono de Cuba válido (8 dígitos).' });
      if (address.length < 5) return sendJson(res, 400, { ok: false, error: 'Pon tu dirección de entrega.' });
      if (!PAYMENTS.some(x => x.id === body.payment)) return sendJson(res, 400, { ok: false, error: 'Elige cómo pagas.' });
      const items = Array.isArray(body.items) ? body.items : [];
      if (!items.length) return sendJson(res, 400, { ok: false, error: 'Tu carrito está vacío.' });
      const full = [];
      for (const it of items) {
        const pr = await store.getProduct(it.productId);
        if (!pr) return sendJson(res, 400, { ok: false, error: 'Un producto ya no existe.' });
        const qty = Math.max(1, Math.min(Number(it.qty) || 1, pr.stock));
        if (qty < 1 || pr.stock < 1) return sendJson(res, 400, { ok: false, error: 'Sin stock: ' + pr.name });
        full.push({ productId: pr.id, name: pr.name, price: pr.priceCup, qty });
      }
      const total = full.reduce((a, i) => a + i.price * i.qty, 0);
      try {
        const order = await store.createOrder({ customerId: u.id, name: u.name, phone, address, province: u.province || '', payment: body.payment, total, items: full });
        await store.updateUser(u.id, { phone, address });
        return sendJson(res, 200, { ok: true, order });
      } catch (e) { return sendJson(res, 400, { ok: false, error: e.message || 'No se pudo crear el pedido.' }); }
    }

    // --- owner ---
    if (p === '/api/owner/verify' && req.method === 'POST') {
      if (!await verifyOwnerPin(body.pin || '')) return sendJson(res, 401, { ok: false, error: 'Clave incorrecta.' });
      const token = await store.createSession(null, 'owner');
      return sendJson(res, 200, { ok: true, token });
    }
    if (p === '/api/owner/pin' && req.method === 'PUT') {
      if (!await requireOwner(req, res)) return;
      if (!await verifyOwnerPin(body.currentPin || '')) return sendJson(res, 401, { ok: false, error: 'La clave actual no es correcta.' });
      if (String(body.newPin || '').length < 4) return sendJson(res, 400, { ok: false, error: 'La clave nueva debe tener al menos 4 caracteres.' });
      await store.setOwnerPinHash(hashPassword(String(body.newPin)));
      return sendJson(res, 200, { ok: true });
    }
    if (p === '/api/owner/orders' && req.method === 'GET') {
      if (!await requireOwner(req, res)) return;
      return sendJson(res, 200, { ok: true, orders: await store.listOrders() });
    }
    if (p === '/api/owner/customers' && req.method === 'GET') {
      if (!await requireOwner(req, res)) return;
      const users = await store.listUsers();
      const orders = await store.listOrders();
      const out = users.map(u => {
        const mine = orders.filter(o => o.customerId === u.id);
        return { ...u, orderCount: mine.length, totalSpent: mine.reduce((a, o) => a + o.total, 0) };
      });
      return sendJson(res, 200, { ok: true, customers: out });
    }
    if (p === '/api/owner/settings' && req.method === 'GET') {
      if (!await requireOwner(req, res)) return;
      return sendJson(res, 200, { ok: true, settings: await store.getSettings() });
    }
    if (p === '/api/owner/settings' && req.method === 'PUT') {
      if (!await requireOwner(req, res)) return;
      const s = {};
      for (const k of ['transfermovil', 'zelle', 'efectivo']) if (body[k] !== undefined) s[k] = String(body[k]);
      await store.setSettings(s);
      return sendJson(res, 200, { ok: true });
    }
    if (p === '/api/owner/products' && req.method === 'POST') {
      if (!await requireOwner(req, res)) return;
      const name = String(body.name || '').trim();
      const priceCup = Number(body.priceCup), stock = Number(body.stock);
      if (name.length < 2 || !(priceCup > 0) || isNaN(stock) || stock < 0) return sendJson(res, 400, { ok: false, error: 'Revisa nombre, precio y stock.' });
      if (!CATEGORIES.includes(body.category)) return sendJson(res, 400, { ok: false, error: 'Categoría no válida.' });
      const pr = await store.createProduct({ name, priceCup, stock, category: body.category, description: String(body.description || ''), emoji: String(body.emoji || '🛍️'), photos: Array.isArray(body.photos) ? body.photos.slice(0, 8) : [] });
      return sendJson(res, 200, { ok: true, product: pr });
    }
    const mProd = p.match(/^\/api\/owner\/products\/(\d+)$/);
    if (mProd && req.method === 'PUT') {
      if (!await requireOwner(req, res)) return;
      const cur = await store.getProduct(mProd[1]); if (!cur) return sendJson(res, 404, { ok: false, error: 'Producto no encontrado.' });
      const patch = {};
      if (body.name !== undefined) patch.name = String(body.name).trim();
      if (body.priceCup !== undefined) patch.priceCup = Number(body.priceCup);
      if (body.stock !== undefined) patch.stock = Number(body.stock);
      if (body.category !== undefined) patch.category = String(body.category);
      if (body.description !== undefined) patch.description = String(body.description);
      if (body.emoji !== undefined) patch.emoji = String(body.emoji);
      if (Array.isArray(body.photos)) patch.photos = body.photos.slice(0, 8);
      return sendJson(res, 200, { ok: true, product: await store.updateProduct(mProd[1], patch) });
    }
    if (mProd && req.method === 'DELETE') {
      if (!await requireOwner(req, res)) return;
      await store.deleteProduct(mProd[1]);
      return sendJson(res, 200, { ok: true });
    }
    const mPhoto = p.match(/^\/api\/owner\/products\/(\d+)\/photos$/);
    if (mPhoto && req.method === 'POST') {
      if (!await requireOwner(req, res)) return;
      const pr = await store.getProduct(mPhoto[1]); if (!pr) return sendJson(res, 404, { ok: false, error: 'Producto no encontrado.' });
      const photos = pr.photos || [];
      if (photos.length >= 8) return sendJson(res, 400, { ok: false, error: 'Ya tienes 8 fotos en este producto.' });
      const data = String(body.data || '');
      if (!data.startsWith('data:image/') || data.length > 2_000_000) return sendJson(res, 400, { ok: false, error: 'Foto no válida o muy grande.' });
      photos.push(data);
      return sendJson(res, 200, { ok: true, product: await store.updateProduct(pr.id, { photos }) });
    }
    const mPhotoDel = p.match(/^\/api\/owner\/products\/(\d+)\/photos\/(\d+)$/);
    if (mPhotoDel && req.method === 'DELETE') {
      if (!await requireOwner(req, res)) return;
      const pr = await store.getProduct(mPhotoDel[1]); if (!pr) return sendJson(res, 404, { ok: false, error: 'Producto no encontrado.' });
      const photos = (pr.photos || []).filter((_, i) => i !== Number(mPhotoDel[2]));
      return sendJson(res, 200, { ok: true, product: await store.updateProduct(pr.id, { photos }) });
    }
    const mStatus = p.match(/^\/api\/owner\/orders\/(\d+)\/status$/);
    if (mStatus && req.method === 'PUT') {
      if (!await requireOwner(req, res)) return;
      if (!['Pendiente', 'Confirmado', 'Entregado', 'Cancelado'].includes(body.status)) return sendJson(res, 400, { ok: false, error: 'Estado no válido.' });
      const o = await store.updateOrderStatus(mStatus[1], body.status);
      if (!o) return sendJson(res, 404, { ok: false, error: 'Pedido no encontrado.' });
      return sendJson(res, 200, { ok: true, order: o });
    }

    return sendJson(res, 404, { ok: false, error: 'Ruta no encontrada.' });
  } catch (e) {
    console.error(e);
    if (!res.headersSent) sendJson(res, 500, { ok: false, error: 'Error del servidor.' });
  }
}

async function main() {
  if (process.env.DATABASE_URL) {
    const { Pool } = require('pg');
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL) ? false : { rejectUnauthorized: false } });
    store = new PgStore(pool);
    usePostgres = true;
    console.log('Store: PostgreSQL');
  } else {
    store = new JsonStore(DATA_FILE);
    console.log('Store: JSON file (SOLO desarrollo local) -> ' + DATA_FILE);
  }
  await store.init();
  const server = http.createServer(handle);
  server.listen(PORT, HOST, () => console.log(`Johemt Store en http://${HOST}:${PORT} (PORT=${PORT})`));
}
if (require.main === module) {
  main().catch(e => { console.error('No se pudo iniciar:', e); process.exit(1); });
}
module.exports = { PgStore, JsonStore, SEED_PRODUCTS, CATEGORIES, PAYMENTS };

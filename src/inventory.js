// Business logic. Every stock change goes through move(), inside a transaction,
// so stock never goes negative and every change leaves an audit row.
class InventoryError extends Error {
  constructor(msg, status = 400) { super(msg); this.status = status; }
}

function tx(db, fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}

function getQty(db, productId, whId) {
  const r = db.prepare('SELECT qty FROM stock WHERE product_id=? AND warehouse_id=?').get(productId, whId);
  return r ? r.qty : 0;
}

function applyDelta(db, productId, whId, delta, kind, note, ts) {
  const cur = getQty(db, productId, whId);
  if (cur + delta < 0) throw new InventoryError(`Insufficient stock: have ${cur}, need ${-delta}`, 409);
  db.prepare(`INSERT INTO stock(product_id, warehouse_id, qty) VALUES (?,?,?)
    ON CONFLICT(product_id, warehouse_id) DO UPDATE SET qty = excluded.qty`).run(productId, whId, cur + delta);
  const q = ts
    ? db.prepare('INSERT INTO movements(product_id,warehouse_id,kind,qty,note,ts) VALUES (?,?,?,?,?,?)')
        .run(productId, whId, kind, delta, note || '', ts)
    : db.prepare('INSERT INTO movements(product_id,warehouse_id,kind,qty,note) VALUES (?,?,?,?,?)')
        .run(productId, whId, kind, delta, note || '');
  return q.lastInsertRowid;
}

function needInt(v, name) {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new InventoryError(`${name} must be a positive whole number`);
  return n;
}

function receive(db, { productId, warehouseId, qty, note, ts }) {
  return tx(db, () => applyDelta(db, productId, warehouseId, needInt(qty, 'qty'), 'IN', note, ts));
}
function ship(db, { productId, warehouseId, qty, note, ts }) {
  return tx(db, () => applyDelta(db, productId, warehouseId, -needInt(qty, 'qty'), 'OUT', note, ts));
}
function transfer(db, { productId, fromId, toId, qty, note }) {
  if (fromId === toId) throw new InventoryError('Source and destination must differ');
  const n = needInt(qty, 'qty');
  return tx(db, () => {
    applyDelta(db, productId, fromId, -n, 'TRANSFER_OUT', note);
    applyDelta(db, productId, toId, n, 'TRANSFER_IN', note);
  });
}
function adjust(db, { productId, warehouseId, newQty, note }) {
  const n = Number(newQty);
  if (!Number.isInteger(n) || n < 0) throw new InventoryError('newQty must be a whole number >= 0');
  return tx(db, () => {
    const delta = n - getQty(db, productId, warehouseId);
    if (delta === 0) return null;
    return applyDelta(db, productId, warehouseId, delta, 'ADJUST', note || 'Cycle count');
  });
}

function listProducts(db) {
  return db.prepare(`
    SELECT p.*, COALESCE(SUM(s.qty),0) AS total_qty,
           ROUND(COALESCE(SUM(s.qty),0)*p.unit_cost,2) AS value,
           CASE WHEN COALESCE(SUM(s.qty),0)=0 THEN 'out'
                WHEN COALESCE(SUM(s.qty),0)<=p.reorder_level THEN 'low' ELSE 'ok' END AS status
    FROM products p LEFT JOIN stock s ON s.product_id=p.id
    GROUP BY p.id ORDER BY p.name`).all();
}

function createProduct(db, { sku, name, category, unitCost, reorderLevel }) {
  if (!sku || !name || !category) throw new InventoryError('sku, name and category are required');
  const cost = Number(unitCost);
  if (!(cost >= 0)) throw new InventoryError('unitCost must be >= 0');
  try {
    return db.prepare('INSERT INTO products(sku,name,category,unit_cost,reorder_level) VALUES (?,?,?,?,?)')
      .run(String(sku).trim().toUpperCase(), name, category, cost, Number.isInteger(+reorderLevel) ? +reorderLevel : 10).lastInsertRowid;
  } catch (e) {
    if (/UNIQUE/.test(e.message)) throw new InventoryError(`SKU ${sku} already exists`, 409);
    throw e;
  }
}

function stockBreakdown(db, productId) {
  return db.prepare(`SELECT w.id warehouse_id, w.name, w.city, COALESCE(s.qty,0) qty
    FROM warehouses w LEFT JOIN stock s ON s.warehouse_id=w.id AND s.product_id=? ORDER BY w.name`).all(productId);
}

function alerts(db) {
  return listProducts(db).filter(p => p.status !== 'ok')
    .map(p => ({ ...p, suggested_reorder: Math.max(p.reorder_level * 2 - p.total_qty, 0) }))
    .sort((a, b) => a.total_qty - b.total_qty);
}

function movements(db, limit = 50) {
  return db.prepare(`SELECT m.id, m.ts, m.kind, m.qty, m.note, p.sku, p.name product, w.name warehouse
    FROM movements m JOIN products p ON p.id=m.product_id JOIN warehouses w ON w.id=m.warehouse_id
    ORDER BY m.ts DESC, m.id DESC LIMIT ?`).all(limit);
}

function dashboard(db) {
  const prods = listProducts(db);
  const byCategory = {};
  for (const p of prods) {
    const c = (byCategory[p.category] ||= { category: p.category, value: 0, units: 0 });
    c.value += p.value; c.units += p.total_qty;
  }
  const byWarehouse = db.prepare(`SELECT w.name, w.city, COALESCE(SUM(s.qty),0) units,
      ROUND(COALESCE(SUM(s.qty*p.unit_cost),0),2) value
    FROM warehouses w LEFT JOIN stock s ON s.warehouse_id=w.id LEFT JOIN products p ON p.id=s.product_id
    GROUP BY w.id ORDER BY value DESC`).all();
  const trend = db.prepare(`SELECT date(ts) day,
      SUM(CASE WHEN kind='IN' THEN qty ELSE 0 END) inbound,
      SUM(CASE WHEN kind='OUT' THEN -qty ELSE 0 END) outbound
    FROM movements GROUP BY date(ts) ORDER BY day DESC LIMIT 14`).all().reverse();
  const top = db.prepare(`SELECT p.sku, p.name, SUM(-m.qty) shipped FROM movements m
    JOIN products p ON p.id=m.product_id WHERE m.kind='OUT' GROUP BY p.id ORDER BY shipped DESC LIMIT 5`).all();
  return {
    kpis: {
      skus: prods.length,
      units: prods.reduce((a, p) => a + p.total_qty, 0),
      value: Math.round(prods.reduce((a, p) => a + p.value, 0) * 100) / 100,
      low: prods.filter(p => p.status === 'low').length,
      out: prods.filter(p => p.status === 'out').length,
    },
    byCategory: Object.values(byCategory).sort((a, b) => b.value - a.value),
    byWarehouse, trend, top,
  };
}

function toCsv(rows) {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  const esc = v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [cols.join(','), ...rows.map(r => cols.map(c => esc(r[c])).join(','))].join('\n');
}

module.exports = { InventoryError, receive, ship, transfer, adjust, listProducts, createProduct,
  stockBreakdown, alerts, movements, dashboard, toCsv };

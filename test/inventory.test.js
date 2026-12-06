const test = require('node:test');
const assert = require('node:assert');
const { open } = require('../src/db');
const inv = require('../src/inventory');
const { seed } = require('../src/seed');
const { createServer } = require('../src/server');

function fresh() {
  const db = open();
  db.prepare("INSERT INTO warehouses(name,city) VALUES ('A','X'),('B','Y')").run();
  const pid = inv.createProduct(db, { sku: 't-1', name: 'Test', category: 'C', unitCost: 10, reorderLevel: 5 });
  return { db, pid };
}

test('receive and ship update stock and log movements', () => {
  const { db, pid } = fresh();
  inv.receive(db, { productId: pid, warehouseId: 1, qty: 20 });
  inv.ship(db, { productId: pid, warehouseId: 1, qty: 8 });
  assert.equal(inv.listProducts(db)[0].total_qty, 12);
  assert.equal(inv.movements(db).length, 2);
});

test('cannot ship more than on hand, and nothing is logged', () => {
  const { db, pid } = fresh();
  inv.receive(db, { productId: pid, warehouseId: 1, qty: 3 });
  assert.throws(() => inv.ship(db, { productId: pid, warehouseId: 1, qty: 4 }), /Insufficient/);
  assert.equal(inv.movements(db).length, 1);
});

test('transfer is atomic: failure rolls back both sides', () => {
  const { db, pid } = fresh();
  inv.receive(db, { productId: pid, warehouseId: 1, qty: 5 });
  assert.throws(() => inv.transfer(db, { productId: pid, fromId: 1, toId: 2, qty: 9 }));
  assert.deepEqual(inv.stockBreakdown(db, pid).map(r => r.qty), [5, 0]);
  inv.transfer(db, { productId: pid, fromId: 1, toId: 2, qty: 2 });
  assert.deepEqual(inv.stockBreakdown(db, pid).map(r => r.qty), [3, 2]);
});

test('adjust sets exact count; no-op when equal', () => {
  const { db, pid } = fresh();
  inv.receive(db, { productId: pid, warehouseId: 1, qty: 10 });
  inv.adjust(db, { productId: pid, warehouseId: 1, newQty: 7 });
  assert.equal(inv.listProducts(db)[0].total_qty, 7);
  assert.equal(inv.adjust(db, { productId: pid, warehouseId: 1, newQty: 7 }), null);
});

test('validation: bad qty and duplicate SKU', () => {
  const { db, pid } = fresh();
  assert.throws(() => inv.receive(db, { productId: pid, warehouseId: 1, qty: -1 }), /positive/);
  assert.throws(() => inv.receive(db, { productId: pid, warehouseId: 1, qty: 1.5 }), /positive/);
  assert.throws(() => inv.createProduct(db, { sku: 'T-1', name: 'x', category: 'c', unitCost: 1 }), /already exists/);
});

test('low and out-of-stock alerts with reorder suggestion', () => {
  const { db, pid } = fresh();
  assert.equal(inv.alerts(db)[0].status, 'out');
  inv.receive(db, { productId: pid, warehouseId: 1, qty: 4 });
  const a = inv.alerts(db)[0];
  assert.equal(a.status, 'low');
  assert.equal(a.suggested_reorder, 6);
  inv.receive(db, { productId: pid, warehouseId: 1, qty: 10 });
  assert.equal(inv.alerts(db).length, 0);
});

test('seed data is consistent: no negative stock, dashboard adds up', () => {
  const db = open(); seed(db);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM stock WHERE qty<0').get().c, 0);
  const d = inv.dashboard(db);
  assert.equal(d.kpis.skus, 20);
  const sum = d.byWarehouse.reduce((a, w) => a + w.value, 0);
  assert.ok(Math.abs(sum - d.kpis.value) < 1);
  assert.ok(d.kpis.low + d.kpis.out >= 3);
});

test('HTTP API: ship over stock returns 409; csv export works', async () => {
  const db = open(); seed(db);
  const srv = createServer(db).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const r = await fetch(base + '/api/ship', { method: 'POST', body: JSON.stringify({ productId: 1, warehouseId: 1, qty: 999999 }) });
    assert.equal(r.status, 409);
    const csv = await (await fetch(base + '/api/export/products.csv')).text();
    assert.match(csv.split('\n')[0], /sku/);
    const html = await (await fetch(base + '/')).text();
    assert.match(html, /Stockyard/);
  } finally { srv.close(); }
});

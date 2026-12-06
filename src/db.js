const { DatabaseSync } = require('node:sqlite');

function open(file = ':memory:') {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS warehouses (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, city TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY, sku TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      category TEXT NOT NULL, unit_cost REAL NOT NULL CHECK (unit_cost >= 0),
      reorder_level INTEGER NOT NULL DEFAULT 10 CHECK (reorder_level >= 0));
    CREATE TABLE IF NOT EXISTS stock (
      product_id INTEGER NOT NULL REFERENCES products(id),
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      qty INTEGER NOT NULL DEFAULT 0 CHECK (qty >= 0),
      PRIMARY KEY (product_id, warehouse_id));
    CREATE TABLE IF NOT EXISTS movements (
      id INTEGER PRIMARY KEY, ts TEXT NOT NULL DEFAULT (datetime('now')),
      product_id INTEGER NOT NULL REFERENCES products(id),
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      kind TEXT NOT NULL CHECK (kind IN ('IN','OUT','TRANSFER_IN','TRANSFER_OUT','ADJUST')),
      qty INTEGER NOT NULL, note TEXT DEFAULT '');
  `);
  return db;
}
module.exports = { open };

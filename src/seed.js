const { open } = require('./db');
const inv = require('./inventory');

// Small deterministic PRNG so the demo data is identical on every machine.
function rng(seed) { return () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296; }

function seed(db) {
  if (db.prepare('SELECT COUNT(*) c FROM products').get().c > 0) return;
  const r = rng(42);
  const whs = [['Bengaluru Hub', 'Bengaluru'], ['Chennai DC', 'Chennai'], ['Mumbai Fulfilment', 'Mumbai']];
  whs.forEach(w => db.prepare('INSERT INTO warehouses(name,city) VALUES (?,?)').run(...w));
  const items = [
    ['ELE-1001', 'Barcode Scanner BX2', 'Electronics', 4200, 15], ['ELE-1002', 'Thermal Label Printer', 'Electronics', 9800, 8],
    ['ELE-1003', 'Handheld Terminal HT7', 'Electronics', 21500, 6], ['PKG-2001', 'Corrugated Box 12x12', 'Packaging', 18, 400],
    ['PKG-2002', 'Bubble Wrap Roll 50m', 'Packaging', 260, 60], ['PKG-2003', 'Packing Tape 48mm', 'Packaging', 45, 200],
    ['PKG-2004', 'Pallet Stretch Film', 'Packaging', 380, 40], ['SAF-3001', 'Safety Helmet', 'Safety', 310, 50],
    ['SAF-3002', 'Hi-Vis Vest', 'Safety', 140, 80], ['SAF-3003', 'Steel-Toe Boots', 'Safety', 1650, 30],
    ['SAF-3004', 'Nitrile Gloves (100)', 'Safety', 520, 70], ['EQP-4001', 'Pallet Jack 2T', 'Equipment', 18500, 3],
    ['EQP-4002', 'Platform Trolley', 'Equipment', 6400, 5], ['EQP-4003', 'Rolling Ladder', 'Equipment', 12500, 2],
    ['OFC-5001', 'Shipping Labels 4x6 (500)', 'Office', 480, 90], ['OFC-5002', 'Marker Pens (12)', 'Office', 190, 40],
    ['OFC-5003', 'Clipboard A4', 'Office', 85, 30], ['PAL-6001', 'Wooden Pallet 1200x1000', 'Pallets', 640, 100],
    ['PAL-6002', 'Plastic Pallet', 'Pallets', 1450, 60], ['PAL-6003', 'Pallet Collar', 'Pallets', 820, 25],
  ];
  const ids = items.map(i => inv.createProduct(db, { sku: i[0], name: i[1], category: i[2], unitCost: i[3], reorderLevel: i[4] }));
  const days = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 19).replace('T', ' ');
  ids.forEach((id, k) => {
    for (let w = 1; w <= 3; w++) {
      const base = Math.round(items[k][4] * (0.4 + r() * 2.2));
      inv.receive(db, { productId: id, warehouseId: w, qty: Math.max(base, 1), note: 'Opening stock', ts: days(14) });
    }
  });
  for (let d = 13; d >= 0; d--) {
    for (let n = 0; n < 6; n++) {
      const k = Math.floor(r() * ids.length), w = 1 + Math.floor(r() * 3);
      const q = 1 + Math.floor(r() * items[k][4] * 0.25) + 1;
      try {
        if (r() < 0.65) inv.ship(db, { productId: ids[k], warehouseId: w, qty: q, note: 'Customer order', ts: days(d) });
        else inv.receive(db, { productId: ids[k], warehouseId: w, qty: q * 2, note: 'Supplier delivery', ts: days(d) });
      } catch (e) { /* skip: not enough stock for this random order */ }
    }
  }
  // make the alert panel interesting
  for (const sku of ['ELE-1003', 'EQP-4003']) {
    const p = db.prepare('SELECT id FROM products WHERE sku=?').get(sku).id;
    for (let w = 1; w <= 3; w++) inv.adjust(db, { productId: p, warehouseId: w, newQty: w === 1 ? 1 : 0, note: 'Cycle count' });
  }
  const p = db.prepare('SELECT id FROM products WHERE sku=?').get('PKG-2003').id;
  for (let w = 1; w <= 3; w++) inv.adjust(db, { productId: p, warehouseId: w, newQty: 40, note: 'Cycle count' });
}

if (require.main === module) {
  const file = process.env.DB_FILE || 'warehouse.db';
  const db = open(file); seed(db); console.log('Seeded', file);
}
module.exports = { seed };

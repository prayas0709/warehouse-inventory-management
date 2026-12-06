const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { open } = require('./db');
const inv = require('./inventory');
const { seed } = require('./seed');

const PUBLIC = path.join(__dirname, '..', 'public');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

function createServer(db) {
  const send = (res, code, body, type = 'application/json') => {
    res.writeHead(code, { 'Content-Type': type + '; charset=utf-8' });
    res.end(type === 'application/json' ? JSON.stringify(body) : body);
  };
  const readBody = req => new Promise((ok, no) => {
    let s = ''; req.on('data', c => { s += c; if (s.length > 1e6) req.destroy(); });
    req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch { no(new inv.InventoryError('Invalid JSON')); } });
  });

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    try {
      if (req.method === 'GET') {
        if (p === '/api/dashboard') return send(res, 200, inv.dashboard(db));
        if (p === '/api/products') return send(res, 200, inv.listProducts(db));
        if (p === '/api/alerts') return send(res, 200, inv.alerts(db));
        if (p === '/api/warehouses') return send(res, 200, db.prepare('SELECT * FROM warehouses').all());
        if (p === '/api/movements') return send(res, 200, inv.movements(db, Math.min(+url.searchParams.get('limit') || 50, 500)));
        if (p === '/api/export/products.csv') return send(res, 200, inv.toCsv(inv.listProducts(db)), 'text/csv');
        let m = p.match(/^\/api\/products\/(\d+)\/stock$/);
        if (m) return send(res, 200, inv.stockBreakdown(db, +m[1]));
        const file = path.join(PUBLIC, p === '/' ? 'index.html' : p);
        if (file.startsWith(PUBLIC) && fs.existsSync(file) && fs.statSync(file).isFile())
          return send(res, 200, fs.readFileSync(file), TYPES[path.extname(file)] || 'application/octet-stream');
        return send(res, 404, { error: 'Not found' });
      }
      if (req.method === 'POST') {
        const b = await readBody(req);
        if (p === '/api/products') return send(res, 201, { id: inv.createProduct(db, b) });
        if (p === '/api/receive') return send(res, 201, { id: inv.receive(db, b) });
        if (p === '/api/ship') return send(res, 201, { id: inv.ship(db, b) });
        if (p === '/api/transfer') { inv.transfer(db, b); return send(res, 201, { ok: true }); }
        if (p === '/api/adjust') return send(res, 201, { id: inv.adjust(db, b) });
      }
      send(res, 404, { error: 'Not found' });
    } catch (e) {
      send(res, e.status || 500, { error: e.message });
    }
  });
}

if (require.main === module) {
  const db = open(process.env.DB_FILE || 'warehouse.db');
  seed(db);
  const port = process.env.PORT || 3000;
  createServer(db).listen(port, () => console.log(`Warehouse dashboard on http://localhost:${port}`));
}
module.exports = { createServer };

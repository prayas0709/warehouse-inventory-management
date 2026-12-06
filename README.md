# Stockyard: Warehouse Inventory Management System

**Live demo:** https://stockyard-aciq.onrender.com - seeded demo data, no login. Hosted on the Render free tier, so the first click after idle can take up to a minute to wake.

A multi-warehouse inventory platform: track stock per location, record receipts, shipments, transfers and cycle counts, get reorder alerts, and watch a live dashboard. No dependencies, just Node.js 22.5+.

![Dashboard](docs/dashboard.png)

## Features
- **Dashboard**: KPIs (SKUs, units, inventory value, low and out-of-stock), received vs shipped trend, value by warehouse and category, top shipped items.
- **Reorder alerts**: items at or below their reorder level, with a suggested order quantity (2x reorder level minus on hand).
- **Stock operations**: receive, ship, transfer between warehouses, cycle-count adjustments.
- **Audit trail**: every change writes a movement row. Nothing edits stock directly.
- **Safety**: stock can never go negative (checked in code and by a database constraint). Transfers are atomic: if either side fails, both roll back.
- **Products**: add SKUs, search, export to CSV.

## Run it
```bash
npm start        # seeds demo data on first run, then http://localhost:3000
npm test         # 8 tests
```
Set `PORT` or `DB_FILE` to change the port or database file.

## Design
| Piece | Choice | Why |
|---|---|---|
| Storage | SQLite via built-in `node:sqlite` | Zero setup, real transactions and constraints |
| API | Plain `node:http` JSON | Small and easy to read; see `src/server.js` |
| Logic | `src/inventory.js` | All stock changes go through one function inside a transaction |
| UI | Vanilla JS + inline SVG | No build step |

### API
`GET /api/dashboard | products | alerts | warehouses | movements | export/products.csv`, `GET /api/products/:id/stock`
`POST /api/products | receive | ship | transfer | adjust`
Errors return JSON `{error}` with 400 (bad input) or 409 (insufficient stock, duplicate SKU).

## Limits
Demo data is generated, single user, no authentication. Next steps: auth and roles, purchase orders, batch/expiry tracking, barcode scan input.

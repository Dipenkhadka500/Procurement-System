# DIPEN SYSTEM — Enterprise Manufacturing ERP

## Project Architecture (3-Tier Folder Separation)
```
dipen-system/
├── frontend/                  # React 19 + Vite + TypeScript + Tailwind + Chart.js + Axios
│   └── src/
│       ├── components/ui/     # DataTable, Modal, PageHeader, StatusBadge
│       ├── contexts/          # AuthContext (JWT + RBAC), NotificationContext (Toast, Confirm, Delay Dialog)
│       ├── layouts/           # ErpLayout (Dark Navy Sidebar, Cyan Accent, Live Top-Right Clock)
│       ├── modules/           # Dashboard, Indents, Suppliers, Forwarders, Quotations, POs, Payments,
│       │                      # Shipments, Tenders, Tender Tracking, Items, BOM, Production, Inventory, GRN, Dispatch, Reports, Users
│       ├── routes/            # ProtectedRoute & ErrorBoundary
│       ├── services/          # Centralized Axios client
│       ├── types/             # TypeScript DTO interfaces
│       └── utils/             # Formatters, Excel (.xlsx) & PDF (.pdf) exports
├── backend/                   # Layered Express + TypeScript REST API
│   └── src/
│       ├── config/            # Environment & Multer file upload validation
│       ├── dto/               # Standardized API response envelope
│       ├── exception/         # Centralized error handling middleware
│       ├── routes/            # Protected REST endpoints (/api/* + /api/docs)
│       ├── security/          # JWT authentication & RBAC permission middleware
│       ├── service/           # Transactional business logic (Inventory, Procurement, Tender, Operations, Reports)
│       └── util/              # Document numbering, FX conversion, Audit logger
├── database/                  # Relational SQL Schema, Migrations, Seeds & Backup Guide
│   ├── migrations/            # 42-table normalized relational schema (001_init_schema.sql)
│   ├── postgres/              # PostgreSQL Flyway schema (V1__init_postgres_schema.sql)
│   ├── seed/                  # Safe, idempotent initial dataset (seedData.ts)
│   ├── db.ts                  # WAL transactional database manager
│   └── backup_restore.md      # Hot backup and restore procedures
├── server.ts                  # Full-stack Node/Express + Vite server (Port 3000)
├── docker-compose.yml         # Multi-container orchestration
└── Dockerfile                 # Production container image
```

## Test Role Accounts (Password for all: `Dipen@2026`)
- **Super Admin (MD)**: `admin`
- **Procurement Officer**: `procurement`
- **Store Officer**: `store`
- **Production Officer**: `production`
- **Dispatch Officer**: `dispatch`

## Running Locally
1. Copy `.env.example` to `.env` and customize secrets.
2. Install dependencies: `npm install`
3. Start development server: `npm run dev` (serves UI & API at `http://localhost:3000`)
4. Build production bundle: `npm run build`
5. Docker Compose: `docker compose up -d --build`

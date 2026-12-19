# DIPEN SYSTEM — Database Backup & Restoration Guide

## 1. Live Embedded Relational Database (SQLite WAL)
- **Database File**: `./database/data/dipen_erp.db`
- **Backup Command (Hot Safe Snapshot)**:
  ```bash
  sqlite3 ./database/data/dipen_erp.db ".backup './database/backups/dipen_erp_$(date +%Y%m%d_%H%M%S).db'"
  ```
- **Restore Command**:
  1. Stop the application server.
  2. Replace `./database/data/dipen_erp.db` with the verified backup snapshot:
     ```bash
     cp ./database/backups/dipen_erp_YYYYMMDD_HHMMSS.db ./database/data/dipen_erp.db
     ```
  3. Restart the server (`npm run dev` or `npm run start`).

## 2. Production PostgreSQL (Docker Compose / Flyway)
- **Backup Command**:
  ```bash
  docker compose exec -T postgres pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc > ./database/backups/dipen_pg_$(date +%Y%m%d_%H%M%S).dump
  ```
- **Restore Command**:
  ```bash
  cat ./database/backups/dipen_pg_YYYYMMDD_HHMMSS.dump | docker compose exec -T postgres pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists
  ```

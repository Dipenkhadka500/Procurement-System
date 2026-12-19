# DIPEN SYSTEM — Windows Desktop Installer (`.exe`)

This folder packages the complete **DIPEN SYSTEM** ERP (same interface, login, RBAC roles, date-wise exchange rates, procurement, inventory, FIFO costing, BOM, production, GRN, dispatch, PDF/Excel exports, and SQLite database) into a standalone **Windows `.exe` installer** that runs both **online and offline** with no browser required.

Where your offline desktop data is stored on Windows:
- Database: `%APPDATA%\DIPEN SYSTEM\dipen_erp.db`
- Uploaded PDFs/attachments: `%APPDATA%\DIPEN SYSTEM\uploads`
- Uninstalling or updating the `.exe` keeps your data safe.

---

## Option 1: Download `.exe` via GitHub Actions (No Windows build tools needed)
1. Push this project to your GitHub repository.
2. Open the repository's **Actions** tab.
3. Click **Build Windows Installer (.exe)** → **Run workflow**.
4. When finished, download **DIPEN-SYSTEM-Windows-Installer** to get **`DIPEN-SYSTEM-Setup-1.0.0.exe`**.

---

## Option 2: Build `.exe` directly on your Windows PC
1. Make sure **Node.js 22 LTS or Node.js 24** is installed.
2. Double-click **`desktop\build-windows-exe.bat`**.
3. Your installer will be created at:
   `desktop\release\DIPEN-SYSTEM-Setup-1.0.0.exe`

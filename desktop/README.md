# Yantra — Windows Desktop Installer (`.exe`)

This folder packages the complete **Yantra** ERP (same interface, light & dark themes, login, RBAC roles, date-wise exchange rates, procurement, inventory, FIFO costing, BOM, production, GRN, dispatch, PDF/Excel exports, and SQLite database) into a standalone **Windows `.exe` installer** that runs both **online and offline** with no browser required.

Where your offline desktop data is stored on Windows:
- Database: `%APPDATA%\Yantra\dipen_erp.db` *(automatically migrated from `%APPDATA%\DIPEN SYSTEM\` if upgrading)*
- Uploaded PDFs/attachments: `%APPDATA%\Yantra\uploads`
- Uninstalling or updating the `.exe` keeps your data safe.

---

## Option 1: Download `.exe` via GitHub Actions (No Windows build tools needed)
1. Push this project to your GitHub repository.
2. Open the repository's **Actions** tab.
3. Click **Build Windows Installer (.exe)** → **Run workflow**.
4. When finished, download **Yantra-Windows-Installer** to get **`Yantra-Setup-1.0.0.exe`**.

---

## Option 2: Build `.exe` directly on your Windows PC
1. Make sure **Node.js 22 LTS or Node.js 24** is installed.
2. Double-click **`desktop\build-windows-exe.bat`**.
3. Your installer will be created at:
   `desktop\release\Yantra-Setup-1.0.0.exe`

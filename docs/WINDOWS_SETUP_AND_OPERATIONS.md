# VahanLedger Transport ERP — Windows Setup & Operating Guide

This step-by-step guide covers installing PostgreSQL on Windows, configuring environment variables, running database migrations, starting VahanLedger ERP in development or production mode, optionally hosting your own India OSRM routing server, and taking reliable daily backups.

---

## 1. Prerequisites on Windows 10 / 11 or Windows Server

1. **Node.js 20 LTS or 22 LTS**
   - Download from [https://nodejs.org](https://nodejs.org) (Windows Installer `.msi`, 64-bit).
   - Verify in **PowerShell**:
     ```powershell
     node -v
     npm -v
     ```
2. **PostgreSQL 16 (Windows Installer)**
   - Download the official EDB installer from [https://www.postgresql.org/download/windows/](https://www.postgresql.org/download/windows/).
   - During setup:
     - Install **PostgreSQL Server**, **pgAdmin 4**, and **Command Line Tools** (`psql`, `pg_dump`, `pg_restore`).
     - Keep default port `5432`.
     - Remember the `postgres` superuser password you choose.
   - Add PostgreSQL `bin` folder (e.g., `C:\Program Files\PostgreSQL\16\bin`) to Windows **System Environment Variables → Path** so `psql` and `pg_dump` work from any PowerShell window.
   - Verify the service is running (`services.msc` → `postgresql-x64-16` → Running) and test:
     ```powershell
     psql -U postgres -c "SELECT version();"
     ```

---

## 2. Create the VahanLedger PostgreSQL Database & App Role

Open **PowerShell** and connect as `postgres`:

```powershell
psql -U postgres
```

Run the following SQL commands (replace strong passwords with your own):

```sql
CREATE ROLE vahanledger_app WITH LOGIN PASSWORD 'REPLACE_WITH_STRONG_APP_PASSWORD';
CREATE DATABASE vahanledger_erp OWNER vahanledger_app;
\c vahanledger_erp
GRANT ALL PRIVILEGES ON SCHEMA public TO vahanledger_app;
\q
```

---

## 3. Configure `.env` (Backend-Only Secrets)

In the VahanLedger project folder (e.g., `C:\VahanLedger`), copy `.env.example` to `.env`:

```powershell
Copy-Item .env.example .env
```

Edit `.env` in Notepad / VS Code and configure:

```env
# PostgreSQL Connection (Windows local or LAN server)
SQL_HOST=127.0.0.1
SQL_PORT=5432
SQL_DB_NAME=vahanledger_erp
SQL_USER=vahanledger_app
SQL_PASSWORD=REPLACE_WITH_STRONG_APP_PASSWORD
SQL_ADMIN_USER=postgres
SQL_ADMIN_PASSWORD=REPLACE_WITH_POSTGRES_ADMIN_PASSWORD

# Application Server
PORT=3000
NODE_ENV=production

# OpenStreetMap & OSRM Routing (never use public demo server in production)
OSM_NOMINATIM_URL=https://nominatim.openstreetmap.org
OSM_USER_AGENT=VahanLedger-ERP/2.0 (ops@yourcompany.in)
# Point to your hosted or self-hosted India OSRM instance once ready:
OSRM_BASE_URL=http://127.0.0.1:5000

# Backend-only encryption key for stored connector secrets (min 32 random chars)
INTEGRATION_ENCRYPTION_KEY=REPLACE_WITH_32_CHAR_RANDOM_SECRET

# GPS Polling Scheduler
GPS_POLLING_ENABLED=true
GPS_POLLING_TICK_MS=120000

# Optional Live Integration Credentials (leave blank until vendor onboarding is complete)
# GPS_PROVIDER_NAME=
# GPS_PROVIDER_API_URL=
# GPS_PROVIDER_API_KEY=
# HDFC_FASTAG_API_URL=
# HDFC_FASTAG_CLIENT_ID=
# HDFC_FASTAG_CERT_PATH=C:\VahanLedger\certs\hdfc-client.crt
# HDFC_FASTAG_KEY_PATH=C:\VahanLedger\certs\hdfc-client.key
# HDFC_FASTAG_CA_PATH=C:\VahanLedger\certs\hdfc-ca.crt
# HDFC_FASTAG_ENCRYPTION_KEY=
# BPCL_SMARTFLEET_API_URL=
# BPCL_SMARTFLEET_API_KEY=
```

> **Security Rule:** Never commit `.env` or certificate files (`.crt`, `.key`, `.pem`) to Git, and never place API keys or certificates in `VITE_*` variables.

---

## 4. Install Dependencies & Apply Database Migrations

From PowerShell inside the project root:

```powershell
npm install
npx drizzle-kit push --config=src/db/drizzle.config.ts
```

Confirm Drizzle reports `[✓] Changes applied` with zero errors.

---

## 5. Build & Start the ERP Application

### Development Mode
```powershell
npm run dev
```

### Production Mode (Recommended for Office / Server Deployment)
```powershell
npm run build
$env:NODE_ENV="production"
npm start
```

Open a browser to `http://localhost:3000` (or `http://<YOUR_SERVER_LAN_IP>:3000` for office staff after allowing TCP port `3000` in Windows Defender Firewall).

### Running Automatically as a Windows Background Service (PM2)
```powershell
npm install -g pm2
pm2 start "npx tsx server.ts" --name vahanledger-erp
pm2 save
```

---

## 6. Optional: Self-Hosting India OSRM Routing on Windows (Docker Desktop)

To run unlimited, zero-cost offline road routing across India:

1. Install **Docker Desktop for Windows**.
2. Download the India OpenStreetMap extract (`india-latest.osm.pbf`) from [Geofabrik](https://download.geofabrik.de/asia/india.html) into `C:\osrm-data\`.
3. Preprocess and run OSRM:
   ```powershell
   docker run -t -v C:\osrm-data:/data ghcr.io/project-osrm/osrm-backend osrm-extract -p /opt/car.lua /data/india-latest.osm.pbf
   docker run -t -v C:\osrm-data:/data ghcr.io/project-osrm/osrm-backend osrm-partition /data/india-latest.osrm
   docker run -t -v C:\osrm-data:/data ghcr.io/project-osrm/osrm-backend osrm-customize /data/india-latest.osrm
   docker run -d --restart unless-stopped --name india-osrm -p 5000:5000 -v C:\osrm-data:/data ghcr.io/project-osrm/osrm-backend osrm-routed --algorithm mld /data/india-latest.osrm
   ```
4. Set `OSRM_BASE_URL=http://127.0.0.1:5000` in `.env` and restart VahanLedger ERP.

---

## 7. Daily Operating Procedures & Automated Backups

### A. Full PostgreSQL Backup (`pg_dump`)
Create `C:\VahanLedger\backup-db.ps1`:

```powershell
$Date = Get-Date -Format "yyyy-MM-dd_HHmm"
$BackupDir = "C:\VahanLedger\Backups"
New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
$env:PGPASSWORD = "REPLACE_WITH_STRONG_APP_PASSWORD"
pg_dump -h 127.0.0.1 -p 5432 -U vahanledger_app -F c -b -v -f "$BackupDir\vahanledger_$Date.dump" vahanledger_erp
```

Schedule this script daily via **Windows Task Scheduler** (e.g., 11:30 PM IST) and sync `C:\VahanLedger\Backups` to an external drive or cloud storage.

### B. Restoring a PostgreSQL Backup
```powershell
$env:PGPASSWORD = "REPLACE_WITH_POSTGRES_ADMIN_PASSWORD"
pg_restore -h 127.0.0.1 -p 5432 -U postgres -d vahanledger_erp --clean --if-exists "C:\VahanLedger\Backups\vahanledger_YYYY-MM-DD_HHmm.dump"
```

### C. In-App Company JSON Backup & TallyPrime XML Export
- **Company JSON Backup:** Navigate to **Company Profile & Settings → Backup & Restore** to download a complete tenant JSON backup (including masters, LRs, vouchers, freight bills, settlements, integration configs without secrets, GPS rollups, FASTag/BPCL imports, and anomaly flags).
- **TallyPrime XML Export:** Navigate to **Accounting, Purchases & GST → Export TallyPrime XML** — exports 100% of posted vouchers from PostgreSQL with no 200-voucher cap.

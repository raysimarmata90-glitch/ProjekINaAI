# Panduan Setup Lengkap Inaai - Mode Penuh (DB + Web UI)

## Status Saat Ini
- ✓ Docker Desktop: Terinstall (v29.10.1)
- ✗ PostgreSQL + pgvector: Belum running
- ✗ Node.js: Versi ia32 (32-bit) → Perlu diganti ke x64 (64-bit)

---

## Langkah 1: Setup PostgreSQL + pgvector

### A. Pastikan Docker Desktop Running
1. Buka **Docker Desktop** dari Start Menu
2. Tunggu hingga status di sudut kiri bawah menunjukkan "**Docker Desktop is running**" (ikon hijau)
3. Ini biasanya membutuhkan waktu 30-60 detik setelah aplikasi dibuka

### B. Jalankan Script Setup
Setelah Docker Desktop running:

```powershell
# Di terminal PowerShell, jalankan:
cd "c:\Semester 7\Inaai"
.\setup-pgvector.ps1
```

Script ini akan:
- ✓ Memeriksa status Docker
- ✓ Menghapus container lama (jika ada)
- ✓ Membuat container baru dengan pgvector
- ✓ Verifikasi container berjalan dengan baik

**Credential Database:**
- Host: `localhost:5432`
- Database: `Inaai`
- User: `postgres`
- Password: `anugerah16`

---

## Langkah 2: Upgrade Node.js ke 64-bit

### A. Download Node.js 64-bit
1. Buka: https://nodejs.org/
2. Download installer **LTS (Recommended)** - pastikan pilih **Windows Installer (.msi) 64-bit**
3. Versi yang direkomendasikan: **v20 LTS** atau **v22 LTS**

### B. Install Node.js
1. Jalankan installer `.msi` yang sudah didownload
2. Ikuti wizard instalasi (pilih opsi default)
3. **Penting:** Centang opsi "**Automatically install the necessary tools**" jika ditanya
4. Klik **Install** dan tunggu hingga selesai

### C. Verifikasi Instalasi
Tutup dan buka ulang terminal PowerShell, lalu jalankan:

```powershell
node --version          # Harus menunjukkan v20.x.x atau v22.x.x
node -p "process.arch"  # Harus menunjukkan: x64
```

**Jika masih menunjukkan `ia32`:**
```powershell
# Cari lokasi Node.js 64-bit
where.exe node

# Jika ada 2 lokasi, pastikan yang 64-bit ada di System PATH teratas
# Lokasi 32-bit: C:\Program Files (x86)\nodejs\
# Lokasi 64-bit: C:\Program Files\nodejs\

# Restart terminal atau PC jika perlu
```

---

## Langkah 3: Install Dependencies

Setelah Node.js 64-bit terinstall:

```powershell
cd "c:\Semester 7\Inaai"
npm install
```

**Catatan:** Jika sebelumnya sudah pernah `npm install` dengan Node 32-bit, sebaiknya hapus dulu:
```powershell
Remove-Item -Recurse -Force node_modules
Remove-Item package-lock.json
npm install
```

---

## Langkah 4: Setup Database & Index Data

```powershell
# 1. Setup schema database
npm run db:setup

# 2. Index dokumen ke vector database
npm run data:index
```

**Output yang diharapkan:**
- `db:setup`: Membuat tabel dan ekstensi pgvector
- `data:index`: Memproses ~X chunks dari data/processed/

---

## Langkah 5: Jalankan Aplikasi

```powershell
npm run dev
```

Aplikasi akan berjalan di:
- **Frontend:** http://localhost:5173
- **Backend API:** http://localhost:3000

---

## Troubleshooting

### Docker Desktop Tidak Bisa Start
```powershell
# Cek service Docker
Get-Service -Name "com.docker.*"

# Restart Docker Desktop
Restart-Service -Name "com.docker.service" -Force
```

### Port 5432 Sudah Digunakan
```powershell
# Cek proses yang menggunakan port 5432
Get-NetTCPConnection -LocalPort 5432 -ErrorAction SilentlyContinue

# Stop PostgreSQL Windows service
Stop-Service postgresql-x64-18 -Force
```

### Node.js Masih 32-bit Setelah Install
1. Uninstall Node.js 32-bit dari Control Panel
2. Install ulang Node.js 64-bit
3. Restart komputer
4. Verifikasi ulang dengan `node -p "process.arch"`

### ONNX Runtime Error
Jika muncul error terkait `onnxruntime-node`:
```powershell
# Pastikan Node.js 64-bit sudah terinstall
node -p "process.arch"  # Harus: x64

# Install ulang dependencies
Remove-Item -Recurse -Force node_modules
npm install
```

---

## Verifikasi Akhir

Setelah semua langkah selesai, verifikasi:

```powershell
# 1. Docker container running
docker ps | Select-String "inaai-pgvector"

# 2. Node.js 64-bit
node -p "process.arch"

# 3. Database connection
npm run db:setup

# 4. Data indexed
npm run data:index

# 5. Application running
npm run dev
```

---

## Kontak & Support

Jika masih ada masalah, periksa:
- `docs/iteration-log.md` - Log pengembangan
- `docs/ai-usage-log.md` - Log debugging AI

Atau hubungi maintainer project.

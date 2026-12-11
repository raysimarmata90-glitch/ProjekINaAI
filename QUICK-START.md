# Quick Start - Inaai Setup

## Ringkasan Cepat

Anda perlu melakukan 2 hal sebelum menjalankan aplikasi:

1. ✗ **PostgreSQL + pgvector** (via Docker)
2. ✗ **Node.js 64-bit** (upgrade dari 32-bit ke 64-bit)

---

## Cara Tercepat

### Step 1: Cek Status Saat Ini
```powershell
.\check-requirements.ps1
```

Script ini akan memberitahu apa yang perlu diperbaiki.

---

## Perbaikan Prasyarat

### A. Setup PostgreSQL + pgvector

**Langkah-langkah:**

1. **Buka Docker Desktop** (dari Start Menu)
   - Tunggu hingga ikon di system tray berubah hijau (~ 30-60 detik)

2. **Jalankan script setup:**
   ```powershell
   .\setup-pgvector.ps1
   ```

**Apa yang dilakukan script:**
- Hentikan container lama (jika ada)
- Download image `pgvector/pgvector:pg17` (hanya sekali, ~200MB)
- Buat container baru dengan nama `inaai-pgvector`
- Jalankan PostgreSQL di port 5432

---

### B. Upgrade Node.js ke 64-bit

**Node.js Anda saat ini:** v20.9.0 (32-bit/ia32)  
**Yang dibutuhkan:** v20+ (64-bit/x64)

**Langkah-langkah:**

1. **Download Node.js 64-bit:**
   - Buka: https://nodejs.org/
   - Klik tombol hijau **"Download Node.js (LTS)"**
   - **PENTING:** Pastikan pilih installer **64-bit** (bukan 32-bit)
   - File yang didownload: `node-v20.x.x-x64.msi` atau `node-v22.x.x-x64.msi`

2. **Install:**
   - Double-click file `.msi`
   - Ikuti wizard (pilih opsi default)
   - Klik **Install**

3. **Verifikasi:**
   ```powershell
   # Tutup dan buka ulang terminal, lalu:
   node --version          # Harus: v20.x.x atau v22.x.x
   node -p "process.arch"  # Harus: x64 (BUKAN ia32)
   ```

4. **Reinstall dependencies:**
   ```powershell
   # Hapus node_modules lama (dibuat dengan Node 32-bit)
   Remove-Item -Recurse -Force node_modules
   Remove-Item package-lock.json
   
   # Install ulang dengan Node 64-bit
   npm install
   ```

---

## Jalankan Aplikasi

Setelah kedua prasyarat terpenuhi:

```powershell
# 1. Verifikasi prasyarat
.\check-requirements.ps1

# 2. Setup database schema
npm run db:setup

# 3. Index dokumen
npm run data:index

# 4. Jalankan aplikasi
npm run dev
```

Aplikasi akan berjalan di:
- Frontend: http://localhost:5173
- Backend: http://localhost:3000

---

## Troubleshooting Cepat

### Docker: "Cannot connect to Docker daemon"
```powershell
# Buka Docker Desktop dari Start Menu
# Tunggu hingga status "Docker Desktop is running"
```

### Node.js: Masih menunjukkan ia32 setelah install
```powershell
# 1. Uninstall Node.js 32-bit dari Control Panel
# 2. Install ulang Node.js 64-bit
# 3. Restart komputer
# 4. Cek ulang: node -p "process.arch"
```

### Port 5432: "Port already in use"
```powershell
# Stop PostgreSQL Windows service
Stop-Service postgresql-x64-18 -Force

# Atau restart komputer
```

### npm install: Error dengan onnxruntime-node
```powershell
# Pastikan Node.js sudah 64-bit
node -p "process.arch"  # HARUS: x64

# Hapus dan install ulang
Remove-Item -Recurse -Force node_modules
npm install
```

---

## Panduan Lengkap

Untuk penjelasan detail, lihat: **SETUP-GUIDE.md**

---

## Kontak

Jika masih ada masalah, dokumentasikan di:
- `docs/iteration-log.md`

# Quickstart: BTC Bandarmology Intelligence — Core Signal Engine (Supabase-Free)

**Feature**: [spec.md](spec.md) | **Plan**: [plan.md](plan.md) | **Contracts**: [contracts/](contracts/)

Panduan validasi end-to-end manual (tidak ada test runner otomatis di basis kode referensi — lih. Technical Context di plan.md).

## Prasyarat

- Node.js tidak diperlukan untuk menjalankan (tidak ada build step) — cukup browser modern + akun Vercel (atau `vercel dev` lokal) untuk menjalankan Edge Function.
- API key Google Gemini (gratis, dari Google AI Studio) — untuk BYOK di Settings dashboard.
- (Opsional) API key gratis untuk sumber data BYOK: Coinalyze, FRED, CryptoPanic, SoSoValue, bitcoin-data.com — tanpa ini, sumber terkait akan berstatus `failed`/tidak tersedia di panel rincian (fitur tetap jalan, sesuai SC-006).
- Variabel lingkungan: **tidak ada** `SUPABASE_*` (dihapus, FR-008/FR-019). `.env.local` cukup kosong atau tidak perlu sama sekali untuk MVP.

## Setup

```bash
# clone/porting sudah dilakukan sesuai plan.md Project Structure
vercel dev   # menjalankan Edge Function api/snapshot.js + serve index.html secara lokal
```

Buka `http://localhost:3000` (atau port yang ditunjukkan `vercel dev`).

## Skenario Validasi 1 — Quick Analysis (User Story 1, P1)

1. Di dashboard, pilih simbol BTC.
2. Klik "Quick Analysis".
3. **Expected**: dalam < 20 detik (SC-001), muncul satu sinyal (LONG/SHORT/WAIT) dengan confidence, alasan ringkas, dan trade plan (entry/SL/TP).
4. Buka panel rincian sumber data (User Story 3) — verifikasi setiap kategori (derivatives, on-chain, macro, sentiment, whale/institutional) menampilkan status `ok`/`stale`/`failed`, bukan silent null (FR-013, SC-004).
5. **Verifikasi FR-013 spesifik**: cek entri "ETF Flow" — pastikan TIDAK selalu `failed` (dead endpoint lama sudah diganti SoSoValue, lih. research.md #1). Jika key SoSoValue tidak diisi di Settings, status harus `failed` dengan indikasi jelas "API key diperlukan", bukan tampil seolah aktif dengan nilai null.
6. Ulangi dengan simbol ETH, SOL, XRP — verifikasi keempatnya berfungsi (FR-001).

**Simulasi kegagalan sumber data** (Acceptance Scenario US1-2): matikan/invalidkan salah satu API key BYOK (mis. isi Coinalyze key dengan nilai salah), jalankan Quick Analysis lagi — verifikasi sistem tetap menghasilkan sinyal dari sumber yang berhasil, dan panel rincian menandai sumber yang gagal secara eksplisit.

## Skenario Validasi 2 — Agent Council (User Story 2, P2)

1. Pilih mode "Agent Council" di dashboard, jalankan pada simbol BTC.
2. **Expected**: dalam < 3 menit (SC-002), muncul transkrip debat lengkap dari 4 peran (Bull, Bear, Judge, Portfolio Manager) dan satu keputusan akhir yang konsisten dengan argumen di transkrip (Acceptance Scenario US2-1).
3. Verifikasi Bull dan Bear tereksekusi paralel (bisa dicek dari network tab browser — kedua request Gemini untuk Bull/Bear harus overlap waktunya, bukan sekuensial, sesuai research.md #5).
4. **Verifikasi FR-007 / confluence scoring**: pilih kondisi pasar di mana horizon M30/H1/H4/D1 kemungkinan bertentangan (mis. saat market choppy/sideways) — verifikasi confidence level turun ke WEAK/NEUTRAL, bukan dipaksakan LONG/SHORT.
5. **Verifikasi timeout alignment (FR-012)**: biarkan salah satu tahap lambat secara artifisial (jika memungkinkan simulasi network throttling) — pastikan tidak ada "timeout" palsu dari browser sebelum proses server benar-benar selesai/gagal.

## Skenario Validasi 3 — Grounding Two-Pass (research.md #3)

1. Di Settings, aktifkan opsi "grounding" / "web search" (opt-in, default off).
2. Jalankan Quick Analysis.
3. **Expected**: hasil tetap berupa JSON terstruktur valid (bukan gagal parse) — verifikasi tingkat kegagalan parsing < 5% dari beberapa kali percobaan (SC-003), turun signifikan dari ~70% sebelumnya.
4. Cek bahwa ringkasan berita/event terbaru (dari grounding pass) tercermin di `reasoning` sinyal akhir.

## Skenario Validasi 4 — Verifikasi Penghapusan Supabase (FR-008, FR-009, FR-019, SC-005)

```bash
# Dari root proyek setelah porting selesai:
grep -ri "supabase" --include="*.js" --include="*.json" --include="*.md" -l .
```

**Expected**: tidak ada hasil (kecuali dokumentasi historis/referensi seperti spec.md/research.md ini sendiri yang secara sengaja menyebut Supabase sebagai konteks penghapusan). Verifikasi tambahan:

- File `api/log-prediction.js`, `api/fill-outcomes.js`, `api/artifacts.js`, `api/analogs.js`, `api/performance.js` TIDAK ada.
- Direktori `supabase/` (migrations) TIDAK ada.
- `learn/learn.py` dan `.github/workflows/learn.yml` TIDAK ada.
- Di `app.js`: fungsi `v10FetchArtifacts`, `v10FetchAnalogs`, `v10PrepareContext`, `v10LogPrediction`, `v10FillOutcomes`, `viewV10SizingPanel`, `viewV10AnalogCard`, `viewV10StatusBadge`, `SUPABASE_CONFIGURED`, `loadPerformance`, `viewV11PerformancePanel` TIDAK ada (FR-019).
- `.env.example` TIDAK berisi `SUPABASE_URL`/`SUPABASE_ANON_KEY`/`SUPABASE_SERVICE_ROLE_KEY`.
- Dashboard TIDAK menampilkan tombol/panel "Akurasi" atau win-rate historis (FR-011).

## Skenario Validasi 5 — Liquidation Magnet & CVD (research.md #2, #4)

1. Buka panel derivatives di dashboard untuk BTC.
2. Verifikasi CVD berlabel/bersumber dari futures (`source: "futures"`), bukan spot.
3. Verifikasi liquidation magnet menampilkan estimasi berbeda untuk notional band retail vs whale (bukan satu angka flat 0.4% untuk semua ukuran posisi), dan diberi label "ESTIMASI" jika masih memakai kalkulasi sintetis (belum data heatmap real dari Coinalyze).

## Kriteria Selesai (Definition of Done untuk Quickstart)

Semua 5 skenario di atas PASS dianggap cukup untuk memverifikasi feature ini siap sebelum lanjut ke `/speckit-tasks` → implementasi penuh.

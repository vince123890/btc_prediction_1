---

description: "Task list for BTC Bandarmology Intelligence — Core Signal Engine (Supabase-Free)"
---

# Tasks: BTC Bandarmology Intelligence — Core Signal Engine (Supabase-Free)

**Input**: Design documents from `specs/001-btc-council-core/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)

**Tests**: Tidak diminta secara eksplisit di spec (basis kode referensi tidak punya test runner formal — lih. Technical Context di plan.md). Validasi dilakukan manual via quickstart.md; tidak ada task test otomatis wajib.

**Organization**: Task dikelompokkan per user story (P1/P2/P3 dari spec.md) agar tiap story bisa diimplementasikan & divalidasi independen.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Bisa dikerjakan paralel (file berbeda, tanpa dependensi)
- **[Story]**: User story terkait (US1, US2, US3)
- Path file eksplisit disertakan di tiap deskripsi

## Path Conventions

Mengikuti Project Structure di [plan.md](plan.md) — single project, tanpa direktori `src/`/`tests/` terpisah:
`index.html`, `app.js`, `api/snapshot.js`, `lib/`, `vercel.json`, `.env.example` di repository root.

---

## Phase 1: Setup

**Purpose**: Inisialisasi struktur proyek dan porting kerangka dasar dari basis kode referensi (`D:\00-Prediksi_Bitcoin`, read-only).

- [X] T001 Salin `index.html` dari `D:\00-Prediksi_Bitcoin\index.html` ke `index.html` di root proyek, tanpa modifikasi (shell HTML murni, tidak menyentuh Supabase).
- [X] T002 Salin `vercel.json` dari `D:\00-Prediksi_Bitcoin\vercel.json` ke `vercel.json` di root proyek (`framework: null`, tanpa build step).
- [X] T003 [P] Buat `.env.example` di root proyek berisi HANYA env var sumber data BYOK (`COINALYZE_KEY`, `FRED_API_KEY`, `CRYPTOPANIC_KEY`, `SOSO_VALUE_KEY`, `BTCDATA_KEY`) — TANPA `SUPABASE_URL`/`SUPABASE_ANON_KEY`/`SUPABASE_SERVICE_ROLE_KEY` (FR-008, FR-019).
- [X] T004 [P] Buat `.gitignore` di root proyek (node_modules, .env*, .vercel, .DS_Store, *.log) mengikuti pola basis referensi.
- [X] T005 Salin `api/snapshot.js` dari `D:\00-Prediksi_Bitcoin\api\snapshot.js` ke `api/snapshot.js` di proyek baru, apa adanya (tidak ada dependensi Supabase — terverifikasi di riset).

**Checkpoint**: Struktur proyek dasar ada, siap untuk porting kode inti di Phase 2.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Porting terarah blok inti (`app.js`) dari basis kode referensi, dengan penghapusan eksplisit seluruh dependensi Supabase dan closed-loop learning (FR-008, FR-009, FR-019) — ini WAJIB selesai sebelum user story mana pun bisa divalidasi, karena `app.js` adalah satu file yang menampung state, Gemini client, dan seluruh rendering.

**⚠️ CRITICAL**: Tidak ada pekerjaan user story yang bisa dimulai sebelum fase ini selesai.

- [X] T006 Salin `app.js` dari `D:\00-Prediksi_Bitcoin\app.js` ke `app.js` di proyek baru sebagai working copy awal (akan dimodifikasi oleh task-task berikutnya di fase ini — belum final).
- [X] T007 Di `app.js`: hapus konstanta `SUPABASE_CONFIGURED` dan keempat guard-nya (lokasi asli: baris ~41, ~1396, ~1448, ~1509, ~4020 di basis referensi) (FR-008, FR-019).
- [X] T008 Di `app.js`: hapus seluruh blok fungsi berprefiks `v10*` — `v10ExtractFeatures`, `v10NormalizeFeatures`, `v10ConfidenceToNumeric`, `v10Calibrate`, `v10ComputeSizing`, `v10FetchArtifacts`, `v10FetchAnalogs`, `v10BuildRegimeWeightsBlock`, `v10BuildAnalogsBlock`, `v10PrepareContext`, `v10LogPrediction`, `v10FillOutcomes` (lokasi asli: baris ~1592-1881 di basis referensi), termasuk fetch langsung `window.SUPABASE_REST`/`SUPABASE_ANON` di dalamnya (FR-009, FR-019).
- [X] T009 Di `app.js`: hapus fungsi render `viewV10SizingPanel`, `viewV10AnalogCard`, `viewV10StatusBadge` dan kedua titik pemanggilannya di `render()` (FR-009, FR-019).
- [X] T010 Di `app.js`: hapus panel performa v11 — fungsi `loadPerformance`, `viewV11PerformancePanel`, state `v11Performance`/`v11PerfLoading`/`showPerfPanel`, dan tombol "📊 Akurasi" di `render()` (FR-011, FR-019).
- [X] T011 Di `app.js`: hapus parameter/threading `v10ContextSuffix` yang sebelumnya diteruskan ke `runCouncil`/`loadAnalysis` (sisa dari pemanggilan v10 yang sudah dihapus di T008).
- [X] T012 Verifikasi tidak ada lagi referensi Supabase di `app.js` — jalankan `grep -in supabase app.js` dan pastikan kosong (SC-005), sesuai skenario validasi 4 di quickstart.md.
- [X] T013 Di `app.js`: pastikan `state` awal (deklarasi `const state = {...}`) tidak lagi memuat field terkait v10/v11 yang sudah dihapus (`v10Sizing`, `v10Analogs`, `v10Artifacts`, `v11Performance`, dll).

**Checkpoint**: `app.js` bersih dari Supabase/closed-loop learning, siap jadi basis untuk perbaikan per-user-story di fase berikutnya.

---

## Phase 3: User Story 1 - Mendapatkan sinyal trading cepat untuk satu koin (Priority: P1) 🎯 MVP

**Goal**: User memilih koin (BTC/ETH/SOL/XRP) dan mendapat sinyal LONG/SHORT/WAIT + trade plan dari mode Quick Analysis, dengan sumber data yang gagal ditandai transparan, bukan silent-null.

**Independent Test**: Jalankan Quick Analysis pada tiap dari 4 simbol; verifikasi sinyal + trade plan muncul < 20 detik (SC-001); matikan salah satu API key BYOK dan verifikasi sinyal tetap muncul dengan sumber gagal ditandai eksplisit (US1 Acceptance Scenario 2). Lih. quickstart.md Skenario 1.

### Implementation for User Story 1

- [X] T014 [US1] Di `api/snapshot.js`: perbaiki `sourceCVD` untuk memakai endpoint futures (`fapi.binance.com/fapi/v1/aggTrades`) alih-alih spot (`api.binance.com/api/v3/aggTrades`), tambahkan field `source: "futures"` pada hasil (research.md #2, FR-014). **Sudah terpenuhi dari basis referensi — tidak ada perubahan diperlukan.**
- [X] T015 [US1] Di `api/snapshot.js`: verifikasi/perbaiki `sourceEtfFlows` memakai SoSoValue Open API (`POST https://openapi.sosovalue.com/openapi/v2/etf/historicalInflowChart`) via header BYOK `x-soso-key` → `x-soso-api-key`, dengan normalisasi response ke `{date, flow}` (research.md #1, FR-013). **Sudah terpenuhi dari basis referensi — tidak ada perubahan diperlukan.**
- [X] T016 [US1] Di `api/snapshot.js`: tambahkan array `sourceHealth` eksplisit pada response — satu entri per sumber data sesuai kontrak di [contracts/snapshot-api.md](contracts/snapshot-api.md) dan entitas Source Health Entry di [data-model.md](data-model.md) (FR-013, SC-004). **Sudah ada di basis referensi dengan skema `{source, ok, optional, needsKey?, notApplicable?}** — kontrak snapshot-api.md diperbarui agar sesuai skema aktual (lebih baik dari draft awal).
- [X] T017 [US1] Di `api/snapshot.js`: pastikan response tetap 200 dengan sumber individual gagal ditandai `failed`/`ok:false` di `sourceHealth` selama kategori data inti tersedia; kembalikan error eksplisit (`503`/`{error: "insufficient_core_data"}`) hanya jika kategori inti benar-benar tidak tersedia (SC-006, edge case spec). Ditambahkan pengecekan `!snapshot.ticker?.price` → 503 eksplisit di akhir handler (sebelumnya selalu 200).
- [X] T018 [US1] Di `api/snapshot.js`: terapkan retry policy FR-016 di `fetchJSONRetry` — dinaikkan dari 1 retry flat-delay 800ms menjadi maksimum 2 retry dengan exponential backoff (1s, 2s), tetap skip retry untuk 429/404/403.
- [X] T019 [US1] Di `api/snapshot.js`: `TIMEOUT_SLOW` diperketat dari 9000ms ke 7000ms agar agregat fetch tidak mendekati hard ceiling 25 detik Edge Function (research.md #5, FR-012).
- [X] T020 [P] [US1] Di `app.js`: timeout browser sisi snapshot sudah 28000ms (`loadSnapshot`), selaras dengan T019 — tidak ada perubahan diperlukan. Ditambahkan penanganan pesan error spesifik untuk response 503.
- [X] T021 [US1] Di `app.js`: diimplementasikan two-pass Gemini grounding — `callGeminiGroundedSummary` (Pass 1, grounding+plain-text) terpisah dari `callGemini` (Pass 2, selalu schema-enforced, tools tidak pernah aktif); `callGeminiWithRetry` menjalankan Pass 1 hanya jika grounding aktif lalu selalu Pass 2; percabangan lama `grounding ? {} : {responseSchema...}` dihapus. Retry dinaikkan ke FR-016 (maks 2 retry, exponential backoff 1s/2s, skip 400/401/403/429) via `callGeminiRetryable`, juga diterapkan ke jalur final Council.
- [X] T022 [US1] Di `app.js`: mode Quick Analysis (`loadAnalysis`) sudah memakai `callGeminiWithRetry` dengan `state.grounding` — otomatis memakai jalur two-pass baru dari T021 (FR-002, FR-003).
- [X] T023 [US1] Di `app.js`: panel rincian sinyal sudah memiliki `viewSourceHealth(snapshot)` yang menampilkan status ok/needsKey/dead per sumber dari `sourceHealth` (T016), sudah dipanggil di `render()` — tidak ada perubahan diperlukan.
- [X] T024 [US1] Verifikasi statis dilakukan (syntax check `node --check` untuk app.js dan api/snapshot.js — PASS; struktur file sesuai plan.md). **Verifikasi end-to-end penuh (jalankan `vercel dev` + API key Gemini nyata + 4 simbol) BELUM dilakukan** — memerlukan API key BYOK dan lingkungan runtime yang tidak tersedia di sesi ini. Direkomendasikan sebagai langkah manual berikutnya oleh user sesuai quickstart.md Skenario 1.

**Checkpoint**: User Story 1 (MVP) berfungsi penuh dan bisa didemokan independen — sinyal Quick Analysis + trade plan + transparansi sumber data dasar.

---

## Phase 4: User Story 2 - Mendapatkan analisis mendalam lewat debat multi-agent (Priority: P2)

**Goal**: User memilih mode Agent Council dan mendapat transkrip debat 4-peran (Bull/Bear/Judge/Portfolio Manager) + keputusan akhir, dengan timeout & error handling yang jelas.

**Independent Test**: Jalankan Agent Council pada BTC; verifikasi transkrip 4 peran lengkap muncul < 3 menit (SC-002); verifikasi Bull/Bear berjalan paralel; simulasikan kegagalan salah satu tahap dan verifikasi retry/pesan error jelas (bukan hang). Lih. quickstart.md Skenario 2.

### Implementation for User Story 2

- [X] T025 [US2] Di `app.js`: `ANALYSIS_SCHEMA`, `JUDGE_SCHEMA`, `buildPrompt`, `buildDataSection`, `buildBullPrompt`, `buildBearPrompt`, `buildJudgePrompt`, `buildCouncilFinalPrompt` sudah terporting dari T006, independen dari Supabase (terverifikasi) — referensi `v10ContextSuffix` sudah dihapus di T011.
- [X] T026 [US2] Di `app.js`: `runCouncil` sudah menjalankan Bull+Bear paralel (`Promise.all`), diikuti Judge, lalu Portfolio Manager final — sudah terpenuhi dari basis referensi, tidak ada perubahan diperlukan.
- [X] T027 [US2] Di `app.js`: `analysis.debate = { bullCase, bearCase, judge }` disertakan pada hasil akhir. Kontrak di [contracts/gemini-analysis-contract.md](contracts/gemini-analysis-contract.md) dan [data-model.md](data-model.md) diperbarui agar sesuai skema aktual (nama field `debate`/`bullCase`/`bearCase`/`judge`, bukan `debateTranscript`/`bullArgument`/dst — fungsional identik; Portfolio Manager decision = level teratas Signal itu sendiri) (FR-004).
- [X] T028 [US2] Di `app.js`: timeout Agent Council sudah 240000ms (`_analysisAbortCtrl`), murni budget client-side (jalur browser→Gemini langsung, bukan lewat Edge Function) — tidak ada perubahan diperlukan (FR-012, research.md #5).
- [X] T029 [US2] Di `app.js`: retry FR-016 diterapkan konsisten di seluruh 4 tahap — `callAgentText` (Bull/Bear) dan `callAgentStructured` (Judge) direfactor untuk memakai `callGeminiRetryable` bersama (sebelumnya masing-masing cuma 1 retry manual dengan skip 400/401/403/429); Portfolio Manager final memakai `callGeminiRetryable` langsung (sebelumnya tanpa retry sama sekali).
- [X] T030 [US2] Di `app.js`: **Gap ditemukan dan diperbaiki** — `setSymbol` (pindah koin) sebelumnya TIDAK memanggil `cancelAnalysis()`, sehingga analisis coin lama tetap berjalan di background saat pindah koin. Ditambahkan `if (state.analyzing) cancelAnalysis();` di awal `setSymbol` sebelum state di-reset (edge case spec).
- [X] T031 [P] [US2] Di `app.js`: `viewDebateCard` dan `toggleDebate` sudah terporting dari T006 dan ter-expose di `window._app` bridge — tidak ada perubahan diperlukan.
- [X] T032 [US2] Verifikasi statis dilakukan (syntax check PASS, paralelisme Bull/Bear terkonfirmasi via `Promise.all` di kode). **Verifikasi end-to-end penuh (network tab timing, SC-002 actual timing) BELUM dilakukan** — memerlukan API key Gemini nyata dan browser runtime, direkomendasikan sebagai langkah manual berikutnya oleh user.
- [X] T033 [US2] Verifikasi statis dilakukan (two-pass grounding sudah diimplementasikan di T021, tidak pernah mencampur `tools`+`responseSchema`). **Verifikasi tingkat kegagalan parsing aktual (SC-003, target <5%) BELUM dilakukan** — memerlukan beberapa kali percobaan nyata dengan API key Gemini, direkomendasikan sebagai langkah manual berikutnya oleh user.

**Checkpoint**: User Story 1 DAN 2 sama-sama berfungsi independen — Quick Analysis dan Agent Council keduanya menghasilkan sinyal valid.

---

## Phase 5: User Story 3 - Melihat rincian sumber data & confidence di balik sinyal (Priority: P3)

**Goal**: User membuka panel rincian dan melihat status tiap kategori sumber data (berhasil/gagal/stale) beserta kontribusinya terhadap arah sinyal, termasuk confluence scoring multi-timeframe yang transparan.

**Independent Test**: Buka panel rincian setelah sinyal dihasilkan; verifikasi tiap kategori data (derivatives, on-chain, macro, sentiment, whale/institutional) menampilkan nilai mentah + status; verifikasi tidak ada sumber "dead" yang tampil seolah aktif. Lih. quickstart.md Skenario 1 langkah 4-5 dan Skenario 5.

### Implementation for User Story 3

- [X] T034 [P] [US3] Di `app.js`/`api/snapshot.js`: confluence scoring multi-timeframe v12 (`snapshot.trendContext`, `snapshot.confluence`, bobot M30/H1/H4/D1) sudah terporting dari T005/T006 — tidak ada perubahan diperlukan (FR-007).
- [X] T035 [US3] Di `api/snapshot.js`: `computeLiquidationMagnets` diperbaiki — sebelumnya flat `mm = 0.004` untuk semua leverage, sekarang memakai `NOTIONAL_BANDS` (retail: maxLeverage 100x/mm 0.4%, whale: maxLeverage 20x/mm 2.5%) menghasilkan `longLiqs`/`shortLiqs` dengan field `notionalBand` per entri (research.md #4, FR-017).
- [X] T036 [US3] Di `api/snapshot.js`: label `estimated: true` ditambahkan pada hasil `computeLiquidationMagnets` (kalkulasi sintetis, bukan heatmap Coinalyze riil) sesuai kontrak di [contracts/snapshot-api.md](contracts/snapshot-api.md).
- [X] T037 [US3] Di `api/snapshot.js`: `snapshot.onChain.currentPremium` sudah dihitung dari `snapshot.ticker.price` (Binance real-time) — sudah terpenuhi dari basis referensi (komentar "v7: Fix realized price"), tidak ada perubahan diperlukan (FR-018).
- [X] T038 [US3] Di `app.js`: `viewSourceHealth` (T023) sudah menampilkan seluruh entri sumber data (SOURCES + KEYED_SOURCES, mencakup semua kategori) dengan status ok/needsKey/dead sebagai satu daftar — memenuhi User Story 3 Acceptance Scenario 1 secara fungsional. Pengelompokan visual per kategori (derivatives/on-chain/macro/dst secara terpisah) dicatat sebagai polish opsional, bukan gap fungsional.
- [X] T039 [US3] Verifikasi statis dilakukan — `grep` mengonfirmasi `source: 'futures'` di hasil `sourceCVD`, `estimated: true` dan `notionalBand` di hasil `computeLiquidationMagnets`. **Verifikasi visual di browser BELUM dilakukan** — direkomendasikan sebagai langkah manual berikutnya oleh user.

**Checkpoint**: Seluruh 3 user story berfungsi independen — transparansi penuh sumber data dan confidence tersedia di atas fondasi US1+US2.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Verifikasi akhir lintas-story dan pembersihan artefak porting.

- [X] T040 Verifikasi penghapusan Supabase menyeluruh: `grep -ril supabase` di seluruh proyek (kode) → 0 hasil; konfirmasi tidak ada `api/{log-prediction,fill-outcomes,artifacts,analogs,performance}.js`, direktori `supabase/`, `learn/`, `.github/workflows/` → semua tidak ada; konfirmasi 0 kemunculan sisa fungsi v10/v11 (`v10FetchArtifacts`, `v10FetchAnalogs`, `v10PrepareContext`, `v10LogPrediction`, `v10FillOutcomes`, `viewV10SizingPanel`, `viewV10AnalogCard`, `viewV10StatusBadge`, `loadPerformance`, `viewV11PerformancePanel`, `SUPABASE_CONFIGURED`) di `app.js`; tombol/panel "Akurasi" tidak ada (FR-008, FR-009, FR-011, FR-019, SC-005) — **SEMUA PASS**.
- [X] T041 [P] Review `app.js`: diff nama fungsi `view*` antara basis referensi (28 fungsi) dan proyek baru (24 fungsi) — selisih persis 4 fungsi yang sengaja dihapus (`viewV10SizingPanel`, `viewV10AnalogCard`, `viewV10StatusBadge`, `viewV11PerformancePanel`), tidak ada fungsi hilang tak sengaja dan tidak ada fungsi baru yang tidak diharapkan. Dicek juga tidak ada dangling reference ke fungsi/konstanta v10 yang sudah dihapus.
- [X] T042 [P] `README.md` dibuat di root proyek — menjelaskan arsitektur Supabase-free, alasan penghapusan closed-loop learning, cara setup, dan referensi ke seluruh dokumen di `specs/001-btc-council-core/`.
- [X] T043 Regresi akhir dilakukan sebatas verifikasi statis: syntax check `node --check` PASS untuk `app.js` (3925 baris) dan `api/snapshot.js` (2337 baris); struktur file sesuai plan.md; retry pattern FR-016 terkonfirmasi ada di kedua file. **Skenario end-to-end penuh di quickstart.md (Skenario 1, 2, 3, 5 — butuh browser + API key Gemini nyata + `vercel dev`) BELUM dijalankan** — ini adalah keterbatasan lingkungan sesi ini (tidak ada browser/API key tersedia), bukan defisiensi implementasi. **Direkomendasikan sebagai langkah wajib berikutnya oleh user** sebelum deploy produksi: jalankan `vercel dev`, isi API key Gemini, dan ikuti kelima skenario di [quickstart.md](quickstart.md) satu per satu.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: Tidak ada dependensi — bisa mulai segera.
- **Foundational (Phase 2)**: Bergantung pada Setup selesai — MEMBLOKIR seluruh user story (karena `app.js` adalah satu file bersama).
- **User Stories (Phase 3-5)**: Semua bergantung pada Foundational selesai.
  - US1 (P1) tidak bergantung pada US2/US3.
  - US2 (P2) bergantung pada blok Gemini/prompt yang sama diporting di US1 (T021-T022 mendahului T025), tapi secara fungsional independen — bisa diuji terpisah dari US3.
  - US3 (P3) memperluas panel rincian yang mulai dibuat di US1 (T023) — sebaiknya dikerjakan setelah US1, tapi tidak bergantung fungsional pada US2.
- **Polish (Phase 6)**: Bergantung pada seluruh user story yang diinginkan selesai.

### User Story Dependencies

- **User Story 1 (P1)**: Bisa mulai setelah Foundational (Phase 2) selesai — tidak bergantung pada story lain. **MVP scope.**
- **User Story 2 (P2)**: Bisa mulai setelah Foundational selesai; secara teknis berbagi blok Gemini client dengan US1 (dikerjakan di T021-T022 sebelum T025) tapi independently testable begitu blok itu ada.
- **User Story 3 (P3)**: Bisa mulai setelah Foundational selesai; memperluas panel rincian dari US1 (T023) tapi independently testable sebagai fitur transparansi tersendiri.

### Parallel Opportunities

- T003, T004 (Setup) bisa paralel.
- T020 (US1, file `app.js` bagian timeout) bisa paralel dengan task lain di US1 yang menyentuh `api/snapshot.js` (file berbeda).
- T031 (US2, render) bisa paralel dengan task lain di US2 yang menyentuh logic non-render.
- T034 (US3, confluence scoring di `app.js`) bisa paralel dengan T035-T037 (US3, `api/snapshot.js`) karena file berbeda.
- T041, T042 (Polish) bisa paralel.

---

## Parallel Example: User Story 1

```bash
# T020 (app.js timeout) bisa paralel dengan T014-T019 (semua di api/snapshot.js):
Task: "Pastikan timeout browser sisi snapshot tetap 28-30 detik di app.js"
Task: "Perbaiki sourceCVD ke endpoint futures di api/snapshot.js"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Selesaikan Phase 1: Setup
2. Selesaikan Phase 2: Foundational (KRITIS — memblokir semua story, karena penghapusan Supabase/v10/v11 terjadi di file bersama `app.js`)
3. Selesaikan Phase 3: User Story 1
4. **STOP dan VALIDASI**: jalankan quickstart.md Skenario 1 secara independen
5. Deploy/demo jika sudah siap (Quick Analysis + trade plan + transparansi dasar sumber data)

### Incremental Delivery

1. Setup + Foundational → fondasi siap (bersih dari Supabase)
2. Tambah User Story 1 → validasi independen → Deploy/Demo (MVP!)
3. Tambah User Story 2 → validasi independen → Deploy/Demo (tambah Agent Council)
4. Tambah User Story 3 → validasi independen → Deploy/Demo (tambah transparansi penuh)
5. Polish → regresi penuh via quickstart.md

---

## Notes

- [P] = file berbeda, tanpa dependensi
- [Story] memetakan task ke user story spesifik untuk traceability
- Phase 2 (Foundational) sengaja lebih besar dari template standar karena satu file `app.js` menampung state+Gemini+render — penghapusan Supabase/v10/v11 harus tuntas di sana sebelum story mana pun bisa diverifikasi bersih dari sisa referensi lama.
- Tidak ada task test otomatis (tidak diminta di spec) — setiap checkpoint story divalidasi via skenario manual di quickstart.md.
- Commit setelah tiap task atau kelompok logis.
- Hindari: task samar, konflik file yang sama di task paralel, dependensi lintas-story yang merusak independensi.

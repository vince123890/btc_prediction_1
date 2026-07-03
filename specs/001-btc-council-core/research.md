# Research: BTC Bandarmology Intelligence — Core Signal Engine (Supabase-Free)

**Feature**: [spec.md](spec.md) | **Plan**: [plan.md](plan.md)

## Catatan Penting Sebelum Detail

Basis kode referensi di `D:\00-Prediksi_Bitcoin` ternyata **sudah lebih maju** dari kondisi yang didokumentasikan di `ANALISIS_MASALAH.md` — dokumen tersebut mencatat kondisi *sebelumnya* (v6/v7), sementara kode saat ini sudah memperbaiki sebagian besar item (#1 ETF Flow, #2 CVD, sebagian besar #5 timeout). Ini menyederhanakan porting: item yang sudah diperbaiki tinggal **diporting apa adanya** (sesuai keputusan port-terarah di Clarifications), sementara #3 (Gemini grounding+schema) dan #4 (maintenance margin) masih benar-benar terbuka dan butuh keputusan desain saat porting.

## 1. ETF Flow — Penggantian Endpoint Mati

**Decision**: Ganti `api.llama.fi/etfs/bitcoin` (DefiLlama, mati/selalu null) dengan **SoSoValue Open API** (`POST https://openapi.sosovalue.com/openapi/v2/etf/historicalInflowChart`), via BYOK header pattern yang sudah ada (`x-soso-key` dari browser → `x-soso-api-key` ke upstream di Edge function) — sudah diimplementasikan di `api/snapshot.js:877-925` (`sourceEtfFlows`) pada basis kode referensi, diporting apa adanya.

**Rationale**: SoSoValue satu-satunya API keyed gratis yang benar-benar mempublikasikan data net flow ETF BTC spot harian (agregat + per-ETF). Cocok dengan pola BYOK yang sudah terbukti (mirip Coinalyze), tidak butuh pola arsitektur baru.

**Alternatives considered**: Farside Investors (keyless, scrape HTML — fragile, jadi fallback opsional saja bukan primary); CoinGlass ETF API (berbayar, ditolak sesuai prinsip "100% gratis/BYOK").

**Verifikasi sebelum implementasi** (belum terkonfirmasi di dokumentasi repo — perlu dicek saat porting): rate limit tier gratis SoSoValue, apakah key butuh reaktivasi berkala, nilai valid untuk field `type` di request body, dan smoke-test dari runtime Vercel Edge sungguhan (bukan lokal) karena beberapa upstream API berperilaku beda di jaringan lokal vs Edge.

## 2. CVD — Pasar Salah (Spot → Futures)

**Decision**: Ganti endpoint `api.binance.com/api/v3/aggTrades` (spot) dengan `fapi.binance.com/fapi/v1/aggTrades` (futures USD-M), keyless. Logika agregasi buy/sell (`t.m` maker-flag) tidak berubah — sudah benar, hanya host/path yang perlu diganti. Sudah diimplementasikan di `api/snapshot.js:927-949` (`sourceCVD`), diporting apa adanya.

**Rationale**: Futures mendominasi ~75-85% volume trading BTC, sehingga CVD dari futures jauh lebih representatif untuk order flow agresif. Juga menghilangkan sinyal redundan/kontradiktif dengan `sourceTakerVolume` (yang sudah futures, agregat 24h) — CVD jadi sinyal microstructure jangka pendek yang komplementer, bukan duplikat yang salah pasar.

**Alternatives considered**: Hapus CVD sepenuhnya dan andalkan `sourceTakerVolume` saja (opsi lebih sederhana, valid jika ingin mengurangi jumlah sumber data & latensi) — ditolak di kode referensi demi mempertahankan sinyal microstructure jangka pendek yang berbeda skala waktu.

## 3. Gemini Grounding + responseSchema — Incompatible (Belum Diperbaiki di Referensi)

**Decision**: Terapkan pendekatan **two-pass**:
1. **Pass 1 (grounding, plain text)**: Panggil Gemini dengan `tools: [{google_search: {}}]`, TANPA `responseSchema`/`responseMimeType`, minta ringkasan teks singkat soal event/berita terbaru. Simpan `groundingMetadata` (citation) terpisah dari teks jawaban.
2. **Pass 2 (schema-enforced, no grounding)**: Suntikkan ringkasan dari Pass 1 sebagai konteks tambahan ke prompt terstruktur, panggil Gemini lagi TANPA `tools`, DENGAN `responseSchema`/`responseMimeType: 'application/json'` seperti biasa.

Perubahan konkret: pecah `callGemini` menjadi `callGeminiGroundedSummary(...)` (grounding on, no schema) terpisah dari jalur schema-enforced yang sudah ada. Hapus percabangan `grounding ? {} : {responseSchema...}` yang saat ini menyebabkan schema di-drop diam-diam saat grounding aktif.

**Rationale**: `responseSchema` (controlled generation) dan tool `google_search` (grounding) tidak bisa dipakai bersamaan dalam satu request Gemini — ini limitasi level-API yang terdokumentasi, bukan bug yang bisa ditambal dengan instruksi prompt saja ("PENTING: OUTPUT HARUS JSON..." tidak ditegakkan API). Memisahkan concern (grounding untuk kesegaran data → schema untuk bentuk output) memakai tiap fitur sesuai konfigurasi yang didukung, menghasilkan reliabilitas jauh lebih tinggi (dari ~30% sukses jadi mendekati reliabilitas jalur schema-only yang sudah >99%).

**Trade-off**: Menambah satu pemanggilan Gemini ekstra ketika grounding aktif (~40-50s tambahan untuk model Pro). Karena grounding default OFF, ini hanya berdampak ke user yang secara eksplisit mengaktifkannya.

**Alternatives considered**: Nonaktifkan grounding permanen (paling sederhana, zero risk, tapi hilangkan kemampuan "tangkap berita terbaru" yang jadi alasan fitur ini ada); perbaiki logika ekstraksi/repair JSON pada single-pass (ditolak — menambal gejala bukan akar masalah, incompatibility tetap ada di level API); function-calling/tool-use untuk paksa structured output berdampingan dengan grounding (secara teori mungkin, tapi kurang terdokumentasi dan tidak terjamin menghindari masalah yang sama — bukan pilihan pertama).

## 4. Liquidation Magnet — Maintenance Margin Flat (Belum Diperbaiki di Referensi)

**Decision**: Dua bagian:
1. **Model jadwal maintenance margin bertingkat** per simbol berdasarkan notional posisi (bukan flat 0.4% untuk semua leverage), dengan mengambil `GET https://fapi.binance.com/fapi/v1/leverageBracket?symbol={SYMBOL}` (perlu verifikasi apakah endpoint publik ini butuh signed request atau tidak saat implementasi — jika ternyata butuh auth, gunakan tabel bracket statis Binance yang di-cache dan direview ulang berkala, mis. per kuartal, karena Binance jarang merevisi ini).
2. **Prioritaskan data liquidation heatmap nyata dari Coinalyze** (sudah terintegrasi via BYOK) sebagai sumber utama untuk klaster likuidasi; `computeLiquidationMagnets` (kalkulasi sintetis) didemosikan jadi fallback saat key Coinalyze tidak dikonfigurasi.

Implementasi: parameterisasi `computeLiquidationMagnets(price, notionalUsd, symbol)` — hitung untuk multi-skenario notional band (retail ~$10K-50K di tier margin rendah, whale >$1M di tier margin lebih tinggi/leverage cap lebih rendah) alih-alih satu perhitungan flat. Tambahkan label eksplisit "ESTIMASI ±X%" pada data yang dikirim ke Gemini sebagai minimum fix jika model bracket penuh belum diimplementasikan dalam iterasi pertama.

**Rationale**: Flat 0.4% hanya akurat untuk posisi kecil/retail (tier 1). Untuk posisi besar ("whale") — justru target analisis utama fitur "bandarmologi" ini — Binance mewajibkan leverage lebih rendah dan margin lebih tinggi, sehingga harga likuidasi sesungguhnya jauh lebih dekat ke entry daripada model flat 0.4% memperkirakan. Memakai tier yang salah merusak use-case yang paling relevan justru untuk fitur ini.

**Alternatives considered**: Cukup tambah disclaimer tanpa perbaiki matematika (paling murah, valid sebagai langkah interim Phase 0 jika integrasi tiered-bracket ditunda); ganti total dengan heatmap Coinalyze (paling akurat, direkomendasikan sebagai sumber utama jangka panjang); hardcode tabel bracket statis Binance daripada fetch live (lebih sederhana, hemat satu network call, risiko out-of-date jika Binance merevisi — perlu jadwal recheck manual).

## 5. Timeout Browser vs Edge Function

**Decision**:
- Pertahankan timeout browser sisi snapshot di **28-30 detik** (sudah diimplementasikan di kode referensi, naik dari 12 detik yang dilaporkan bermasalah) — margin aman di atas hard ceiling Vercel Edge Function (**25 detik**, berlaku untuk semua tier termasuk Hobby, berbeda dari Serverless Function yang bervariasi per plan).
- **Perketat retry policy di dalam `snapshot.js`** (bukan cuma menaikkan angka timeout browser) — ini yang lebih penting: jika agregat fetch sumber data di dalam Edge function mendekati/melebihi 25 detik, platform akan mematikan function itu sendiri terlepas dari berapa pun timeout browser diset. Retry dibatasi untuk error transient saja (sesuai FR-016: maks 2 retry, skip retry pada 429/404/403), dan pertimbangkan memperketat `TIMEOUT_SLOW` per-sumber-data individual (mis. dari ~9 detik ke 6-7 detik) agar beberapa sumber lambat-tapi-opsional berurutan tidak menghabiskan budget 25 detik.
- Timeout mode Agent Council di **240 detik** sudah wajar mengingat Bull+Bear kini paralel (estimasi p95 ~110-135 detik untuk model Pro), memberi headroom ~2x. **Penting**: jalur Council memanggil Gemini API langsung dari browser (bukan lewat Edge function Vercel), sehingga TIDAK tunduk pada ceiling 25 detik Edge — timeout 240 detik murni budget UX/cost-control sisi klien, independen dari limit platform Vercel. Perbedaan ini harus dipertahankan saat porting agar tidak salah menyamakan kedua jenis timeout.

**Rationale**: Mismatch asli (12s vs 15-20s) sudah diperbaiki di kode referensi. Risiko tersisa yang lebih halus: ceiling keras 25 detik Edge Function tidak sepenuhnya diperhitungkan oleh estimasi informal "15-20s observed" di dokumen lama — di bawah kondisi buruk (beberapa sumber opsional lambat me-retry), waktu fetch agregat di dalam Edge function bisa mendekati/kena ceiling itu dan dimatikan platform, terlepas dari nilai `AbortController` di browser.

**Alternatives considered**: Migrasi `api/snapshot.js` dari Edge Runtime ke Serverless Function (memungkinkan `maxDuration` jauh lebih tinggi, sampai 900 detik di plan berbayar) — tidak direkomendasikan sebagai default karena Edge Function punya cold-start lebih rendah dan target desain (semua sumber opsional ≤7 detik per `KEBUTUHAN_SINYAL_LONG_SHORT.md`) seharusnya menjaga total waktu jauh di bawah 25 detik jika perbaikan retry policy diterapkan; pertimbangkan opsi ini hanya jika jumlah sumber data bertambah signifikan sehingga 25 detik jadi rutin tidak cukup. Timeout per-fase di dalam Council (mis. abort independen jika Judge sendiri lebih dari 60 detik) — belum diimplementasikan di kode referensi, layak dipertimbangkan saat porting untuk gagal lebih cepat/murah daripada menunggu penuh budget 240 detik.

## Ringkasan Keputusan untuk Phase 1

| # | Item | Status | Tindakan saat porting |
|---|---|---|---|
| 1 | ETF Flow (SoSoValue) | Sudah diperbaiki di referensi | Port apa adanya, verifikasi rate limit/auth SoSoValue live |
| 2 | CVD (futures) | Sudah diperbaiki di referensi | Port apa adanya |
| 3 | Gemini grounding+schema | Belum diperbaiki | Implementasikan two-pass saat porting blok Gemini client |
| 4 | Liquidation magnet margin | Belum diperbaiki | Implementasikan tiered bracket (minimal: label estimasi + multi-skenario notional) |
| 5 | Timeout browser/Edge | Sebagian besar sudah diperbaiki | Port nilai 28-30s/240s apa adanya; perketat retry per-sumber sesuai FR-016 |

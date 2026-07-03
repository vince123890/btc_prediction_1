# Feature Specification: BTC Bandarmology Intelligence — Core Signal Engine (Supabase-Free)

**Feature Branch**: `001-btc-council-core`

**Created**: 2026-07-03

**Status**: Draft

**Input**: User description: "Restrukturisasi requirements untuk aplikasi BTC Bandarmology Intelligence berdasarkan dokumen yang sudah ada (README.md, ANALISIS_MASALAH.md, KEBUTUHAN_SINYAL_LONG_SHORT.md, RENCANA_PENGEMBANGAN.md, docs/BUILD_SPEC_Closed_Loop_Learning_v10.md), menghapus total fitur closed-loop learning (v9-v11) dan seluruh dependensi Supabase, kembali fokus ke pipeline snapshot aggregation + Gemini multi-agent council + dashboard sinyal."

## Context

Sistem eksisting ("BTC Bandarmology Intelligence", v11) telah berkembang melalui banyak iterasi dan mengumpulkan sebuah lapisan "closed-loop learning" (prediction logging, kalibrasi isotonic, pembobotan sinyal per-regime, historical analog retrieval via vector search, Kelly position sizing, benchmark harness) yang seluruhnya bergantung pada Supabase (Postgres + pgvector) sebagai satu-satunya persistence layer di aplikasi.

**Keputusan produk**: lapisan closed-loop learning tersebut, beserta seluruh dependensi Supabase-nya, **dihapus total dari scope**. Aplikasi kembali fokus menjadi sistem stateless yang mengagregasi data pasar publik gratis, menjalankan reasoning lewat Google Gemini (mode Quick Analysis atau Agent Council), dan menyajikan sinyal LONG/SHORT/WAIT beserta trade plan di dashboard — tanpa database persisten, tanpa auth, tanpa job nightly.

Spesifikasi ini juga menggabungkan sejumlah known-issue yang sudah teridentifikasi di `ANALISIS_MASALAH.md` menjadi requirement perbaikan kualitas sinyal, supaya versi berikutnya bukan cuma "Supabase dicabut" tapi juga "pipeline inti jadi lebih benar".

## Clarifications

### Session 2026-07-03

- Q: Project baru dibangun dengan cara apa relatif terhadap kode eksisting di D:\00-Prediksi_Bitcoin? → A: Port terarah (bukan port-utuh-lalu-strip, bukan rewrite total). `api/snapshot.js` diporting apa adanya (tidak ada dependensi Supabase, sudah well-factored per sumber data). Blok Gemini client/prompt/schema/council orchestration di `app.js` diporting apa adanya (independen dari Supabase). Ke-35 fungsi `view*` render UI diporting apa adanya (pure function, sudah bebas Supabase). Yang secara eksplisit DIHAPUS (bukan dicari-cari lalu di-strip): seluruh blok `v10*` (prediction logging/kalibrasi/analog/sizing), 3 fungsi render terkait (`viewV10SizingPanel`, `viewV10AnalogCard`, `viewV10StatusBadge`), panel performa "Akurasi" (v11, `loadPerformance`/`viewV11PerformancePanel`), seluruh guard `SUPABASE_CONFIGURED`, fetch langsung ke `window.SUPABASE_REST`/`SUPABASE_ANON`, dan 5 file `api/{log-prediction,fill-outcomes,artifacts,analogs,performance}.js`. Alasan: kode eksisting sudah diverifikasi TIDAK spaghetti — Supabase terisolasi rapi dalam blok bernama konsisten dan guard yang sedikit — sehingga rewrite total akan membuang ~45 integrasi sumber data yang sudah teruji plus prompt engineering Gemini yang matang, tanpa manfaat sepadan.
- Q: Berapa batas percobaan ulang (retry) maksimum untuk pemanggilan sumber data eksternal & Gemini yang gagal? → A: Maksimum 2 kali retry (total 3 percobaan) dengan exponential backoff (mis. jeda 1s lalu 2s), dan tidak berlaku untuk respons yang secara eksplisit menandakan tidak perlu diulang (mis. 429 rate-limit, 404, 403 — sesuai FR-016 soal retry yang membedakan jenis kegagalan).
- Q: Kriteria apa yang dipakai untuk menandai sinyal WEAK/NEUTRAL saat horizon waktu (M30/H1/H4/D1) saling bertentangan? → A: Pertahankan logika confluence scoring multi-timeframe v12 yang sudah ada dan sudah di-tuning di basis kode lama (bobot M30/H1/H4/D1 dan aturan trend-alignment-ke-confidence) — diporting apa adanya sebagai bagian dari blok Gemini prompt/scoring, tidak didefinisikan ulang dari nol.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Mendapatkan sinyal trading cepat untuk satu koin (Priority: P1)

Seorang trader retail membuka dashboard, memilih koin (BTC/ETH/SOL/XRP), dan meminta analisis cepat untuk mendapatkan rekomendasi LONG/SHORT/WAIT beserta level entry/SL/TP dalam waktu singkat, tanpa perlu menunggu proses debat multi-agent yang lebih lama.

**Why this priority**: Ini adalah use case inti aplikasi — tanpa ini, aplikasi tidak punya nilai. Harus berfungsi sendirian sebagai MVP minimum.

**Independent Test**: Pilih koin di dashboard, klik "Quick Analysis", dan verifikasi bahwa dalam waktu wajar (lihat SC-001) muncul sinyal terstruktur dengan arah, confidence, dan trade plan (entry/SL/TP) yang konsisten dengan data pasar saat itu.

**Acceptance Scenarios**:

1. **Given** dashboard dalam keadaan idle, **When** user memilih koin dan menjalankan Quick Analysis, **Then** sistem menampilkan satu sinyal (LONG/SHORT/WAIT) dengan level confidence, alasan ringkas, dan trade plan (entry, stop-loss, take-profit) berbasis ATR/VWAP/volume/swing support-resistance.
2. **Given** salah satu sumber data eksternal sedang gagal/timeout, **When** user menjalankan Quick Analysis, **Then** sistem tetap menghasilkan sinyal menggunakan data yang berhasil diambil, dan secara eksplisit menandai sumber data mana yang tidak tersedia (bukan gagal total atau diam-diam memakai data null/salah).

---

### User Story 2 - Mendapatkan analisis mendalam lewat debat multi-agent (Priority: P2)

Trader yang ingin keyakinan lebih tinggi sebelum membuka posisi memilih mode "Agent Council", di mana sistem menjalankan 4 pemanggilan Gemini berperan sebagai Bull Researcher, Bear Researcher, Research Manager/Judge, dan Portfolio Manager, lalu menampilkan transkrip debat beserta keputusan akhir.

**Why this priority**: Diferensiator utama produk dibanding sinyal teknikal biasa, tapi bergantung pada P1 (pipeline data & rendering sinyal) sudah berjalan.

**Independent Test**: Jalankan mode Agent Council pada satu koin dan verifikasi transkrip 4 peran muncul lengkap, keputusan akhir konsisten dengan argumen di transkrip, dan proses selesai sebelum timeout browser/edge function berakhir.

**Acceptance Scenarios**:

1. **Given** user memilih mode Agent Council, **When** analisis dijalankan, **Then** sistem menampilkan transkrip debat dari keempat peran (Bull, Bear, Judge, Portfolio Manager) dan satu keputusan akhir terstruktur yang merujuk pada argumen di transkrip tersebut.
2. **Given** proses 4 pemanggilan Gemini berjalan, **When** salah satu pemanggilan (misalnya tahap Judge) gagal atau lambat, **Then** sistem melakukan retry yang wajar dan/atau menampilkan pesan kegagalan yang jelas ke user, bukan hang tanpa batas waktu atau error tidak terbaca.
3. **Given** total waktu proses 4 pemanggilan mendekati batas timeout, **When** durasi tersebut terjadi, **Then** batas timeout browser dan edge function harus konsisten satu sama lain sehingga user tidak melihat "timeout" palsu padahal proses server masih berjalan.

---

### User Story 3 - Melihat rincian sumber data & confidence di balik sinyal (Priority: P3)

Trader yang skeptis ingin mengecek dasar dari suatu sinyal — sumber data on-chain/derivatives/sentiment mana yang mendukung/melawan arah sinyal — sebelum memutuskan mengikuti rekomendasi.

**Why this priority**: Meningkatkan kepercayaan dan transparansi, tapi aplikasi tetap bernilai tanpa fitur ini (P1 dan P2 sudah menghasilkan sinyal yang bisa dipakai).

**Independent Test**: Buka panel detail sinyal dan verifikasi setiap kategori data (derivatives, on-chain, macro, sentiment, whale/institutional) menampilkan nilai mentah, status ketersediaan (berhasil/gagal/kadaluarsa), dan kontribusinya terhadap arah sinyal akhir.

**Acceptance Scenarios**:

1. **Given** sebuah sinyal sudah dihasilkan, **When** user membuka panel rincian, **Then** setiap sumber data yang dipakai ditampilkan beserta status (nilai terbaru/stale/gagal) dan tidak ada sumber data yang secara diam-diam selalu bernilai null tanpa indikasi ke user (lih. FR-013 soal ETF Flow dead code).

---

### Edge Cases

- Apa yang terjadi jika seluruh sumber data eksternal gagal diambil (mis. karena rate limit bersamaan)? Sistem harus menampilkan pesan yang jelas bahwa analisis tidak bisa dilakukan dengan data yang cukup, bukan menampilkan sinyal berdasarkan data kosong/nol.
- Bagaimana sistem menangani respons Gemini yang gagal di-parse sebagai JSON terstruktur (lih. FR-014 soal grounding+responseSchema)? Harus ada fallback (retry tanpa grounding, atau pesan error eksplisit) — tidak boleh menampilkan hasil setengah jadi/rusak ke user sebagai sinyal valid.
- Bagaimana jika user berpindah koin atau menutup tab di tengah proses Agent Council (4 pemanggilan berurutan)? Proses yang sedang berjalan harus dibatalkan secara bersih tanpa membuat state UI tidak konsisten.
- Bagaimana jika API key BYOK (Gemini atau sumber data pihak ketiga) yang disimpan di localStorage tidak valid/kedaluwarsa? Sistem harus memberi pesan error spesifik yang mengarahkan user untuk memperbarui key di Settings, bukan gagal generik.
- Apa yang terjadi ketika horizon waktu candle (M30/H1/H4/D1) memberi sinyal yang saling bertentangan (trend alignment lemah)? Sistem harus menurunkan confidence atau menandai WEAK/NEUTRAL alih-alih memaksakan arah LONG/SHORT (lih. requirement v12 trend-alignment yang sudah ada).

## Requirements *(mandatory)*

### Functional Requirements — Pipeline Data & Sinyal

- **FR-001**: Sistem MUST mengagregasi data pasar dari sumber-sumber gratis/BYOK publik mencakup minimal kategori: derivatives (funding rate, open interest, long/short ratio, liquidasi), on-chain (NUPL, SOPR, NVT, stablecoin supply), macro (indeks dolar, yield, dsb), sentiment (berita, fear & greed, prediction market), dan whale/institutional positioning (ETF flow, COT, exchange margin) — untuk simbol BTC, ETH, SOL, dan XRP.
- **FR-002**: Sistem MUST menghasilkan sinyal berupa salah satu dari LONG, SHORT, atau WAIT, disertai skor confidence dan trade plan (entry, stop-loss, take-profit) yang dihitung dari ATR, VWAP, volume, dan level swing support/resistance.
- **FR-003**: Sistem MUST menyediakan dua mode analisis: "Quick Analysis" (satu pemanggilan reasoning engine) dan "Agent Council" (empat pemanggilan berperan Bull Researcher, Bear Researcher, Research Manager/Judge, Portfolio Manager).
- **FR-004**: Sistem MUST menampilkan transkrip debat lengkap dari mode Agent Council ke user, termasuk argumen tiap peran dan keputusan akhir.
- **FR-005**: Sistem MUST bersifat advisory-only — tidak menyediakan eksekusi order otomatis atau integrasi trading langsung ke exchange.
- **FR-006**: Sistem MUST memungkinkan user menyimpan API key milik sendiri (BYOK) untuk reasoning engine dan sumber data pihak ketiga secara lokal di browser, dan mengirim key tersebut ke lapisan agregasi data hanya melalui header permintaan (bukan hardcoded di kode).
- **FR-007**: Sistem MUST menurunkan atau menandai confidence sinyal sebagai lemah/netral ketika sinyal antar horizon waktu (M30/H1/H4/D1) saling bertentangan, bukan memaksakan satu arah, menggunakan skema confluence scoring multi-timeframe yang sudah ada dan sudah di-tuning di basis kode lama (v12) — diporting apa adanya, bukan didefinisikan ulang.

### Functional Requirements — Penghapusan Closed-Loop Learning & Supabase

- **FR-008**: Sistem MUST TIDAK memiliki dependensi database persisten apa pun (termasuk Supabase/Postgres/pgvector) di jalur analisis maupun deployment.
- **FR-009**: Sistem MUST TIDAK melakukan prediction logging, kalibrasi confidence berbasis histori, pembobotan sinyal per-regime dari data historis, historical analog retrieval, position sizing berbasis Kelly criterion, atau benchmark validation harness — seluruh fitur ini di luar scope dan dihapus dari kode, dokumentasi, dan pipeline deployment (termasuk job terjadwal/nightly job apa pun yang mendukungnya).
- **FR-010**: Sistem MUST TIDAK menyimpan riwayat sinyal antar sesi/antar pengguna di sisi server; riwayat yang ditampilkan (jika ada) terbatas pada sesi browser saat ini.
- **FR-011**: Dashboard performa/win-rate yang sebelumnya bergantung pada data historis Supabase MUST dihapus dari UI, bukan ditampilkan kosong atau error.
- **FR-019**: Ketika mengambil-alih (port) kode dari basis kode lama, sistem MUST menghapus secara eksplisit dan terdaftar — bukan lewat pencarian kata kunci umum yang berisiko lolos — komponen berikut: seluruh blok fungsi berprefiks `v10*` (prediction logging, kalibrasi, analog retrieval, position sizing), fungsi render terkait (`viewV10SizingPanel`, `viewV10AnalogCard`, `viewV10StatusBadge`), panel performa/win-rate v11 (`loadPerformance`, `viewV11PerformancePanel`, tombol "Akurasi"), seluruh guard kondisional `SUPABASE_CONFIGURED`, pemanggilan langsung ke REST Supabase dari browser (`window.SUPABASE_REST`/`SUPABASE_ANON`), dan lima file API sisi server yang bicara ke Supabase (`log-prediction`, `fill-outcomes`, `artifacts`, `analogs`, `performance`).

### Functional Requirements — Perbaikan Kualitas Sinyal (dari known issues)

- **FR-012**: Sistem MUST menyelaraskan batas waktu (timeout) antara pemanggilan dari browser dan proses agregasi data server-side, sehingga durasi timeout browser selalu lebih besar dari estimasi durasi maksimum proses server (termasuk skenario Agent Council 4-pemanggilan berurutan).
- **FR-013**: Sistem MUST menghapus atau mengganti sumber data yang sudah tidak berfungsi (dead endpoint) — seperti sumber ETF Flow yang selalu mengembalikan nilai kosong — dengan sumber alternatif yang valid, dan MUST TIDAK menyertakan sumber data yang diam-diam selalu gagal tanpa terdeteksi.
- **FR-014**: Sistem MUST menghitung Cumulative Volume Delta (CVD) dan metrik derivatives lain dari pasar futures/perpetual (bukan pasar spot) ketika metrik tersebut dimaksudkan untuk merepresentasikan positioning derivatif.
- **FR-015**: Sistem MUST menghasilkan output terstruktur (JSON sesuai skema) dari reasoning engine secara andal; jika suatu mode/fitur reasoning engine (mis. web grounding/search) diketahui tidak kompatibel dengan output terstruktur, sistem MUST TIDAK mengaktifkan keduanya secara bersamaan, atau MUST menyediakan mekanisme fallback saat parsing gagal.
- **FR-016**: Sistem MUST menerapkan strategi retry yang membedakan jenis kegagalan: maksimum 2 kali retry (total 3 percobaan) dengan exponential backoff untuk kegagalan transient (mis. timeout, 5xx), dan MUST TIDAK melakukan retry otomatis untuk respons yang eksplisit menandakan permintaan ulang tidak akan berhasil (429 rate-limit, 404, 403) — untuk menghindari penambahan latensi yang tidak perlu pada pipeline agregasi data.
- **FR-017**: Sistem MUST menghitung estimasi liquidation magnet/level menggunakan jadwal maintenance margin bertingkat yang merepresentasikan kondisi exchange sebenarnya, bukan angka tetap tunggal yang menyederhanakan berlebihan.
- **FR-018**: Sistem MUST menggunakan harga real-time (bukan harga harian yang basi/stale) ketika menghitung metrik premium/berbasis harga real-time seperti realized price premium.

### Key Entities *(include if feature involves data)*

- **Market Snapshot**: Kumpulan data pasar teragregasi untuk satu simbol pada satu titik waktu (harga, funding, OI, on-chain metrics, sentiment, dsb) yang menjadi input ke reasoning engine. Bersifat sementara/in-memory per request, tidak disimpan permanen.
- **Signal**: Hasil keputusan sistem untuk satu simbol pada satu titik waktu — arah (LONG/SHORT/WAIT), confidence, trade plan (entry/SL/TP), dan (untuk Agent Council) transkrip debat. Ditampilkan ke user, tidak dipersist di server.
- **Trade Plan**: Sub-entitas dari Signal berisi level entry, stop-loss, take-profit, dihitung dari indikator teknikal (ATR, VWAP, volume, swing S/R).
- **BYOK Credential**: API key milik user (reasoning engine dan/atau sumber data pihak ketiga) disimpan di local storage browser, dikirim via header saat memanggil lapisan agregasi data.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Mode Quick Analysis menghasilkan sinyal lengkap dalam waktu di bawah 20 detik pada kondisi jaringan normal, tanpa false-timeout dari sisi browser.
- **SC-002**: Mode Agent Council menyelesaikan keempat tahap debat dan menghasilkan keputusan akhir dalam waktu di bawah 3 menit pada kondisi jaringan normal, tanpa false-timeout dari sisi browser.
- **SC-003**: Kurang dari 5% permintaan analisis gagal total akibat parsing output reasoning engine yang tidak valid (turun signifikan dari kondisi sebelumnya yang diperkirakan gagal ~70% saat grounding aktif).
- **SC-004**: 100% sumber data yang ditampilkan di panel rincian sinyal memiliki status yang benar (berhasil/gagal/stale) — tidak ada sumber data "dead" yang tetap tampil seolah aktif.
- **SC-005**: Tidak ada satu pun panggilan jaringan, variabel lingkungan, atau baris kode yang merujuk ke Supabase pada hasil akhir sistem.
- **SC-006**: Sistem tetap dapat menghasilkan sinyal yang bisa dipakai (LONG/SHORT/WAIT + trade plan) walau hingga 30% sumber data individual gagal diambil dalam satu request, selama kategori data inti (harga & derivatives dasar) tersedia.

## Assumptions

- Aplikasi tetap single-user / personal-use untuk versi ini; tidak ada kebutuhan multi-tenant, autentikasi pengguna, atau otorisasi berbasis role — sehingga penghapusan Supabase tidak perlu diganti dengan sistem auth apa pun.
- Riwayat sinyal/prediksi tidak lagi menjadi kebutuhan produk pada versi ini; jika kelak dibutuhkan kembali (mis. untuk analisis win-rate historis), itu akan menjadi feature request terpisah dengan pilihan storage baru yang dievaluasi ulang — bukan default kembali ke Supabase.
- Sumber data eksternal tetap mengikuti aturan "100% gratis atau BYOK free-tier" yang sudah menjadi prinsip arsitektur sebelumnya (tidak ada layanan berbayar seperti Glassnode/Nansen/Kaiko).
- Hosting tetap di platform serverless/edge seperti sebelumnya (tanpa server yang harus dikelola terus-menerus), karena tidak ada lagi kebutuhan job nightly setelah closed-loop learning dihapus.
- Perbaikan known-issues (FR-012 s.d. FR-018) dianggap bagian dari "definisi selesai" untuk pipeline inti yang direstrukturisasi ini, bukan backlog terpisah yang bisa ditunda tanpa batas.

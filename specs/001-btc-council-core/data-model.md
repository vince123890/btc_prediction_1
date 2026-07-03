# Data Model: BTC Bandarmology Intelligence — Core Signal Engine (Supabase-Free)

**Feature**: [spec.md](spec.md) | **Plan**: [plan.md](plan.md)

Seluruh entitas berikut bersifat **transient / in-memory per request** — tidak ada persistensi server-side (lih. FR-008, FR-010). "Relationship" di sini berarti komposisi/alur data dalam satu siklus request, bukan foreign key di database.

## Market Snapshot

Representasi data pasar teragregasi untuk satu simbol pada satu titik waktu, dihasilkan oleh `api/snapshot.js` dan menjadi input ke reasoning engine (Gemini).

**Fields** (per kategori, non-exhaustive — mengikuti struktur `sourceX()` di `api/snapshot.js`):
- `symbol`: string, salah satu dari `BTC | ETH | SOL | XRP`
- `timestamp`: waktu snapshot diambil
- `price`: harga terkini, OHLCV multi-timeframe (M30/H1/H4/D1)
- `derivatives`: funding rate, open interest (+ histori), long/short ratio, CVD (futures, lih. research.md #2), liquidation magnets (lih. research.md #4), taker volume
- `onChain`: NUPL, SOPR, NVT, stablecoin supply
- `macro`: indeks dolar, yield, data FRED/Yahoo
- `sentiment`: berita (CryptoPanic), Fear & Greed Index, Polymarket
- `whaleInstitutional`: ETF flow (SoSoValue, lih. research.md #1), CFTC COT, exchange margin (Bitfinex)
- `technicalIndicators`: ATR, VWAP, volume analysis, swing support/resistance, RSI/MACD/Bollinger
- `sourceHealth`: status per sumber data — `ok | stale | failed`, dipakai untuk transparansi di panel rincian (User Story 3, FR-013)

**Validation rules**:
- Setiap sub-field sumber data yang gagal diambil MUST ditandai `failed` di `sourceHealth`, bukan diam-diam bernilai `null` tanpa indikasi (FR-013, SC-004).
- Snapshot MUST tetap valid/dipakai selama kategori data inti (harga & derivatives dasar) tersedia, walau hingga 30% sumber individual gagal (SC-006).

**Lifecycle**: dibuat per request ke `/api/snapshot`, tidak disimpan; hidup selama siklus request-response dan di-cache sisi klien per-koin selama sesi browser aktif (state `snapshotByCoin`, pola yang sudah ada di kode referensi).

## Signal

Hasil keputusan sistem untuk satu simbol pada satu titik waktu.

**Fields**:
- `symbol`, `timestamp`
- `direction`: `LONG | SHORT | WAIT`
- `confidence`: skor numerik, diturunkan ke level `WEAK | NEUTRAL | STRONG` berdasar confluence scoring multi-timeframe v12 (lih. FR-007, Clarifications)
- `reasoning`: ringkasan alasan (Quick Analysis) atau referensi ke Debate Transcript (Agent Council)
- `mode`: `quick | council`
- `tradePlan`: lih. entitas Trade Plan
- `debateTranscript`: opsional, hanya untuk mode `council` — lih. entitas Debate Transcript

**Validation rules**:
- `direction` MUST salah satu dari tiga nilai enum (FR-002).
- Ketika sinyal antar horizon waktu bertentangan, `confidence` MUST diturunkan ke `WEAK`/`NEUTRAL`, bukan memaksakan `LONG`/`SHORT` (FR-007).
- Signal yang gagal di-parse dari output Gemini (mis. akibat isu grounding+schema, lih. research.md #3) MUST TIDAK ditampilkan sebagai signal valid — sistem fallback ke pesan error eksplisit (edge case di spec).

**Lifecycle**: dihasilkan per request analisis, ditampilkan ke user, tidak dipersist di server; riwayat terbatas pada sesi browser (state `analysisByCoin`).

## Trade Plan

Sub-entitas dari Signal, berisi level eksekusi yang disarankan (advisory only, FR-005).

**Fields**:
- `entry`: harga entry yang disarankan
- `stopLoss`: dihitung dari ATR
- `takeProfit`: dihitung dari ATR/VWAP/swing resistance-support
- `basis`: indikator yang dipakai (ATR, VWAP, volume, swing S/R) — untuk transparansi

**Relationship**: 1:1 dengan Signal (satu trade plan per signal).

## Debate Transcript

Entitas khusus mode Agent Council (FR-003, FR-004), berisi argumen dari 4 peran.

**Fields** (implementasi aktual: `analysis.debate`, lih. [contracts/gemini-analysis-contract.md](contracts/gemini-analysis-contract.md)):
- `bullCase`: teks argumen Bull Researcher
- `bearCase`: teks argumen Bear Researcher
- `judge`: keputusan Research Manager/Judge (structured), MUST merujuk pada argumen Bull/Bear
- Keputusan akhir Portfolio Manager TIDAK disimpan sebagai sub-field terpisah — ia ADALAH `direction`/`tradePlan`/dst di level teratas Signal (call ke-4 Gemini menghasilkan Signal itu sendiri).

**Validation rules**:
- Bull dan Bear argument dieksekusi paralel (bukan sekuensial) untuk efisiensi latensi (lih. research.md #5).
- `judge` dan keputusan akhir (level teratas Signal) MUST konsisten dengan argumen yang ada di transcript (Acceptance Scenario US2-1).

**Relationship**: 1:1 dengan Signal ketika `mode = council`; tidak ada ketika `mode = quick`.

## Source Health Entry

Representasi status satu sumber data individual, dipakai di panel rincian sinyal (User Story 3).

**Fields**:
- `sourceName`: nama sumber data (mis. "SoSoValue ETF Flow", "Binance Futures CVD")
- `category`: `derivatives | onChain | macro | sentiment | whaleInstitutional`
- `status`: `ok | stale | failed`
- `lastUpdated`: timestamp nilai terakhir berhasil diambil
- `rawValue`: nilai mentah (untuk transparansi ke user skeptis)

**Validation rules**: sumber data yang secara konsisten gagal (dead endpoint) MUST terdeteksi dan ditandai `failed`, tidak boleh diam-diam selalu `ok` dengan `rawValue: null` (FR-013, SC-004) — ini adalah requirement langsung dari known-issue ETF Flow dead code.

**Relationship**: many-to-1 dengan Market Snapshot (satu snapshot punya banyak Source Health Entry, satu per sumber data yang di-fan-out).

## BYOK Credential

API key milik user, disimpan lokal di browser.

**Fields**:
- `provider`: nama provider (Gemini, Coinalyze, FRED, CryptoPanic, SoSoValue, bitcoin-data.com)
- `key`: nilai API key (disimpan di `localStorage`, tidak pernah hardcoded di kode — FR-006)

**Validation rules**: dikirim ke lapisan agregasi data hanya melalui header permintaan (mis. `x-soso-key`, `x-coinalyze-key`), bukan sebagai query param atau body agar tidak ter-log. Key tidak valid/kedaluwarsa MUST menghasilkan pesan error spesifik yang mengarahkan ke Settings (edge case di spec).

**Relationship**: independen, dipakai lintas semua Market Snapshot request selama sesi browser.

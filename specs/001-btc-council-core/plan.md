# Implementation Plan: BTC Bandarmology Intelligence — Core Signal Engine (Supabase-Free)

**Branch**: `001-btc-council-core` | **Date**: 2026-07-03 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/001-btc-council-core/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

Restrukturisasi "BTC Bandarmology Intelligence" menjadi sistem stateless (tanpa database persisten) yang mengagregasi ~20-30 sumber data pasar gratis/BYOK, menjalankan reasoning lewat Google Gemini (Quick Analysis 1-call atau Agent Council 4-call debate), dan menyajikan sinyal LONG/SHORT/WAIT + trade plan di dashboard vanilla JS. Pendekatan teknis: **port terarah** dari basis kode referensi (`D:\00-Prediksi_Bitcoin`) — `api/snapshot.js` dan blok Gemini/prompt/council di `app.js` diporting apa adanya (sudah terverifikasi bebas Supabase dan well-factored), sementara 5 file API Supabase, blok `v10*`, dan panel performa v11 dihapus eksplisit sesuai daftar di FR-019. Sekaligus memperbaiki 7 known-issue kualitas sinyal (FR-012–018) yang sudah teridentifikasi di `ANALISIS_MASALAH.md`.

## Technical Context

**Language/Version**: JavaScript (vanilla, ES2020+), tanpa TypeScript, tanpa build step — konsisten dengan basis kode referensi.

**Primary Dependencies**: Tidak ada dependency npm runtime (no framework, no bundler). Tailwind CSS via CDN untuk styling. Google Gemini API (`@google/generative-ai` REST langsung via `fetch`, dipanggil dari browser dengan BYOK key) sebagai reasoning engine.

**Storage**: N/A — sistem stateless secara desain (FR-008). Tidak ada database persisten. Cache ringan sisi klien via `localStorage` untuk BYOK credentials dan TTL cache sumber data yang rate-limited (pola yang sudah ada di basis kode referensi, dipertahankan).

**Testing**: Tidak ada framework test otomatis di basis kode referensi (tidak ada `package.json`/test runner). Verifikasi dilakukan manual via `quickstart.md` (skenario end-to-end) mengikuti pola proyek eksisting; unit test untuk fungsi kalkulasi murni (ATR/VWAP/swing S-R, confluence scoring) adalah peningkatan yang direkomendasikan tapi bukan blocker rilis awal karena mengikuti konvensi proyek asal.

**Target Platform**: Vercel Edge Functions (serverless, runtime `edge`) untuk lapisan agregasi data server-side; browser modern (Chrome/Edge/Firefox terbaru) untuk dashboard SPA.

**Project Type**: Web application — frontend statis (single `app.js` + `index.html`) + backend serverless functions tanpa framework (`api/*.js` di Vercel).

**Performance Goals**: Selaras dengan SC-001/SC-002 — Quick Analysis < 20 detik, Agent Council < 3 menit (kondisi jaringan normal), tanpa false-timeout.

**Constraints**: 100% sumber data gratis atau BYOK free-tier (tidak ada layanan berbayar seperti Glassnode/Nansen/Kaiko — prinsip arsitektur yang dipertahankan dari basis kode referensi). Tidak ada auth/multi-tenancy (single-user/personal use, lih. Assumptions di spec). Tidak ada job nightly/terjadwal (konsekuensi dari penghapusan closed-loop learning).

**Scale/Scope**: Single-user/personal-use dashboard, 4 simbol (BTC/ETH/SOL/XRP), ~20-30 sumber data eksternal per snapshot, 2 mode analisis.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

`.specify/memory/constitution.md` masih berupa template kosong (belum diisi melalui `/speckit-constitution` untuk proyek ini) — tidak ada prinsip/gate proyek yang terdefinisi untuk dievaluasi. Tidak ada pelanggaran untuk dilacak di Complexity Tracking. Jika constitution diisi di kemudian hari, plan ini perlu di-re-check terhadapnya.

## Project Structure

### Documentation (this feature)

```text
specs/[###-feature]/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md        # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command)
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
index.html              # Shell HTML, memuat app.js ke <div id="app">
app.js                  # Frontend SPA tunggal: state, Gemini client/prompt/schema,
                        # council orchestration, ~35 fungsi view* render, render()
api/
├── snapshot.js         # Edge function: fan-out ke ~20-30 sumber data eksternal,
                        #   perhitungan TA (ATR/VWAP/swing S-R) & composite signals
                        #   (diporting apa adanya dari basis kode referensi)
└── (tidak ada file lain — 5 file Supabase [log-prediction, fill-outcomes,
    artifacts, analogs, performance] TIDAK diporting, lih. FR-019)
lib/                    # Helper bersama (jika ada, diperiksa saat porting)
learn/                  # TIDAK diporting (nightly Python job closed-loop learning)
.github/workflows/      # TIDAK memporting learn.yml (job nightly closed-loop learning)
vercel.json             # Config deployment (framework: null, tanpa build step)
.env.example            # Hanya env var untuk sumber data BYOK (tanpa SUPABASE_*)
```

**Structure Decision**: Struktur "single project" web application tanpa pemisahan
frontend/backend direktori terpisah — mengikuti pola basis kode referensi
(`D:\00-Prediksi_Bitcoin`) apa adanya, karena arsitektur tersebut (SPA vanilla JS +
Vercel Edge Functions tanpa build step) sudah sesuai kebutuhan dan menjadi bagian
dari keputusan port-terarah (lih. Clarifications sesi 2026-07-03 di spec.md).
Tidak ada direktori `tests/` formal karena basis kode referensi tidak punya test
runner; validasi dilakukan via `quickstart.md`.

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| [e.g., 4th project] | [current need] | [why 3 projects insufficient] |
| [e.g., Repository pattern] | [specific problem] | [why direct DB access insufficient] |

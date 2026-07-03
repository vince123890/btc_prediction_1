# BTC Bandarmology Intelligence

Dashboard trading Bitcoin/crypto (BTC/ETH/SOL/XRP) yang menghasilkan sinyal **LONG/SHORT/WAIT** dengan trade plan (entry/SL/TP) berbasis ATR/VWAP/volume/swing support-resistance, menggabungkan ~20-30 sumber data pasar gratis/BYOK dengan Google Gemini sebagai reasoning engine. Bersifat **advisory-only** — tidak ada eksekusi order otomatis.

Requirement lengkap ada di [specs/001-btc-council-core/spec.md](specs/001-btc-council-core/spec.md).

## Arsitektur

- **Frontend**: vanilla JavaScript tanpa build step (`app.js` + `index.html`), Tailwind CSS via CDN.
- **Backend**: Vercel Edge Function (`api/snapshot.js`) yang fan-out ke sumber data eksternal secara paralel.
- **Reasoning**: Google Gemini dipanggil langsung dari browser (BYOK — API key disimpan di `localStorage`), dua mode:
  - **Quick Analysis**: 1 pemanggilan Gemini.
  - **Agent Council**: 4 pemanggilan berperan Bull Researcher, Bear Researcher, Research Manager/Judge, Portfolio Manager (Bull+Bear paralel).
- **Storage**: tidak ada. Sistem sepenuhnya stateless — tidak ada database persisten, tidak ada Supabase, tidak ada job nightly.

## Kenapa tanpa database

Versi sebelumnya (v9-v11) memiliki lapisan "closed-loop learning" (prediction logging, kalibrasi, historical analog retrieval via pgvector, Kelly sizing) yang bergantung penuh pada Supabase. Lapisan ini **dihapus total** dari scope — lihat [Clarifications di spec.md](specs/001-btc-council-core/spec.md#clarifications) untuk keputusan dan alasannya. Aplikasi kembali fokus pada pipeline inti: agregasi data + reasoning Gemini + dashboard sinyal.

## Setup

```bash
vercel dev
```

Buka `http://localhost:3000`, lalu isi API key Gemini (gratis, dari Google AI Studio) di Settings. Sumber data tambahan (Coinalyze, FRED, CryptoPanic, SoSoValue, bitcoin-data.com) opsional — lihat `.env.example`.

## Dokumentasi

- [specs/001-btc-council-core/spec.md](specs/001-btc-council-core/spec.md) — requirement lengkap
- [specs/001-btc-council-core/plan.md](specs/001-btc-council-core/plan.md) — rencana implementasi & technical context
- [specs/001-btc-council-core/research.md](specs/001-btc-council-core/research.md) — keputusan teknis (perbaikan known-issues)
- [specs/001-btc-council-core/quickstart.md](specs/001-btc-council-core/quickstart.md) — panduan validasi end-to-end
- [specs/001-btc-council-core/tasks.md](specs/001-btc-council-core/tasks.md) — status implementasi per task

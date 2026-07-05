# BTC Bandarmology Intelligence

Dashboard trading Bitcoin/crypto (BTC/ETH/SOL/XRP) yang menghasilkan sinyal **LONG/SHORT/WAIT** dengan trade plan (entry/SL/TP) berbasis **level engine deterministik** (zona akumulasi/distribusi dari volume profile 4H + delta taker + swing S/R), menggabungkan ~20-30 sumber data pasar gratis/BYOK dengan Google Gemini sebagai reasoning engine. Bersifat **advisory-only** — tidak ada eksekusi order otomatis.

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

## Notifikasi Telegram (opsional)

Endpoint `api/alert.js` mengirim notifikasi Telegram **saat sinyal berubah** (mis. WAIT→LONG). Sinyal dihitung **rule-based tanpa AI** dari komposit yang sudah ada di snapshot (trend context 60% + smart money score 40%, dengan hysteresis anti bolak-balik) — jadi **tidak butuh Gemini key di server**; analisis AI tetap kamu jalankan sendiri di dashboard setelah menerima notif. State sinyal terakhir disimpan di pesan ter-pin chat Telegram (tetap tanpa database).

Setup (semua gratis):

1. **Buat bot**: chat @BotFather di Telegram → `/newbot` → salin token.
2. **Ambil chat id**: kirim pesan apa saja ke bot barumu, lalu buka `https://api.telegram.org/bot<TOKEN>/getUpdates` — chat id ada di `result[0].message.chat.id`. (Kalau dipakai di group: undang bot, jadikan admin dengan izin pin message.)
3. **Set env vars di Vercel** (Settings → Environment Variables): `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `ALERT_SECRET` (string acak), opsional `ALERT_SYMBOLS` (default `BTC`) dan `DASHBOARD_URL`. Redeploy.
4. **Daftarkan cron gratisan** (mis. [cron-job.org](https://cron-job.org)) yang memanggil tiap 15–30 menit:
   `https://<app-kamu>.vercel.app/api/alert?secret=<ALERT_SECRET>`

Run pertama mengirim pesan "Alert aktif" berisi sinyal saat ini; run berikutnya diam kecuali sinyal berubah. Response JSON endpoint menampilkan status per coin untuk debugging (`notified`, `composite`, error per sumber).

> Catatan: Vercel Cron di plan Hobby dibatasi 1×/hari, karena itu pakai cron eksternal untuk frekuensi 15–30 menit.

## Rencana Terkunci — Single Source of Truth (v13)

Masalah yang diperbaiki: dulu level entry/SL/TP dikarang ulang oleh AI setiap analisis (bisa berubah tiap 15 menit, bahkan salah skala total seperti XRP SL $7/TP $21 akibat bug pembulatan data prompt). Sekarang:

1. **Level engine deterministik** (`api/_lib/levels.js`, ikut di payload `/api/snapshot` sebagai `levelEngine`): zona akumulasi/distribusi dihitung dari volume profile 100 candle 4H + delta taker-buy, tepi zona dikuantisasi ke grid 0.25×ATR supaya **stabil antar-run**. Kandidat entry/SL/TP1/TP2 LONG & SHORT diturunkan dari struktur, bukan dari LLM.
2. **AI hanya memilih arah**: prompt mewajibkan Gemini memakai kandidat engine (toleransi ±0.25×ATR). Output divalidasi di kode (urutan, jarak vs ATR, jangkar ke kandidat, RR dihitung ulang); melanggar → 1× perbaikan → masih gagal → level diambil langsung dari engine (badge "ENGINE" di dashboard). Angka mustahil tidak bisa tampil lagi.
3. **Rencana terkunci**: dari hasil analisis LONG/SHORT yang valid, klik **"🔒 Kunci sebagai Rencana"**. Sejak itu entry/SL/TP1/TP2 TIDAK berubah sampai TP/SL tersentuh (pengecualian tunggal: SL pindah ke breakeven setelah TP1). Cron `/api/alert` memantau harga (termasuk wick candle 30m antar-run) dan mengirim notif Telegram: entry tercapai, TP1/TP2/SL kena, kedaluwarsa (default 24 jam bila belum tereksekusi), atau peringatan struktur berubah. Analisis AI berikutnya hanya boleh menyarankan HOLD / perketat SL / emergency close — tidak pernah mengganti level.
4. **Cron juga bisa mengusulkan rencana sendiri** saat tidak ada plan aktif, tapi HANYA jika semuanya setuju: rule signal LONG/SHORT + kandidat engine dengan RR ≥ 1.5 + smart money score ekstrem searah (≥60 LONG / ≤40 SHORT).
5. **Track record otomatis**: rencana yang selesai masuk riwayat (win rate & PnL kumulatif tampil di dashboard). **Kumpulkan 20–30 rencana sebagai paper trade dulu sebelum kembali memakai uang riil** — win rate 70-80% bukan ekspektasi realistis untuk sistem mana pun; yang membuat profit adalah RR ≥ 1.5 + disiplin SL.

Setup: tidak ada env var baru — cukup buka Settings di dashboard dan isi **Plan Secret** dengan nilai `ALERT_SECRET` yang sama dengan di Vercel. State plan disimpan di pesan ter-pin Telegram (marker `SIGNAL_STATE_V2`; state lama V1 dimigrasi otomatis), dibaca/ditulis lewat `/api/plan`.

Catatan:
- Kandidat bisa kosong saat struktur tipis (mis. breakout ATH baru → tidak ada zona di atas). Itu bukan bug — arah tanpa struktur pendukung memang seharusnya WAIT.
- Level berbasis Binance spot; harga Pluang/broker lain bisa selisih ~0.1–0.5%. Perlakukan entry sebagai zona.
- TP dan SL tersentuh dalam jendela 15 menit yang sama → resolusi konservatif (SL didahulukan), disebut di notif.

## Dokumentasi

- [specs/001-btc-council-core/spec.md](specs/001-btc-council-core/spec.md) — requirement lengkap
- [specs/001-btc-council-core/plan.md](specs/001-btc-council-core/plan.md) — rencana implementasi & technical context
- [specs/001-btc-council-core/research.md](specs/001-btc-council-core/research.md) — keputusan teknis (perbaikan known-issues)
- [specs/001-btc-council-core/quickstart.md](specs/001-btc-council-core/quickstart.md) — panduan validasi end-to-end
- [specs/001-btc-council-core/tasks.md](specs/001-btc-council-core/tasks.md) — status implementasi per task

# Contract: `GET /api/snapshot`

**Feature**: [../spec.md](../spec.md) | **Plan**: [../plan.md](../plan.md)

Satu-satunya endpoint server-side yang dipertahankan dari basis kode referensi (diporting apa adanya sesuai keputusan Clarifications, dengan perbaikan #2/#4/#5 dari research.md diterapkan). Tidak ada endpoint Supabase (`log-prediction`, `fill-outcomes`, `artifacts`, `analogs`, `performance`) — dihapus eksplisit (FR-019).

## Request

```
GET /api/snapshot?symbol={BTC|ETH|SOL|XRP}
Headers (opsional, BYOK per sumber data — FR-006):
  x-coinalyze-key: <user's Coinalyze API key>
  x-soso-key: <user's SoSoValue API key>
  x-fred-key: <user's FRED API key>
  x-cryptopanic-key: <user's CryptoPanic API key>
  x-btcdata-key: <user's bitcoin-data.com API key>
```

Runtime: Vercel Edge Function (`export const config = { runtime: 'edge' }`), hard ceiling eksekusi 25 detik (lih. research.md #5).

## Response — 200 OK

```jsonc
{
  "symbol": "BTC",
  "timestamp": "2026-07-03T10:00:00Z",
  "price": { "current": 0, "m30": [...], "h1": [...], "h4": [...], "d1": [...] },
  "derivatives": {
    "fundingRate": 0,
    "openInterest": { "current": 0, "history": [...] },
    "longShortRatio": 0,
    "cvd": { "buyVol": 0, "sellVol": 0, "cvd": 0, "deltaPct": 0, "signal": "BALANCED", "source": "futures" },
    "liquidationMagnets": {
      "longLiqs": [{ "leverage": "10x", "notionalBand": "retail", "price": 0, "distancePct": 0 }],
      "shortLiqs": [{ "leverage": "10x", "notionalBand": "whale", "price": 0, "distancePct": 0 }],
      "estimated": true
    },
    "takerVolume": { "buy24h": 0, "sell24h": 0 }
  },
  "onChain": { "nupl": 0, "sopr": 0, "nvt": 0, "stablecoinSupply": 0 },
  "macro": { "dxy": 0, "yield10y": 0 },
  "sentiment": { "fearGreed": 0, "news": [...], "polymarket": [...] },
  "whaleInstitutional": { "etfFlow": { "netFlow24h": 0, "flow5dSum": 0, "streak": 0, "signal": "INFLOW" }, "cot": {...}, "exchangeMargin": {...} },
  "technicalIndicators": { "atr": 0, "vwap": 0, "swingLevels": {...}, "rsi": 0, "macd": {...}, "bollinger": {...} },
  "sourceHealth": [
    { "source": "etfFlows", "ok": true, "optional": true, "needsKey": false },
    { "source": "cvd", "ok": true, "optional": true }
  ]
}
```

**Catatan implementasi aktual** (basis kode referensi sudah lebih maju dari draft awal kontrak ini): `sourceHealth` adalah array flat `{ source, ok, optional, needsKey?, notApplicable? }` — bukan skema `{sourceName, category, status, lastUpdated, rawValue}` yang dibayangkan semula. `ok: false` pada sumber dengan `needsKey: true` berarti user belum mengisi API key BYOK terkait (bukan sumber yang mati); `notApplicable: true` berarti sumber memang di-skip untuk simbol ini (mis. `mempool`/`network` hanya BTC). Ini sudah menjawab FR-013/SC-004 secara langsung — dibangun tepat sebagai perbaikan dari kasus ETF DefiLlama dead-code (lih. komentar di `api/snapshot.js` dekat pembangunan `sourceHealth`).

## Response — Partial Failure (masih 200 OK)

Ketika hingga 30% sumber data individual gagal tapi kategori inti (harga & derivatives dasar) tersedia (SC-006): response tetap 200, field sumber yang gagal diisi `null` DAN entri korespondennya di `sourceHealth` diberi `ok: false` — tidak boleh silent null tanpa entri `sourceHealth` (FR-013).

## Response — 503 / Error

Ketika kategori data inti (harga & derivatives dasar) tidak tersedia sama sekali (mis. semua sumber gagal akibat rate limit bersamaan): response error eksplisit, BUKAN 200 dengan data kosong/nol (edge case di spec).

```jsonc
{ "error": "insufficient_core_data", "message": "..." }
```

## Perbedaan dari Basis Kode Referensi

- Field `derivatives.cvd.source` ditambahkan (`"futures"`) untuk memperjelas sumber data pasca-perbaikan research.md #2.
- Field `derivatives.liquidationMagnets.estimated: true` dan `notionalBand` ditambahkan sesuai research.md #4 (multi-skenario notional + label estimasi).
- Field `sourceHealth` sebagai array eksplisit ditambahkan untuk mendukung User Story 3 / FR-013 / SC-004 — sebelumnya status sumber data implisit lewat null-check di `app.js`.
- TIDAK ada lagi field terkait v10/v11 (`features`, `features_norm`, `p_calibrated`, `kelly_fraction`, `ev`, `recommended_size_pct`, `analog_summary`) — dihapus sesuai FR-009.

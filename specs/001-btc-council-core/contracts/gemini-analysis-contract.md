# Contract: Gemini Analysis (Quick / Council)

**Feature**: [../spec.md](../spec.md) | **Plan**: [../plan.md](../plan.md)

Dipanggil langsung dari browser ke Google Gemini API (BYOK, bukan lewat Vercel Edge — lih. research.md #5). Bukan endpoint HTTP milik sistem sendiri, tapi kontrak internal yang menentukan bagaimana `app.js` membangun prompt & menginterpretasi response, sehingga didokumentasikan di sini sebagai "contract" karena externally-facing terhadap Gemini API.

## Mode: Quick Analysis (1 call)

**Request ke Gemini**: satu `generateContent` call dengan `responseSchema` = `ANALYSIS_SCHEMA` (terstruktur JSON, tanpa grounding tool aktif secara default).

**Response schema** (ringkas — field utama):
```jsonc
{
  "direction": "LONG | SHORT | WAIT",
  "confidenceLevel": "WEAK | NEUTRAL | STRONG",
  "confidenceScore": 0,
  "reasoning": "string",
  "tradePlan": { "entry": 0, "stopLoss": 0, "takeProfit": 0, "basis": "string" }
}
```

**Jika grounding diaktifkan user** (opt-in, default off): WAJIB two-pass sesuai research.md #3 — Pass 1 (grounding, plain text, no schema) → Pass 2 (schema-enforced, no grounding, dengan ringkasan Pass 1 disuntikkan ke prompt). TIDAK BOLEH mengaktifkan `tools: [{google_search:{}}]` bersamaan dengan `responseSchema` dalam satu call (FR-015).

## Mode: Agent Council (4 calls)

**Urutan pemanggilan**:
1. Bull Researcher (plain text, argumen mendukung LONG)
2. Bear Researcher (plain text, argumen mendukung SHORT) — **paralel dengan #1** (`Promise.all`, lih. research.md #5)
3. Research Manager / Judge (structured, `JUDGE_SCHEMA`, merujuk pada output #1 dan #2)
4. Portfolio Manager (structured, `ANALYSIS_SCHEMA` final, merujuk pada verdict #3)

**Response schema final**: sama seperti Quick Analysis + field tambahan:
```jsonc
{
  "direction": "...", "confidenceLevel": "...", "confidenceScore": 0,
  "reasoning": "...", "tradePlan": {...},
  "debate": {
    "bullCase": "string",
    "bearCase": "string",
    "judge": { /* JUDGE_SCHEMA structured output */ }
  }
}
```

**Catatan implementasi aktual**: field disebut `analysis.debate` (bukan `debateTranscript`) dengan sub-field `bullCase`/`bearCase`/`judge` — `portfolioManagerDecision` tidak perlu field terpisah karena hasil akhir (`direction`/`tradePlan`/dst di level teratas) ADALAH keputusan Portfolio Manager itu sendiri (call ke-4). Fungsionalitas identik dengan draft awal kontrak ini, hanya penamaan berbeda.

**Timeout budget** (client-side `AbortController`, bukan Edge Function — lih. research.md #5):
- Quick Analysis: selaras dengan SC-001 (< 20 detik)
- Agent Council: 240 detik (selaras SC-002, headroom ~2x dari estimasi p95 ~110-135 detik untuk model Pro)

**Error handling** (edge case di spec):
- Parsing JSON gagal → fallback eksplisit (retry tanpa grounding, atau pesan error ke user), TIDAK menampilkan hasil setengah jadi sebagai signal valid.
- Salah satu dari 4 call gagal/lambat (mis. Judge) → retry wajar (maks 2x, exponential backoff, kecuali 429/404/403 — FR-016) dan/atau pesan kegagalan jelas, bukan hang tanpa batas.
- User berpindah koin/menutup tab di tengah proses → `AbortController` membatalkan seluruh chain pemanggilan yang belum selesai, state UI dibersihkan (edge case di spec).

## Input Context (dari Market Snapshot)

Prompt dibangun dari `Market Snapshot` (lih. [../data-model.md](../data-model.md)) — termasuk confluence scoring multi-timeframe v12 (M30/H1/H4/D1, FR-007) yang menentukan apakah confidence diturunkan ke WEAK/NEUTRAL. Field v10/v11 (regime weights, historical analogs, kalibrasi) TIDAK disuntikkan ke prompt — dihapus sesuai FR-009.

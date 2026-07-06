// /api/_lib/tgstate.js
// =============================================================================
//  State bersama di pesan ter-pin Telegram — SIGNAL_STATE_V2
// =============================================================================
//  Satu-satunya persistensi server (tanpa database). Dipakai BERSAMA oleh
//  /api/alert (cron pemantau) dan /api/plan (aksi user dari browser) supaya
//  papan Telegram dan papan web tidak pernah berbeda — single source of truth.
//
//  Bentuk state V2 (kunci kompak, ditulis ke pinned message max 4096 char):
//  { "v":2, "rev":17,
//    "BTC": {
//      "sig":  { "d":"LONG", "c":0.41, "ts":... },                  ← rule signal
//      "plan": { "id","dir","eL","eH","sl","sl0","tp1","tp2",
//                "st":"PENDING|ACTIVE|TP1_HIT", "cAt","aAt","exp",
//                "chk","src":"cron|ai|manual","note" },              ← plan terkunci
//      "hist": [ { "dir","st":"CLOSED_*","cAt","xAt","pnl" } ]       ← max 5
//    }, ... }
// =============================================================================

export const STATE_MARKER_V2 = 'SIGNAL_STATE_V2';

// Kode 1 huruf untuk trendVerdict saat plan dibuat/ditutup — audit ringan
// untuk memutuskan apakah ambang trend gate (levels.js) perlu diturunkan
// kalau pola CLOSED_SL berulang. Hemat karakter (limit pinned message 4096).
const TV_CODE = {
  STRONG_UPTREND: 'U', UPTREND_BIAS: 'u', SIDEWAYS: 's',
  MIXED: 'm', DOWNTREND_BIAS: 'd', STRONG_DOWNTREND: 'D',
};
export function tvCode(verdict) {
  return TV_CODE[verdict] || null;
}
const STATE_MARKER_V1 = 'SIGNAL_STATE_V1';
const TG_BASE = 'https://api.telegram.org';
export const HIST_CAP = 5;
const MAX_STATE_CHARS = 4000;   // buffer di bawah limit Telegram 4096

// ─────────────────────────────────────────────────────────────────────────────
//  Telegram helpers
// ─────────────────────────────────────────────────────────────────────────────

async function fetchJSON(url, timeout, init = {}) {
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), timeout);
  try {
    const r = await fetch(url, { ...init, signal: ctrl.signal });
    return await r.json().catch(() => null);
  } finally {
    clearTimeout(tid);
  }
}

/** Telegram Bot API call — throw kalau ok:false supaya error kelihatan di log */
export async function tg(token, method, payload) {
  const d = await fetchJSON(`${TG_BASE}/bot${token}/${method}`, 10_000, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  }).catch(e => ({ ok: false, description: e.message }));
  if (!d?.ok) throw new Error(`Telegram ${method}: ${d?.description || 'unknown error'}`);
  return d.result;
}

/** Escape untuk parse_mode HTML Telegram */
export function escTg(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Format USD desimal adaptif — sama dengan fmt.usd di app.js */
export function fmtUsd(n) {
  const v = Number(n);
  const a = Math.abs(v);
  const digits = a >= 1000 ? 0 : a >= 10 ? 2 : a >= 0.01 ? 4 : 6;
  return '$' + v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

// ─────────────────────────────────────────────────────────────────────────────
//  Baca / tulis state (dengan migrasi V1 → V2 otomatis)
// ─────────────────────────────────────────────────────────────────────────────

/** @returns {Promise<{state:object, pinnedId:number|null}>} */
export async function readState(token, chatId) {
  let state = { v: 2, rev: 0 };
  let pinnedId = null;
  try {
    const chat = await tg(token, 'getChat', { chat_id: chatId });
    const pin = chat.pinned_message;
    if (pin?.text?.startsWith(STATE_MARKER_V2)) {
      pinnedId = pin.message_id;
      const parsed = JSON.parse(pin.text.slice(STATE_MARKER_V2.length).trim() || '{}');
      if (parsed && typeof parsed === 'object') state = { v: 2, rev: 0, ...parsed };
    } else if (pin?.text?.startsWith(STATE_MARKER_V1)) {
      // Migrasi V1: { BTC: {d,c,ts} } → V2 { BTC: { sig:{d,c,ts} } }
      // Arah sinyal lama dipertahankan supaya tidak ada spam "Alert aktif" ulang.
      pinnedId = pin.message_id;
      const old = JSON.parse(pin.text.slice(STATE_MARKER_V1.length).trim() || '{}');
      for (const [sym, sig] of Object.entries(old || {})) {
        if (sig && typeof sig === 'object') state[sym] = { sig };
      }
    }
  } catch (_) { /* belum ada pin / getChat gagal → mulai fresh */ }
  return { state, pinnedId };
}

/**
 * Tulis state ke pinned message. Naikkan rev, jaga ukuran ≤ MAX_STATE_CHARS
 * (evict entri history TERTUA lintas coin kalau kepanjangan).
 * @returns {Promise<number>} pinnedId (bisa baru kalau pin lama tidak ada)
 */
export async function writeState(token, chatId, pinnedId, state) {
  state.v = 2;
  state.rev = (Number(state.rev) || 0) + 1;

  const serialize = () => `${STATE_MARKER_V2}\n${JSON.stringify(state)}`;
  let text = serialize();
  while (text.length > MAX_STATE_CHARS) {
    // Cari entri hist paling tua di seluruh coin lalu buang
    let oldestSym = null, oldestIdx = -1, oldestTs = Infinity;
    for (const [sym, cs] of Object.entries(state)) {
      if (!cs || typeof cs !== 'object' || !Array.isArray(cs.hist)) continue;
      cs.hist.forEach((h, i) => {
        const ts = h.xAt || h.cAt || 0;
        if (ts < oldestTs) { oldestTs = ts; oldestSym = sym; oldestIdx = i; }
      });
    }
    if (oldestSym == null) break;   // tidak ada lagi yang bisa dibuang
    state[oldestSym].hist.splice(oldestIdx, 1);
    text = serialize();
  }

  if (pinnedId) {
    try {
      await tg(token, 'editMessageText', { chat_id: chatId, message_id: pinnedId, text });
      return pinnedId;
    } catch (e) {
      // "message is not modified" = isi sama → bukan error nyata
      if (String(e.message).includes('message is not modified')) return pinnedId;
      // pin lama terhapus → jatuh ke send+pin baru
    }
  }
  const m = await tg(token, 'sendMessage', { chat_id: chatId, text, disable_notification: true });
  // Pin bisa gagal di group kalau bot bukan admin — state tetap terkirim,
  // tapi run berikutnya tidak menemukannya. Solusi: bot jadi admin (README).
  await tg(token, 'pinChatMessage', { chat_id: chatId, message_id: m.message_id, disable_notification: true });
  return m.message_id;
}

// ─────────────────────────────────────────────────────────────────────────────
//  Plan lifecycle helpers
// ─────────────────────────────────────────────────────────────────────────────

export function newPlanId(sym) {
  const d = new Date();
  const ymd = `${String(d.getUTCFullYear()).slice(2)}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  return `${sym}-${ymd}${Math.random().toString(36).slice(2, 5)}`;
}

/** PnL % dari tengah entry ke harga exit, bertanda sesuai arah posisi */
export function planPnlPct(plan, exitPrice) {
  const entryMid = (plan.eL + plan.eH) / 2;
  if (!entryMid || !exitPrice) return null;
  const raw = ((exitPrice - entryMid) / entryMid) * 100;
  return +(plan.dir === 'LONG' ? raw : -raw).toFixed(2);
}

/** Tutup plan → pindahkan ke hist (cap HIST_CAP), kosongkan slot plan aktif */
export function closePlan(coinState, status, exitPrice) {
  const plan = coinState.plan;
  if (!plan) return null;
  const entry = {
    dir: plan.dir,
    st: status,
    cAt: plan.cAt,
    xAt: Date.now(),
    ...(plan.tv ? { tv: plan.tv } : {}),
    ...(exitPrice != null && plan.st !== 'PENDING' ? { pnl: planPnlPct(plan, exitPrice) } : {}),
  };
  coinState.hist = [entry, ...(coinState.hist || [])].slice(0, HIST_CAP);
  delete coinState.plan;
  return entry;
}

// ─────────────────────────────────────────────────────────────────────────────
//  Pesan notifikasi plan (HTML) — format sama untuk cron & aksi user
// ─────────────────────────────────────────────────────────────────────────────

function planBoard(plan) {
  return [
    `Entry : ${fmtUsd(plan.eL)} – ${fmtUsd(plan.eH)}`,
    `SL    : ${fmtUsd(plan.sl)}${plan.sl0 != null && plan.sl0 !== plan.sl ? ` (awal ${fmtUsd(plan.sl0)})` : ''}`,
    `TP1   : ${fmtUsd(plan.tp1)}`,
    `TP2   : ${fmtUsd(plan.tp2)}`,
  ].join('\n');
}

/**
 * @param {string} kind NEW|ENTRY|TP1|TP2|SL|BE|INVALID|EXPIRED|CANCEL|TIGHTEN|WARN
 */
export function buildPlanMessage(kind, sym, plan, extra = {}) {
  const dirIcon = plan.dir === 'LONG' ? '🟢 LONG' : '🔴 SHORT';
  const price = extra.price != null ? `\nHarga: ${fmtUsd(extra.price)}` : '';
  const pnl = extra.pnl != null ? ` (PnL ${extra.pnl >= 0 ? '+' : ''}${extra.pnl}%)` : '';
  const head = {
    NEW:     `🔒 <b>${escTg(sym)} — RENCANA BARU TERKUNCI</b> · ${dirIcon}`,
    ENTRY:   `🎯 <b>${escTg(sym)} — ENTRY ZONE TERCAPAI</b> · ${dirIcon}\nEksekusi manual sesuai rencana. Level TIDAK berubah sampai TP/SL.`,
    TP1:     `✅ <b>${escTg(sym)} — TP1 TERSENTUH</b>${pnl}\nAmankan sebagian posisi. SL otomatis pindah ke breakeven.`,
    TP2:     `🏆 <b>${escTg(sym)} — TP2 TERSENTUH — RENCANA SELESAI</b>${pnl}`,
    SL:      `🛑 <b>${escTg(sym)} — STOP LOSS TERSENTUH</b>${pnl}\nRugi terkontrol sesuai rencana. Tunggu setup berikutnya.`,
    BE:      `⚪ <b>${escTg(sym)} — EXIT BREAKEVEN (setelah TP1)</b>${pnl}`,
    INVALID: `❌ <b>${escTg(sym)} — RENCANA BATAL</b>\nHarga menembus SL sebelum masuk zona entry — setup gagal, TIDAK ada posisi.`,
    EXPIRED: `⌛ <b>${escTg(sym)} — RENCANA KEDALUWARSA</b>\nHarga tidak pernah masuk zona entry dalam ${plan.exp ?? 24} jam.`,
    CANCEL:  `🚫 <b>${escTg(sym)} — RENCANA DIBATALKAN MANUAL</b>`,
    TIGHTEN: `🔧 <b>${escTg(sym)} — SL DIPERKETAT</b> → ${fmtUsd(plan.sl)}\n(hanya boleh ke arah profit — tidak pernah diperlebar)`,
    WARN:    `⚠️ <b>${escTg(sym)} — STRUKTUR BERUBAH</b>\nZona entry tidak lagi didukung akumulasi/distribusi dan smart money berbalik ekstrem. Pertimbangkan tutup manual — level rencana TIDAK diubah otomatis.`,
  }[kind] || `<b>${escTg(sym)} — update rencana</b>`;

  const showBoard = ['NEW', 'ENTRY', 'TP1', 'TIGHTEN', 'WARN'].includes(kind);
  const lines = [
    head,
    price || null,
    showBoard ? `\n<pre>${escTg(planBoard(plan))}</pre>` : null,
    kind === 'NEW' && plan.note ? `<i>${escTg(plan.note)}</i>` : null,
    kind === 'NEW' ? `Berlaku ${plan.exp ?? 24} jam bila belum tereksekusi · sumber: ${escTg(plan.src || '-')}` : null,
    extra.footer ? escTg(extra.footer) : null,
  ];
  return lines.filter(l => l != null).join('\n');
}

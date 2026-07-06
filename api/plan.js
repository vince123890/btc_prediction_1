// /api/plan.js
// =============================================================================
//  Trade Plan API · Vercel Edge Function — single source of truth
// =============================================================================
//  Browser (dashboard) membaca/menulis plan yang SAMA dengan yang dipantau
//  cron /api/alert. State di pesan ter-pin Telegram (lihat _lib/tgstate.js).
//
//  GET  /api/plan?secret=...&symbol=BTC|ALL
//       → { BTC: { plan, hist, sig }, ... }
//  POST /api/plan?secret=...   body JSON:
//       { action:'create',     symbol, plan:{dir,eL,eH,sl,tp1,tp2,exp?,note?,src}, force? }
//       { action:'cancel',     symbol }
//       { action:'tighten_sl', symbol, sl }
//
//  Server = penjaga gerbang: create divalidasi ulang terhadap levelEngine
//  snapshot (validator yang sama dengan api/_lib/levels.js) — level ngawur
//  tidak akan pernah tersimpan, dari mana pun asalnya.
// =============================================================================

export const config = { runtime: 'edge' };

import { validateTradeLevels } from './_lib/levels.js';
import {
  tg, readState, writeState, newPlanId, closePlan, buildPlanMessage, tvCode,
} from './_lib/tgstate.js';

const CORS = {
  'content-type': 'application/json',
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
};
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: CORS });

async function fetchJSON(url, timeout = 20_000) {
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), timeout);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    const d = await r.json().catch(() => null);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return d;
  } finally {
    clearTimeout(tid);
  }
}

async function notify(token, chatId, text) {
  try {
    await tg(token, 'sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true });
    return true;
  } catch (_) {
    return false;   // notif gagal bukan alasan menggagalkan mutasi state
  }
}

export default async function handler(request) {
  const url = new URL(request.url);

  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  const secret = process.env.ALERT_SECRET;
  if (!token || !chatId) {
    return json(500, { error: 'telegram_env_missing', message: 'Set TELEGRAM_BOT_TOKEN dan TELEGRAM_CHAT_ID di Vercel env vars.' });
  }
  if (!secret || url.searchParams.get('secret') !== secret) {
    return json(401, { error: 'unauthorized', message: 'Query ?secret= tidak cocok dengan ALERT_SECRET.' });
  }

  const { state, pinnedId } = await readState(token, chatId);

  // ── GET: baca plan/hist/sig per coin ───────────────────────────────────────
  if (request.method === 'GET') {
    const symbol = (url.searchParams.get('symbol') || 'ALL').toUpperCase();
    const pick = cs => ({ plan: cs?.plan ?? null, hist: cs?.hist ?? [], sig: cs?.sig ?? null });
    if (symbol !== 'ALL') return json(200, { [symbol]: pick(state[symbol]) });
    const out = {};
    for (const [sym, cs] of Object.entries(state)) {
      if (sym === 'v' || sym === 'rev' || !cs || typeof cs !== 'object') continue;
      out[sym] = pick(cs);
    }
    return json(200, out);
  }

  if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' });

  const body = await request.json().catch(() => null);
  const action = body?.action;
  const symbol = String(body?.symbol || '').toUpperCase();
  if (!symbol || !['create', 'cancel', 'tighten_sl'].includes(action)) {
    return json(400, { error: 'bad_request', message: 'Butuh action (create|cancel|tighten_sl) dan symbol.' });
  }
  const coinState = state[symbol] || (state[symbol] = {});

  // ── CREATE — validasi server-side terhadap level engine ───────────────────
  if (action === 'create') {
    const p = body.plan || {};
    if (coinState.plan && !body.force) {
      return json(409, {
        error: 'plan_exists',
        message: `Sudah ada rencana aktif untuk ${symbol} (${coinState.plan.st}). Batalkan dulu atau kirim force:true.`,
        plan: coinState.plan,
      });
    }

    let snap;
    try {
      snap = await fetchJSON(`${url.origin}/api/snapshot?symbol=${symbol}`);
    } catch (e) {
      return json(502, { error: 'snapshot_failed', message: `Gagal ambil snapshot untuk validasi: ${e.message}` });
    }
    const engine = snap?.levelEngine;
    const spot = snap?.ticker?.price;
    if (!engine || engine.quality !== 'OK' || !spot) {
      return json(422, { error: 'engine_unavailable', message: 'Level engine tidak tersedia — rencana tidak bisa divalidasi, ditolak.' });
    }

    const levels = { dir: p.dir, entryLow: +p.eL, entryHigh: +p.eH, sl: +p.sl, tp1: +p.tp1, tp2: +p.tp2 };
    const res = validateTradeLevels(levels, engine, spot);
    if (!res.ok) {
      return json(422, { error: 'invalid_levels', message: 'Level melanggar aturan validator.', violations: res.violations });
    }
    const v = res.snapped;   // level final (sudah di-snap ke kandidat bila perlu)

    // force → tutup plan lama sebagai CLOSED_MANUAL dulu
    if (coinState.plan) closePlan(coinState, 'CLOSED_MANUAL', spot);

    coinState.plan = {
      id: newPlanId(symbol),
      dir: p.dir,
      eL: v.entryLow, eH: v.entryHigh,
      sl: v.sl, sl0: v.sl,
      tp1: v.tp1, tp2: v.tp2,
      st: 'PENDING',
      cAt: Date.now(),
      exp: Math.min(Math.max(+p.exp || 24, 1), 168),
      chk: Date.now(),
      src: p.src === 'ai' ? 'ai' : 'manual',
      ...(p.note ? { note: String(p.note).slice(0, 120) } : {}),
      ...(tvCode(snap?.trendContext?.summary?.verdict) ? { tv: tvCode(snap.trendContext.summary.verdict) } : {}),
    };
    // Harga sudah di dalam zona entry saat dibuat → langsung ACTIVE
    if (spot >= coinState.plan.eL && spot <= coinState.plan.eH) {
      coinState.plan.st = 'ACTIVE';
      coinState.plan.aAt = Date.now();
    }

    const newPinnedId = await writeState(token, chatId, pinnedId, state);
    await notify(token, chatId, buildPlanMessage('NEW', symbol, coinState.plan, { price: spot }));
    if (coinState.plan.st === 'ACTIVE') {
      await notify(token, chatId, buildPlanMessage('ENTRY', symbol, coinState.plan, { price: spot }));
    }
    return json(200, { ok: true, plan: coinState.plan, pinnedId: newPinnedId });
  }

  // ── CANCEL ─────────────────────────────────────────────────────────────────
  if (action === 'cancel') {
    if (!coinState.plan) return json(404, { error: 'no_plan', message: `Tidak ada rencana aktif untuk ${symbol}.` });
    const plan = coinState.plan;
    let spot = null;
    try { spot = (await fetchJSON(`${url.origin}/api/snapshot?symbol=${symbol}`))?.ticker?.price ?? null; } catch (_) {}
    closePlan(coinState, 'CLOSED_MANUAL', spot);
    await writeState(token, chatId, pinnedId, state);
    await notify(token, chatId, buildPlanMessage('CANCEL', symbol, plan, { price: spot }));
    return json(200, { ok: true, hist: coinState.hist });
  }

  // ── TIGHTEN_SL — hanya ke arah profit, tidak pernah melebar ────────────────
  if (action === 'tighten_sl') {
    const plan = coinState.plan;
    if (!plan) return json(404, { error: 'no_plan', message: `Tidak ada rencana aktif untuk ${symbol}.` });
    const newSl = +body.sl;
    if (!isFinite(newSl) || newSl <= 0) return json(400, { error: 'bad_sl' });

    let spot = null;
    try { spot = (await fetchJSON(`${url.origin}/api/snapshot?symbol=${symbol}`))?.ticker?.price ?? null; } catch (_) {}

    const long = plan.dir === 'LONG';
    const profitWard = long ? newSl > plan.sl : newSl < plan.sl;
    const notCrossed = spot == null || (long ? newSl < spot : newSl > spot);
    if (!profitWard || !notCrossed) {
      return json(422, {
        error: 'sl_rejected',
        message: long
          ? 'SL LONG hanya boleh NAIK (ke arah profit) dan tetap di bawah harga sekarang.'
          : 'SL SHORT hanya boleh TURUN (ke arah profit) dan tetap di atas harga sekarang.',
      });
    }
    plan.sl = newSl;
    await writeState(token, chatId, pinnedId, state);
    await notify(token, chatId, buildPlanMessage('TIGHTEN', symbol, plan, { price: spot }));
    return json(200, { ok: true, plan });
  }

  return json(400, { error: 'bad_request' });
}

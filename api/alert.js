// /api/alert.js
// =============================================================================
//  Plan Monitor + Signal Alert → Telegram · Vercel Edge Function
// =============================================================================
//  Dipanggil cron eksternal (cron-job.org / GitHub Actions / UptimeRobot)
//  tiap 15-30 menit. TANPA AI. Dua tugas per coin:
//
//  1. PEMANTAU RENCANA TERKUNCI (single source of truth):
//     Plan (entry/SL/TP1/TP2) yang tersimpan di state TIDAK PERNAH digeser —
//     cron hanya mengecek harga (ekstrem candle 30m sejak cek terakhir, wick
//     ikut kebaca) lalu menggerakkan status: PENDING → ACTIVE → TP1_HIT →
//     CLOSED_TP2 / CLOSED_SL / CLOSED_BE, atau CLOSED_EXPIRED / CLOSED_INVALID.
//     Satu-satunya perubahan level yang diizinkan: SL → breakeven setelah TP1.
//     TP dan SL tersentuh di jendela yang sama → resolusi konservatif (SL dulu).
//
//  2. PENGUSUL RENCANA BARU (hanya saat TIDAK ada plan):
//     Semua harus setuju — rule signal (hysteresis) LONG/SHORT + kandidat
//     level engine arah itu ada (RR1 ≥ 1.5) + smartMoneyScore ekstrem searah
//     (≥60 LONG / ≤40 SHORT). Level diambil APA ADANYA dari level engine.
//
//  State di pesan ter-pin Telegram (SIGNAL_STATE_V2, lihat _lib/tgstate.js) —
//  dibagi dengan /api/plan sehingga dashboard & Telegram selalu satu angka.
//
//  ENV: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, ALERT_SECRET (wajib),
//       ALERT_SYMBOLS (default "BTC"), DASHBOARD_URL (opsional)
// =============================================================================

export const config = { runtime: 'edge' };

import {
  tg, escTg, fmtUsd, readState, writeState, newPlanId, closePlan,
  planPnlPct, buildPlanMessage, tvCode,
} from './_lib/tgstate.js';

const SNAPSHOT_TIMEOUT = 20_000;
const M30_MS = 30 * 60 * 1000;

async function fetchJSON(fetchUrl, timeout = SNAPSHOT_TIMEOUT) {
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), timeout);
  try {
    const r = await fetch(fetchUrl, { signal: ctrl.signal });
    const d = await r.json().catch(() => null);
    if (!r.ok) throw new Error(`HTTP ${r.status} · ${String(fetchUrl).slice(0, 80)}`);
    return d;
  } finally {
    clearTimeout(tid);
  }
}

const json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json' },
});

// ─────────────────────────────────────────────────────────────────────────────
//  Rule-based signal — LONG / SHORT / WAIT tanpa AI (gerbang proposal)
// ─────────────────────────────────────────────────────────────────────────────
//  Komposit dua sinyal snapshot: trendContext.summary.score (60%) +
//  smartMoneyScore.score (40%), dengan hysteresis ENTER 0.35 / EXIT 0.20
//  supaya tidak bolak-balik saat di perbatasan.

function computeRuleSignal(s, prevDirection) {
  const trendScore = s.trendContext?.summary?.score;   // −6..+6
  const smScore = s.smartMoneyScore?.score;            // 0..100

  let composite = 0, weight = 0;
  if (trendScore != null) { composite += (trendScore / 6) * 0.6; weight += 0.6; }
  if (smScore != null)    { composite += ((smScore - 50) / 50) * 0.4; weight += 0.4; }
  if (weight === 0) return null;
  composite = composite / weight;

  const ENTER = 0.35, EXIT = 0.20;
  let direction;
  if (prevDirection === 'LONG') {
    direction = composite > EXIT ? 'LONG' : composite < -ENTER ? 'SHORT' : 'WAIT';
  } else if (prevDirection === 'SHORT') {
    direction = composite < -EXIT ? 'SHORT' : composite > ENTER ? 'LONG' : 'WAIT';
  } else {
    direction = composite > ENTER ? 'LONG' : composite < -ENTER ? 'SHORT' : 'WAIT';
  }

  const mag = Math.abs(composite);
  return {
    direction,
    composite: +composite.toFixed(3),
    confidence: mag > 0.6 ? 'HIGH' : mag > 0.4 ? 'MEDIUM' : 'LOW',
  };
}

// ─────────────────────────────────────────────────────────────────────────────
//  Ekstrem harga sejak cek terakhir — dari candle 30m (wick antar-run kebaca)
// ─────────────────────────────────────────────────────────────────────────────

function windowExtremes(snap, sinceTs) {
  const m30 = snap.klinesMulti?.m30;
  const spot = snap.ticker?.price;
  if (!m30?.highs?.length) return { hi: spot, lo: spot };
  const n = Math.min(m30.highs.length,
    Math.max(1, Math.ceil((Date.now() - (sinceTs || Date.now())) / M30_MS)));
  const highs = m30.highs.slice(-n);
  const lows = m30.lows.slice(-n);
  return {
    hi: Math.max(...highs, spot ?? -Infinity),
    lo: Math.min(...lows, spot ?? Infinity),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
//  Evaluasi lifecycle plan — MUTASI STATUS SAJA, level tidak pernah digeser
//  (satu pengecualian: SL → breakeven setelah TP1).
//  @returns array of {kind, plan, extra} untuk notifikasi
// ─────────────────────────────────────────────────────────────────────────────

function evaluatePlan(coinState, snap) {
  const plan = coinState.plan;
  if (!plan) return [];
  const events = [];
  const spot = snap.ticker?.price;
  const { hi, lo } = windowExtremes(snap, plan.chk);
  const long = plan.dir === 'LONG';
  const touchedSL  = long ? lo <= plan.sl  : hi >= plan.sl;
  const touchedTP1 = long ? hi >= plan.tp1 : lo <= plan.tp1;
  const touchedTP2 = long ? hi >= plan.tp2 : lo <= plan.tp2;
  const inZone     = long ? lo <= plan.eH  : hi >= plan.eL;
  const bothTouched = touchedSL && (touchedTP1 || touchedTP2);
  const ambiguityNote = bothTouched
    ? 'TP dan SL tersentuh di jendela yang sama — resolusi konservatif: SL didahulukan.' : null;

  if (plan.st === 'PENDING') {
    // Kedaluwarsa dulu (tidak ada posisi, tidak ada PnL)
    if (Date.now() - plan.cAt > (plan.exp ?? 24) * 3600e3) {
      closePlan(coinState, 'CLOSED_EXPIRED', null);
      return [{ kind: 'EXPIRED', plan, extra: { price: spot } }];
    }
    // Tembus SL tanpa sempat notif entry → setup gagal (bukan loss tercatat,
    // karena eksekusi manual belum mungkin terjadi tanpa notif ENTRY)
    if (touchedSL) {
      closePlan(coinState, 'CLOSED_INVALID', null);
      return [{ kind: 'INVALID', plan, extra: { price: spot } }];
    }
    if (inZone) {
      plan.st = 'ACTIVE';
      plan.aAt = Date.now();
      events.push({ kind: 'ENTRY', plan, extra: { price: spot } });
      // JANGAN evaluasi TP/SL di jendela yang sama dengan entry — user baru
      // dapat notif sekarang; run berikutnya yang menilai.
      plan.chk = Date.now();
      return events;
    }
  } else if (plan.st === 'ACTIVE') {
    if (touchedSL) {   // konservatif: SL dicek duluan
      const exit = plan.sl;
      closePlan(coinState, 'CLOSED_SL', exit);
      return [{ kind: 'SL', plan, extra: { price: spot, pnl: planPnlPct(plan, exit), footer: ambiguityNote } }];
    }
    if (touchedTP2) {   // lompatan besar: TP1+TP2 dalam satu jendela
      const exit = plan.tp2;
      closePlan(coinState, 'CLOSED_TP2', exit);
      return [{ kind: 'TP2', plan, extra: { price: spot, pnl: planPnlPct(plan, exit) } }];
    }
    if (touchedTP1) {
      plan.st = 'TP1_HIT';
      const be = +(((plan.eL + plan.eH) / 2).toFixed(6));
      plan.sl = be;   // satu-satunya pergeseran level yang diizinkan
      events.push({ kind: 'TP1', plan, extra: { price: spot, pnl: planPnlPct(plan, plan.tp1) } });
    }
  } else if (plan.st === 'TP1_HIT') {
    const beTouched = long ? lo <= plan.sl : hi >= plan.sl;
    if (beTouched) {   // konservatif: BE dicek duluan
      const exit = plan.sl;
      closePlan(coinState, 'CLOSED_BE', exit);
      return [{ kind: 'BE', plan, extra: { price: spot, pnl: planPnlPct(plan, exit), footer: ambiguityNote } }];
    }
    if (touchedTP2) {
      const exit = plan.tp2;
      closePlan(coinState, 'CLOSED_TP2', exit);
      return [{ kind: 'TP2', plan, extra: { price: spot, pnl: planPnlPct(plan, exit) } }];
    }
  }

  // Invalidasi struktural — NOTIF SAJA (sekali), level tidak diubah otomatis
  if (coinState.plan && !plan.warned) {
    const engine = snap.levelEngine;
    const sms = snap.smartMoneyScore?.score;
    if (engine?.quality === 'OK' && sms != null) {
      const entryMid = (plan.eL + plan.eH) / 2;
      const zoneStillValid = (engine.zones || []).some(z =>
        z.kind === (long ? 'ACC' : 'DIST') && entryMid >= z.lo - engine.atrH4 && entryMid <= z.hi + engine.atrH4);
      const smsFlipped = long ? sms <= 30 : sms >= 70;
      if (!zoneStillValid && smsFlipped) {
        plan.warned = 1;
        events.push({ kind: 'WARN', plan, extra: { price: spot } });
      }
    }
  }

  if (coinState.plan) plan.chk = Date.now();
  return events;
}

// ─────────────────────────────────────────────────────────────────────────────
//  Proposal plan baru — hanya saat tidak ada plan & SEMUA sinyal setuju
// ─────────────────────────────────────────────────────────────────────────────

function proposePlan(sym, snap, sig) {
  if (!sig || sig.direction === 'WAIT') return null;
  const engine = snap.levelEngine;
  if (engine?.quality !== 'OK') return null;
  const long = sig.direction === 'LONG';
  const cand = long ? engine.candidates?.long : engine.candidates?.short;
  if (!cand || cand.rr1 < 1.5) return null;
  const sms = snap.smartMoneyScore?.score;
  if (sms == null || (long ? sms < 60 : sms > 40)) return null;

  return {
    id: newPlanId(sym),
    dir: sig.direction,
    eL: cand.entryLow, eH: cand.entryHigh,
    sl: cand.sl, sl0: cand.sl,
    tp1: cand.tp1, tp2: cand.tp2,
    st: 'PENDING',
    cAt: Date.now(),
    exp: 24,
    chk: Date.now(),
    src: 'cron',
    note: (cand.basis?.[0] || 'level engine').slice(0, 120),
    ...(tvCode(snap?.trendContext?.summary?.verdict) ? { tv: tvCode(snap.trendContext.summary.verdict) } : {}),
  };
}

// ── Pesan perubahan sinyal (hanya dikirim saat TIDAK ada plan aktif) ─────────
function buildSignalMessage({ sym, snap, sig, prev }, dashboardUrl) {
  const icon = sig.direction === 'LONG' ? '🟢' : sig.direction === 'SHORT' ? '🔴' : '⚪';
  const trend = snap.trendContext?.summary;
  const sm = snap.smartMoneyScore;
  const lines = [
    prev
      ? `${icon} <b>${escTg(sym)} — Sinyal berubah: ${escTg(prev)} → ${escTg(sig.direction)}</b> (${escTg(sig.confidence)})`
      : `${icon} <b>${escTg(sym)} — Alert aktif. Sinyal saat ini: ${escTg(sig.direction)}</b> (${escTg(sig.confidence)})`,
    snap.ticker?.price != null ? `Harga: ${fmtUsd(snap.ticker.price)}` : null,
    trend ? `📊 Trend: ${escTg(trend.verdict)} (skor ${trend.score >= 0 ? '+' : ''}${trend.score}/6)` : null,
    sm ? `🐋 Smart money: ${sm.score}/100 ${escTg(sm.direction)}` : null,
    `\nBelum jadi rencana terkunci — rencana dibuat hanya saat sinyal + struktur + smart money SEMUA setuju.`,
    `Dashboard: ${escTg(dashboardUrl)}`,
  ];
  return lines.filter(l => l != null).join('\n');
}

// ─────────────────────────────────────────────────────────────────────────────
//  Handler
// ─────────────────────────────────────────────────────────────────────────────

export default async function handler(request) {
  const t0 = Date.now();
  const url = new URL(request.url);

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  const secret = process.env.ALERT_SECRET;

  if (!token || !chatId) {
    return json(500, {
      error: 'telegram_env_missing',
      message: 'Set TELEGRAM_BOT_TOKEN dan TELEGRAM_CHAT_ID di Vercel env vars.',
    });
  }
  if (!secret || url.searchParams.get('secret') !== secret) {
    return json(401, { error: 'unauthorized', message: 'Query ?secret= tidak cocok dengan ALERT_SECRET.' });
  }

  const symbols = (process.env.ALERT_SYMBOLS || 'BTC')
    .split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
  const dashboardUrl = process.env.DASHBOARD_URL || url.origin;

  // ── 1. Baca state (V2, migrasi otomatis dari V1) ──────────────────────────
  const { state, pinnedId } = await readState(token, chatId);
  const stateBefore = JSON.stringify(state);

  // ── 2. Snapshot per coin (paralel) ─────────────────────────────────────────
  const results = await Promise.allSettled(symbols.map(async (sym) => {
    const snap = await fetchJSON(`${url.origin}/api/snapshot?symbol=${sym}`);
    if (!snap || snap.error) throw new Error(snap?.message || snap?.error || 'snapshot kosong');
    return { sym, snap };
  }));

  const report = [];
  const outbox = [];   // { sym, text, revertTo } — kirim setelah semua evaluasi

  results.forEach((r, i) => {
    const sym = symbols[i];
    if (r.status !== 'fulfilled') {
      report.push({ symbol: sym, error: String(r.reason?.message || r.reason).slice(0, 200) });
      return;   // state coin ini tidak disentuh — coba lagi run berikutnya
    }
    const { snap } = r.value;
    const coinState = state[sym] || (state[sym] = {});
    // Salinan untuk revert kalau notif gagal terkirim — run berikutnya
    // mendeteksi transisi yang sama dan mengirim ulang (pola commit e769ba6).
    const revertTo = JSON.stringify(coinState);

    // 2a. Rule signal (hysteresis pakai arah tersimpan)
    const prev = coinState.sig?.d || null;
    const sig = computeRuleSignal(snap, prev);
    if (sig) coinState.sig = { d: sig.direction, c: sig.composite, ts: Date.now() };

    // 2b. Ada plan → pantau lifecycle (level TIDAK digeser)
    const events = evaluatePlan(coinState, snap);
    for (const ev of events) {
      outbox.push({ sym, revertTo, text: buildPlanMessage(ev.kind, sym, ev.plan, ev.extra) });
    }

    // 2c. Tidak ada plan → usulkan kalau SEMUA setuju; kalau tidak, notif
    //     perubahan sinyal biasa (heads-up, bukan rencana).
    //     events.length === 0 = cool-down: plan yang BARU ditutup run ini
    //     tidak langsung diganti plan baru di napas yang sama.
    if (!coinState.plan && sig && events.length === 0) {
      const proposal = proposePlan(sym, snap, sig);
      if (proposal) {
        coinState.plan = proposal;
        outbox.push({ sym, revertTo, text: buildPlanMessage('NEW', sym, proposal, { price: snap.ticker?.price }) });
      } else if (prev !== sig.direction) {
        outbox.push({ sym, revertTo, text: buildSignalMessage({ sym, snap, sig, prev }, dashboardUrl) });
      }
    }

    report.push({
      symbol: sym,
      signal: sig?.direction ?? null,
      composite: sig?.composite ?? null,
      plan: coinState.plan ? { id: coinState.plan.id, dir: coinState.plan.dir, st: coinState.plan.st } : null,
      events: events.map(e => e.kind),
    });
  });

  // ── 3. Kirim notifikasi; gagal → revert state coin itu supaya run
  //       berikutnya mendeteksi transisi yang sama dan kirim ulang ───────────
  const sendErrors = [];
  const failedSyms = new Set();
  for (const m of outbox) {
    if (failedSyms.has(m.sym)) continue;   // coin sudah di-revert, jangan kirim sebagian
    try {
      await tg(token, 'sendMessage', {
        chat_id: chatId,
        text: m.text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      });
    } catch (e) {
      sendErrors.push({ symbol: m.sym, error: e.message });
      failedSyms.add(m.sym);
      state[m.sym] = JSON.parse(m.revertTo);
      const rep = report.find(x => x.symbol === m.sym);
      if (rep) rep.reverted = true;
    }
  }

  // ── 4. Simpan state (hanya jika berubah) ───────────────────────────────────
  let stateSaved = false;
  if (JSON.stringify(state) !== stateBefore) {
    try {
      await writeState(token, chatId, pinnedId, state);
      stateSaved = true;
    } catch (e) {
      sendErrors.push({ state: e.message });
    }
  } else {
    stateSaved = true;   // tidak ada yang perlu disimpan
  }

  return json(200, {
    ok: sendErrors.length === 0,
    symbols: report,
    notificationsSent: outbox.length - sendErrors.filter(e => e.symbol).length,
    stateSaved,
    ...(sendErrors.length ? { sendErrors } : {}),
    ms: Date.now() - t0,
  });
}

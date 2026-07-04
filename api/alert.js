// /api/alert.js
// =============================================================================
//  Signal Alert → Telegram · Vercel Edge Function
// =============================================================================
//  Dipanggil cron eksternal (cron-job.org / GitHub Actions / UptimeRobot)
//  tiap 15-30 menit. TANPA AI — sinyal dihitung rule-based dari snapshot
//  yang sudah punya sinyal komposit (trendContext + smartMoneyScore +
//  marketRegime). Notifikasi Telegram HANYA dikirim saat sinyal BERUBAH
//  (mis. WAIT→LONG). User menindaklanjuti dengan analisis Gemini di
//  dashboard seperti biasa (BYOK tetap di browser, tidak ada key AI di sini).
//
//  State "sinyal terakhir" disimpan TANPA database (sistem tetap stateless
//  di sisi kita): pesan ter-pin di chat Telegram dipakai sebagai penyimpan
//  state, di-edit setiap kali sinyal berubah.
//
//  ENV (Vercel → Settings → Environment Variables):
//    TELEGRAM_BOT_TOKEN  wajib   — token bot dari @BotFather
//    TELEGRAM_CHAT_ID    wajib   — chat id tujuan (lihat README)
//    ALERT_SECRET        wajib   — string acak; cron memanggil ?secret=<ini>
//    ALERT_SYMBOLS       opsional — default "BTC" (contoh: "BTC,ETH,SOL")
//    DASHBOARD_URL       opsional — link dashboard di pesan (default: origin)
// =============================================================================

export const config = { runtime: 'edge' };

const STATE_MARKER = 'SIGNAL_STATE_V1';
const TG_BASE = 'https://api.telegram.org';
const SNAPSHOT_TIMEOUT = 20_000;

// ─────────────────────────────────────────────────────────────────────────────
//  Helpers
// ─────────────────────────────────────────────────────────────────────────────

async function fetchJSON(fetchUrl, timeout = SNAPSHOT_TIMEOUT, init = {}) {
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), timeout);
  try {
    const r = await fetch(fetchUrl, { ...init, signal: ctrl.signal });
    const d = await r.json().catch(() => null);
    if (!r.ok) throw new Error(`HTTP ${r.status} · ${String(fetchUrl).slice(0, 80)}`);
    return d;
  } finally {
    clearTimeout(tid);
  }
}

/** Telegram Bot API call — throw kalau ok:false supaya error kelihatan di log cron */
async function tg(token, method, payload) {
  const d = await fetchJSON(`${TG_BASE}/bot${token}/${method}`, 10_000, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  }).catch(e => ({ ok: false, description: e.message }));
  if (!d?.ok) throw new Error(`Telegram ${method}: ${d?.description || 'unknown error'}`);
  return d.result;
}

/** Escape untuk parse_mode HTML Telegram */
function escTg(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Format USD desimal adaptif — sama dengan fmt.usd di app.js (XRP jangan tampil "$1") */
function fmtUsd(n) {
  const v = Number(n);
  const a = Math.abs(v);
  const digits = a >= 1000 ? 0 : a >= 10 ? 2 : a >= 0.01 ? 4 : 6;
  return '$' + v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

const json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json' },
});

// ─────────────────────────────────────────────────────────────────────────────
//  Rule-based signal — LONG / SHORT / WAIT tanpa AI
// ─────────────────────────────────────────────────────────────────────────────
//  Komposit dua sinyal yang sudah dihitung snapshot.js:
//    • trendContext.summary.score (−6..+6) — struktur trend M30/H1/H4/D1 (bobot 60%)
//    • smartMoneyScore.score (0..100)      — flow bandarmologi CVD/LS/OI/ETF (bobot 40%)
//  Hysteresis: threshold masuk posisi (0.35) lebih tinggi dari threshold
//  keluar (0.20) supaya sinyal tidak bolak-balik tiap run saat di perbatasan.

function computeRuleSignal(s, prevDirection) {
  const trendScore = s.trendContext?.summary?.score;   // −6..+6
  const smScore = s.smartMoneyScore?.score;            // 0..100

  let composite = 0, weight = 0;
  if (trendScore != null) { composite += (trendScore / 6) * 0.6; weight += 0.6; }
  if (smScore != null)    { composite += ((smScore - 50) / 50) * 0.4; weight += 0.4; }
  if (weight === 0) return null;
  composite = composite / weight;   // normalisasi kalau salah satu komponen absen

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
//  Pesan notifikasi (HTML)
// ─────────────────────────────────────────────────────────────────────────────

function buildMessage({ sym, snap, sig, prev }, dashboardUrl) {
  const icon = sig.direction === 'LONG' ? '🟢' : sig.direction === 'SHORT' ? '🔴' : '⚪';
  const price = snap.ticker?.price;
  const chg = snap.ticker?.change24h;
  const trend = snap.trendContext?.summary;
  const sm = snap.smartMoneyScore;
  const regime = snap.marketRegime;
  const funding = snap.funding?.fundingRate;
  const fg = snap.fearGreed;
  const cascade = snap.cascadeProbability;

  const lines = [
    prev
      ? `${icon} <b>${escTg(sym)} — Sinyal berubah: ${escTg(prev)} → ${escTg(sig.direction)}</b> (${escTg(sig.confidence)})`
      : `${icon} <b>${escTg(sym)} — Alert aktif. Sinyal saat ini: ${escTg(sig.direction)}</b> (${escTg(sig.confidence)})`,
    price != null
      ? `Harga: ${fmtUsd(price)}`
        + (chg != null ? ` (${chg >= 0 ? '+' : ''}${Number(chg).toFixed(2)}% 24h)` : '')
      : null,
    '',
    trend ? `📊 Trend: ${escTg(trend.verdict)} (skor ${trend.score >= 0 ? '+' : ''}${trend.score}/6)` : null,
    sm ? `🐋 Smart money: ${sm.score}/100 ${escTg(sm.direction)} (${escTg(sm.conviction)})` : null,
    regime ? `⚙️ Regime: ${escTg(regime.label)} (health ${regime.healthScore}/100)` : null,
    funding != null ? `💰 Funding: ${Number(funding).toFixed(4)}%` + (fg ? ` · F&amp;G: ${fg.value} (${escTg(fg.label)})` : '') : null,
    cascade ? `⚠️ Risiko cascade: ${escTg(cascade.riskLevel)} (${cascade.probability}%)` : null,
    regime?.note ? `\n<i>${escTg(regime.note)}</i>` : null,
    '',
    `Tindak lanjuti dengan analisis AI di dashboard:\n${escTg(dashboardUrl)}`,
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

  // ── 1. Baca state sinyal terakhir dari pesan ter-pin di chat ──────────────
  let state = {}, pinnedId = null;
  try {
    const chat = await tg(token, 'getChat', { chat_id: chatId });
    const pin = chat.pinned_message;
    if (pin?.text?.startsWith(STATE_MARKER)) {
      pinnedId = pin.message_id;
      state = JSON.parse(pin.text.slice(STATE_MARKER.length).trim() || '{}');
    }
  } catch (_) { /* chat belum ada pin / getChat gagal → mulai fresh */ }

  // ── 2. Snapshot + rule signal per coin (paralel) ──────────────────────────
  const results = await Promise.allSettled(symbols.map(async (sym) => {
    const snap = await fetchJSON(`${url.origin}/api/snapshot?symbol=${sym}`);
    if (!snap || snap.error) throw new Error(snap?.message || snap?.error || 'snapshot kosong');
    const prev = state[sym]?.d || null;
    const sig = computeRuleSignal(snap, prev);
    if (!sig) throw new Error('data trend/smart-money tidak cukup untuk sinyal');
    return { sym, snap, sig, prev };
  }));

  const newState = { ...state };
  const changes = [];
  const report = [];

  results.forEach((r, i) => {
    const sym = symbols[i];
    if (r.status !== 'fulfilled') {
      report.push({ symbol: sym, error: String(r.reason?.message || r.reason).slice(0, 200) });
      return;   // state coin ini tidak disentuh — coba lagi di run berikutnya
    }
    const { sig, prev } = r.value;
    newState[sym] = { d: sig.direction, c: sig.composite, ts: Date.now() };
    const changed = prev !== sig.direction;
    if (changed) changes.push(r.value);
    report.push({ symbol: sym, signal: sig.direction, composite: sig.composite, prev, notified: changed });
  });

  // ── 3. Kirim notifikasi untuk tiap perubahan sinyal ───────────────────────
  const sendErrors = [];
  for (const c of changes) {
    try {
      await tg(token, 'sendMessage', {
        chat_id: chatId,
        text: buildMessage(c, dashboardUrl),
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      });
    } catch (e) {
      sendErrors.push({ symbol: c.sym, error: e.message });
      // Notif gagal terkirim → kembalikan state coin ini ke nilai lama supaya
      // run berikutnya mendeteksi perubahan yang sama dan mencoba kirim ulang.
      // Tanpa ini, state baru tersimpan dan notifikasi hilang permanen.
      if (state[c.sym]) newState[c.sym] = state[c.sym];
      else delete newState[c.sym];
      const rep = report.find(x => x.symbol === c.sym);
      if (rep) rep.notified = false;
    }
  }

  // ── 4. Simpan state ke pesan ter-pin (hanya jika berubah) ─────────────────
  let stateSaved = false;
  if (JSON.stringify(newState) !== JSON.stringify(state)) {
    const stateText = `${STATE_MARKER}\n${JSON.stringify(newState)}`;
    try {
      if (pinnedId) {
        await tg(token, 'editMessageText', { chat_id: chatId, message_id: pinnedId, text: stateText });
      } else {
        const m = await tg(token, 'sendMessage', { chat_id: chatId, text: stateText, disable_notification: true });
        // Pin bisa gagal di group kalau bot bukan admin — state tetap terkirim,
        // tapi run berikutnya tidak menemukannya → notif "Alert aktif" terulang.
        // Solusi: jadikan bot admin dengan izin pin (lihat README).
        await tg(token, 'pinChatMessage', { chat_id: chatId, message_id: m.message_id, disable_notification: true });
      }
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
    notificationsSent: changes.length - sendErrors.filter(e => e.symbol).length,
    stateSaved,
    ...(sendErrors.length ? { sendErrors } : {}),
    ms: Date.now() - t0,
  });
}

// /api/_lib/levels.js
// =============================================================================
//  LEVEL ENGINE — zona akumulasi/distribusi + kandidat entry/SL/TP deterministik
// =============================================================================
//  Kenapa ada: level trading TIDAK BOLEH dikarang LLM. Engine ini menghitung
//  struktur dari volume profile 4H (100 candle ≈ 17 hari) + delta taker-buy,
//  lalu menurunkan kandidat entry/SL/TP yang STABIL antar-run (tepi zona
//  dikuantisasi ke grid 0.25×ATR agar tidak goyang tiap 15 menit).
//  AI hanya memilih arah dan boleh menggeser maks ±0.25×ATR dari kandidat.
//
//  File di api/_lib/ tidak diekspos sebagai endpoint oleh Vercel (underscore).
// =============================================================================

const BINS = 24;
const HVN_FACTOR = 1.3;          // bin ≥ 1.3× rata-rata = High Volume Node
const GRID_ATR = 0.25;           // kuantisasi tepi zona: grid 0.25×ATR(4H)
const MIN_RR1 = 1.5;
const MIN_RR2 = 2.5;

/** Desimal adaptif berdasarkan skala harga — konsisten dengan fmt.usd di app.js */
export function priceDecimals(ref) {
  const a = Math.abs(Number(ref) || 0);
  return a >= 1000 ? 0 : a >= 10 ? 2 : a >= 0.01 ? 4 : 6;
}

/** Bulatkan harga ke desimal adaptif (ref = skala acuan, biasanya spot) */
export function roundPrice(v, ref) {
  const d = priceDecimals(ref ?? v);
  return +Number(v).toFixed(d);
}

// ─────────────────────────────────────────────────────────────────────────────
//  Volume profile 4H → zona ACC/DIST
// ─────────────────────────────────────────────────────────────────────────────

function buildZones(h4, spot, atrH4) {
  const n = h4.closes.length;
  const rangeLo = Math.min(...h4.lows);
  const rangeHi = Math.max(...h4.highs);
  const width = (rangeHi - rangeLo) / BINS;
  if (!(width > 0)) return { zones: [], poc: null };

  const vol = new Array(BINS).fill(0);
  const delta = new Array(BINS).fill(0);
  for (let i = 0; i < n; i++) {
    const cLo = h4.lows[i], cHi = h4.highs[i];
    const v = h4.volumes[i] || 0;
    const d = h4.takerBuy ? (2 * h4.takerBuy[i] - v) : 0;   // delta = buy − sell
    const span = Math.max(cHi - cLo, width * 1e-6);
    const b0 = Math.min(BINS - 1, Math.max(0, Math.floor((cLo - rangeLo) / width)));
    const b1 = Math.min(BINS - 1, Math.max(0, Math.floor((cHi - rangeLo) / width)));
    for (let b = b0; b <= b1; b++) {
      const binLo = rangeLo + b * width, binHi = binLo + width;
      const frac = Math.max(0, Math.min(binHi, cHi) - Math.max(binLo, cLo)) / span;
      vol[b] += v * frac;
      delta[b] += d * frac;
    }
  }

  const totalVol = vol.reduce((a, b) => a + b, 0);
  const mean = totalVol / BINS;
  const pocBin = vol.indexOf(Math.max(...vol));
  const poc = rangeLo + (pocBin + 0.5) * width;

  // HVN bins bersebelahan digabung jadi zona
  const grid = GRID_ATR * atrH4;
  const q = x => Math.round(x / grid) * grid;   // kuantisasi stabilitas
  const zones = [];
  let cur = null;
  for (let b = 0; b < BINS; b++) {
    if (vol[b] >= HVN_FACTOR * mean) {
      const binLo = rangeLo + b * width, binHi = binLo + width;
      if (cur) { cur.hi = binHi; cur.vol += vol[b]; cur.delta += delta[b]; }
      else cur = { lo: binLo, hi: binHi, vol: vol[b], delta: delta[b] };
    } else if (cur) { zones.push(cur); cur = null; }
  }
  if (cur) zones.push(cur);

  return {
    poc: roundPrice(q(poc), spot),
    zones: zones.map(z => ({
      lo: roundPrice(q(z.lo), spot),
      hi: roundPrice(q(z.hi), spot),
      kind: z.delta >= 0 ? 'ACC' : 'DIST',
      pos: z.hi < spot ? 'BELOW' : z.lo > spot ? 'ABOVE' : 'AT_PRICE',
      volPct: totalVol > 0 ? +((z.vol / totalVol) * 100).toFixed(1) : 0,
      deltaPct: z.vol > 0 ? +((z.delta / z.vol) * 100).toFixed(1) : 0,
    })).filter(z => z.hi > z.lo),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
//  Kandidat LONG/SHORT dari zona
// ─────────────────────────────────────────────────────────────────────────────

function buildCandidate(dir, ctx) {
  const { zones, spot, atrH4, swing, high24h, low24h, d1High, d1Low, trendVerdict } = ctx;
  const long = dir === 'LONG';
  const reach = Math.max(1.5 * atrH4, 0.025 * spot);   // jarak maksimal entry dari spot
  const rp = v => roundPrice(v, spot);

  // Trend gate: tolak entry counter-trend di downtrend/uptrend kuat — zona
  // ber-volume tinggi di tengah trend besar yang belum selesai sering adalah
  // redistribution/markdown re-test, bukan akumulasi sungguhan (metodologi
  // Wyckoff: butuh Spring/SOS dulu, bukan sekadar volume+delta positif).
  const blockedByTrend = long
    ? trendVerdict === 'STRONG_DOWNTREND'
    : trendVerdict === 'STRONG_UPTREND';
  if (blockedByTrend) {
    return { candidate: null, reason: long
      ? 'trend H4/D1 STRONG_DOWNTREND — entry akumulasi diblokir (kemungkinan redistribution/markdown re-test, bukan akumulasi sungguhan)'
      : 'trend H4/D1 STRONG_UPTREND — entry distribusi diblokir (kemungkinan re-accumulation, bukan distribusi sungguhan)' };
  }

  // Zona entry: akumulasi (LONG) / distribusi (SHORT) terdekat dalam jangkauan
  const entryZones = zones.filter(z =>
    z.kind === (long ? 'ACC' : 'DIST') &&
    (z.pos === 'AT_PRICE' || (long ? z.pos === 'BELOW' && spot - z.hi <= reach
                                   : z.pos === 'ABOVE' && z.lo - spot <= reach)));
  if (!entryZones.length) {
    return { candidate: null, reason: long
      ? 'tidak ada zona akumulasi dalam jangkauan di bawah harga'
      : 'tidak ada zona distribusi dalam jangkauan di atas harga' };
  }
  // Terdekat ke spot
  const zone = entryZones.sort((a, b) => long ? b.hi - a.hi : a.lo - b.lo)[0];

  const entryLow  = long ? zone.lo : Math.max(zone.lo, spot);
  const entryHigh = long ? Math.min(zone.hi, spot) : zone.hi;
  if (!(entryHigh > entryLow)) return { candidate: null, reason: 'zona entry degenerate' };
  const entryMid = (entryLow + entryHigh) / 2;

  // SL: 1×ATR di luar zona, clamp jarak dari entryMid ∈ [1×, 6×] ATR
  let sl = long ? zone.lo - atrH4 : zone.hi + atrH4;
  const slDist = Math.abs(entryMid - sl);
  if (slDist < 1 * atrH4) sl = long ? entryMid - atrH4 : entryMid + atrH4;
  if (slDist > 6 * atrH4) sl = long ? entryMid - 6 * atrH4 : entryMid + 6 * atrH4;
  const risk = Math.abs(entryMid - sl);

  // Struktur lawan untuk TP: zona lawan + swing + high/low 24h + range D1
  const oppEdges = zones
    .filter(z => z.kind === (long ? 'DIST' : 'ACC'))
    .map(z => long ? z.lo : z.hi);
  const structures = [
    ...oppEdges,
    long ? swing?.nearestResistance : swing?.nearestSupport,
    long ? high24h : low24h,
    long ? d1High : d1Low,
  ].filter(v => v != null && (long ? v > entryHigh + 0.25 * atrH4 : v < entryLow - 0.25 * atrH4))
   .sort((a, b) => long ? a - b : b - a);

  const rr = tp => Math.abs(tp - entryMid) / risk;
  const capped = (mult) => long ? entryMid + mult * risk : entryMid - mult * risk;

  // TP1: struktur terdekat dengan RR ≥ 1.5 (lewati yang terlalu dekat);
  // fallback murni RR kalau tak ada struktur layak. Cap 8×ATR dari entryMid.
  let tp1 = structures.find(s => rr(s) >= MIN_RR1 && Math.abs(s - entryMid) <= 8 * atrH4);
  if (tp1 == null) tp1 = capped(MIN_RR1);
  // TP2: struktur berikutnya setelah TP1 dengan RR ≥ 2.5, cap 12×ATR
  let tp2 = structures.find(s => (long ? s > tp1 : s < tp1) && rr(s) >= MIN_RR2 && Math.abs(s - entryMid) <= 12 * atrH4);
  if (tp2 == null) tp2 = capped(MIN_RR2);
  if (long ? tp2 <= tp1 : tp2 >= tp1) tp2 = long ? tp1 + risk : tp1 - risk;

  return {
    candidate: {
      entryLow: rp(entryLow), entryHigh: rp(entryHigh),
      sl: rp(sl), tp1: rp(tp1), tp2: rp(tp2),
      rr1: +rr(tp1).toFixed(2), rr2: +rr(tp2).toFixed(2),
      basis: [
        `entry = zona ${long ? 'akumulasi' : 'distribusi'} 4H ${zone.lo}–${zone.hi} (vol ${zone.volPct}%, delta ${zone.deltaPct >= 0 ? '+' : ''}${zone.deltaPct}%)`,
        `SL = 1×ATR(4H) di ${long ? 'bawah' : 'atas'} zona`,
        `TP di struktur lawan terdekat (zona ${long ? 'distribusi' : 'akumulasi'} / swing / range)`,
      ],
    },
    reason: null,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
//  Entry point — dipanggil snapshot.js SEBELUM klinesMulti di-trim
// ─────────────────────────────────────────────────────────────────────────────

export function computeLevelEngine(km, snapshot) {
  const h4 = km?.h4;
  const spot = snapshot?.ticker?.price;
  const atrH4 = snapshot?.advanced?.h4?.atr;
  if (!h4?.closes?.length || h4.closes.length < 40 || !spot || !atrH4) {
    return { quality: 'INSUFFICIENT', reason: 'butuh ≥40 candle 4H + spot + ATR', computedAt: Date.now() };
  }

  const { zones, poc } = buildZones(h4, spot, atrH4);
  const trendVerdict = snapshot?.trendContext?.summary?.verdict ?? null;
  const ctx = {
    zones, spot, atrH4, trendVerdict,
    swing: snapshot.advanced?.h4?.swing,
    high24h: snapshot.ticker?.high24h,
    low24h: snapshot.ticker?.low24h,
    d1High: km.d1?.highs?.length ? Math.max(...km.d1.highs) : null,
    d1Low:  km.d1?.lows?.length  ? Math.min(...km.d1.lows)  : null,
  };
  const long = buildCandidate('LONG', ctx);
  const short = buildCandidate('SHORT', ctx);

  return {
    computedAt: Date.now(),
    spot,
    atrH4: roundPrice(atrH4, atrH4),
    vwapH4: snapshot.advanced?.h4?.vwap != null ? roundPrice(snapshot.advanced.h4.vwap, spot) : null,
    poc,
    trendVerdict,
    zones,
    candidates: {
      long: long.candidate,
      short: short.candidate,
      ...(long.reason ? { longReason: long.reason } : {}),
      ...(short.reason ? { shortReason: short.reason } : {}),
    },
    smartMoneyRead: {
      cvdSignal: snapshot.cvd?.signal ?? null,
      oiChange24h: snapshot.openInterest?.change24h != null ? +snapshot.openInterest.change24h.toFixed(2) : null,
      takerRatio: snapshot.takerVolume?.current != null ? +snapshot.takerVolume.current.toFixed(3) : null,
      smsScore: snapshot.smartMoneyScore?.score ?? null,
    },
    quality: 'OK',
  };
}

// ─────────────────────────────────────────────────────────────────────────────
//  Validator level bersama — dipakai server (/api/plan) sebagai penjaga gerbang.
//  app.js memakai salinan logika yang sama (browser tidak bisa impor modul ini).
// ─────────────────────────────────────────────────────────────────────────────

/**
 * @param {{dir:'LONG'|'SHORT', entryLow:number, entryHigh:number, sl:number, tp1:number, tp2:number}} p
 * @param {object} engine  snapshot.levelEngine
 * @param {number} spot    harga live
 * @returns {{ok:boolean, violations:string[], snapped:object|null}} snapped = level
 *   yang sudah di-snap ke kandidat engine (jarak 0.25–0.5×ATR) — pakai ini kalau ok.
 */
export function validateTradeLevels(p, engine, spot) {
  const violations = [];
  const atr = engine?.atrH4;
  if (!atr || !spot) return { ok: false, violations: ['engine/spot tidak tersedia'], snapped: null };
  const long = p.dir === 'LONG';
  const { entryLow, entryHigh, sl, tp1, tp2 } = p;
  const nums = [entryLow, entryHigh, sl, tp1, tp2];
  if (nums.some(v => typeof v !== 'number' || !isFinite(v) || v <= 0)) {
    return { ok: false, violations: ['level bukan angka valid'], snapped: null };
  }

  // Urutan
  const ordered = long
    ? sl < entryLow && entryLow <= entryHigh && entryHigh < tp1 && tp1 < tp2
    : sl > entryHigh && entryHigh >= entryLow && entryLow > tp1 && tp1 > tp2;
  if (!ordered) violations.push(`urutan level salah untuk ${p.dir} (harus ${long ? 'SL<entry<TP1<TP2' : 'SL>entry>TP1>TP2'})`);

  const entryMid = (entryLow + entryHigh) / 2;
  const reach = Math.max(1.5 * atr, 0.025 * spot);
  if (Math.abs(entryMid - spot) > reach) violations.push(`entry terlalu jauh dari harga sekarang (maks ${roundPrice(reach, spot)})`);
  if (entryHigh - entryLow > 2 * atr) violations.push('zona entry terlalu lebar (maks 2×ATR)');
  const slDist = Math.abs(entryMid - sl);
  if (slDist < 1 * atr || slDist > 6 * atr) violations.push('jarak SL harus 1×–6× ATR dari tengah entry');
  if (Math.abs(tp1 - entryMid) > 8 * atr) violations.push('TP1 terlalu jauh (maks 8×ATR)');
  if (Math.abs(tp2 - entryMid) > 12 * atr) violations.push('TP2 terlalu jauh (maks 12×ATR)');

  // Jangkar ke kandidat engine: ≤0.25×ATR terima; 0.25–0.5×ATR snap; >0.5×ATR pelanggaran
  let snapped = null;
  const cand = long ? engine.candidates?.long : engine.candidates?.short;
  if (cand) {
    snapped = { ...p };
    const pairs = [['entryLow', cand.entryLow], ['entryHigh', cand.entryHigh], ['sl', cand.sl], ['tp1', cand.tp1], ['tp2', cand.tp2]];
    for (const [k, cv] of pairs) {
      const dist = Math.abs(p[k] - cv);
      if (dist > 0.5 * atr) violations.push(`${k} menyimpang >0.5×ATR dari kandidat engine (${roundPrice(cv, spot)})`);
      else if (dist > 0.25 * atr) snapped[k] = cv;   // snap ke kandidat
    }
  } else {
    violations.push(`engine tidak punya kandidat ${p.dir} (${(long ? engine.candidates?.longReason : engine.candidates?.shortReason) || 'struktur tidak mendukung'})`);
  }

  return { ok: violations.length === 0, violations, snapped: violations.length === 0 ? snapped : null };
}

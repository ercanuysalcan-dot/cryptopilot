/* CryptoPilot - hesaplama çekirdeği (arayüzden bağımsız, test edilebilir) */
(function (root) {
  'use strict';

  const DEFAULT_COINS = [
    { sym: 'BTC', cg: 'bitcoin', name: 'Bitcoin', color: '#F7931A' },
    { sym: 'ETH', cg: 'ethereum', name: 'Ethereum', color: '#8C8CF7' },
    { sym: 'SOL', cg: 'solana', name: 'Solana', color: '#14F195' },
    { sym: 'LINK', cg: 'chainlink', name: 'Chainlink', color: '#2A5ADA' },
    { sym: 'AAVE', cg: 'aave', name: 'Aave', color: '#B6509E' },
    { sym: 'AVAX', cg: 'avalanche-2', name: 'Avalanche', color: '#E84142' },
    { sym: 'SUI', cg: 'sui', name: 'Sui', color: '#4DA2FF' },
    { sym: 'XRP', cg: 'ripple', name: 'XRP', color: '#8FA3B8' },
    { sym: 'EIGEN', cg: 'eigenlayer', name: 'EigenLayer', color: '#7B61FF' },
    { sym: 'HNT', cg: 'helium', name: 'Helium', color: '#474DFF' },
    { sym: 'NEAR', cg: 'near', name: 'NEAR Protocol', color: '#00C08B' },
    { sym: 'ONDO', cg: 'ondo-finance', name: 'Ondo', color: '#2F6BFF' },
    { sym: 'HYPE', cg: 'hyperliquid', name: 'Hyperliquid', color: '#3ED6B5' }
  ];
  /* Bilinen kilit açılımları (kaynak: DefiLlama, Tokenomist; Aralık 2026) */
  const DEFAULT_UNLOCKS = {
    ONDO: [{ date: '2027-01-17', desc: '1,71 milyar ONDO (~dolaşımın %35\'i) — ekosistem, geliştirme, özel satış. Kaynak: DefiLlama' }],
    HYPE: [{ date: '2027-01-06', desc: 'Aylık ekip dağıtımı (her ayın 6\'sı, 2027 boyunca sürüyor)' }]
  };

  const EPS = 1e-12;

  function ym(d) { return String(d).slice(0, 7); }
  function addMonths(ymStr, n) {
    const [y, m] = ymStr.split('-').map(Number);
    const t = y * 12 + (m - 1) + n;
    return Math.floor(t / 12) + '-' + String((t % 12) + 1).padStart(2, '0');
  }
  function monthIndex(startYm, ymStr) {
    const [y1, m1] = startYm.split('-').map(Number);
    const [y2, m2] = ymStr.split('-').map(Number);
    return (y2 * 12 + m2) - (y1 * 12 + m1);
  }

  function defaultState(today) {
    const now = today || new Date();
    const start = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
    return {
      version: 1,
      settings: {
        startCapital: 10000, monthly: 3000, months: 60, startMonth: start,
        bigMovePct: 10, concentrationPct: 40, reminderDay: 1, cgKey: '',
        allocation: { ETH: 1350, SOL: 450, LINK: 360, AAVE: 240, AVAX: 150, SUI: 150, CASH: 300 }
      },
      coins: DEFAULT_COINS.map(c => Object.assign({}, c)),
      txs: [], contributions: [], alerts: [], riskNotes: seedNotes({}, Object.keys(DEFAULT_UNLOCKS)), snapshots: [],
      prices: { ts: 0, data: {} }, seenNotices: {}
    };
  }

  function seedNotes(notes, syms) {
    for (const s of syms) if (DEFAULT_UNLOCKS[s]) { const n = notes[s] = notes[s] || {}; n.unlocks = n.unlocks || []; for (const u of DEFAULT_UNLOCKS[s]) if (!n.unlocks.some(x => x.date === u.date)) n.unlocks.push(Object.assign({}, u)); }
    return notes;
  }
  function sortTxs(txs) {
    return txs.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.seq || 0) - (b.seq || 0)));
  }

  /* Ağırlıklı ortalama maliyet. Alış komisyonu maliyete eklenir,
     satış komisyonu satış gelirinden düşülür. */
  function computeHoldings(txs, coins) {
    const h = {};
    (coins || DEFAULT_COINS).forEach(c => { h[c.sym] = blank(); });
    const errors = [];
    for (const t of sortTxs(txs)) {
      const p = h[t.coin] || (h[t.coin] = blank());
      const q = +t.qty, total = +t.total, fee = +t.fee || 0;
      if (t.type === 'buy') {
        p.qty += q; p.cost += total + fee;
        p.buyQty += q; p.buyCost += total + fee; p.fees += fee;
      } else {
        if (q > p.qty + 1e-9) {
          errors.push({ id: t.id, coin: t.coin, msg: t.date + ' tarihli satışta elde ' + fmtNum(p.qty) + ' ' + t.coin + ' vardı, ' + fmtNum(q) + ' satılmak istendi.' });
        }
        const sellQ = Math.min(q, p.qty);
        const avg = p.qty > EPS ? p.cost / p.qty : 0;
        const costOut = avg * sellQ;
        const net = total - fee;
        const realized = net - costOut;
        p.realized += realized; p.cost -= costOut; p.qty -= sellQ;
        p.sellQty += q; p.proceeds += net; p.fees += fee;
        if (p.qty < 1e-10) { p.qty = 0; p.cost = 0; }
        t._realized = realized;
      }
    }
    for (const k in h) h[k].avg = h[k].qty > EPS ? h[k].cost / h[k].qty : 0;
    return { holdings: h, errors };
  }
  function blank() { return { qty: 0, cost: 0, avg: 0, realized: 0, buyQty: 0, buyCost: 0, sellQty: 0, proceeds: 0, fees: 0 }; }

  function totalInvested(contribs) { return contribs.reduce((s, c) => s + (+c.amount || 0), 0); }

  function cashReserve(state) {
    let cash = totalInvested(state.contributions);
    for (const t of state.txs) {
      const fee = +t.fee || 0;
      if (t.type === 'buy') cash -= (+t.total + fee); else cash += (+t.total - fee);
    }
    return cash;
  }

  function priceOf(state, sym, cur) {
    const coin = state.coins.find(c => c.sym === sym);
    const d = coin && state.prices.data[coin.cg];
    if (!d) return null;
    return cur === 'usd' ? d.usd : d.try;
  }

  function summary(state) {
    const { holdings, errors } = computeHoldings(state.txs, state.coins);
    let coinValue = 0, costBasis = 0, realized = 0, missingPrice = [];
    const rows = state.coins.map(c => {
      const p = holdings[c.sym];
      const price = priceOf(state, c.sym, 'try');
      const value = price != null ? p.qty * price : null;
      if (value != null) coinValue += value; else if (p.qty > 0) missingPrice.push(c.sym);
      costBasis += p.cost; realized += p.realized;
      const unreal = value != null ? value - p.cost : null;
      return Object.assign({ sym: c.sym, name: c.name, color: c.color, price, value, unreal,
        pct: unreal != null && p.cost > 0 ? unreal / p.cost * 100 : null }, p);
    });
    const cash = cashReserve(state);
    const invested = totalInvested(state.contributions);
    const priorSum = totalInvested(state.contributions.filter(x => x.kind === 'prior' || x.kind === 'extra'));
    const planInvested = invested - priorSum; // plan dışı önceki yatırımlar hedefe sayılmaz
    const total = coinValue + cash;
    const s = state.settings;
    const target = s.startCapital + s.monthly * s.months;
    rows.forEach(r => { r.weight = total > 0 && r.value != null ? r.value / total * 100 : 0; });
    return {
      rows, errors, cash, invested, coinValue, costBasis, realized, total,
      unrealized: coinValue - rows.reduce((a, r) => a + (r.value != null ? r.cost : 0), 0),
      pnl: total - invested, pnlPct: invested > 0 ? (total - invested) / invested * 100 : 0,
      target, progress: target > 0 ? planInvested / target * 100 : 0, missingPrice, priorSum, planInvested
    };
  }

  /* 60 aylık plan tablosu. Başlangıç sermayesi ayrı satırdır (kind:'initial'). */
  function plan(state, todayYm) {
    const s = state.settings;
    const months = [];
    let cum = 0, cumTarget = 0;
    const initial = state.contributions.filter(c => c.kind === 'initial');
    const initialSum = totalInvested(initial);
    cum += initialSum; cumTarget += s.startCapital;
    for (let i = 0; i < s.months; i++) {
      const m = addMonths(s.startMonth, i);
      const recs = state.contributions.filter(c => c.kind !== 'initial' && c.month === m);
      const amount = totalInvested(recs);
      const skipped = recs.some(r => r.skipped);
      cum += amount; cumTarget += s.monthly;
      let status;
      if (amount >= s.monthly - 0.005) status = 'tam';
      else if (amount > 0) status = 'eksik';
      else if (skipped) status = 'yapilmadi';
      else if (todayYm && m < todayYm) status = 'kayitsiz';
      else if (todayYm && m === todayYm) status = 'bu-ay';
      else status = 'gelecek';
      months.push({ i: i + 1, month: m, target: s.monthly, amount, status, cum, cumTarget, notes: recs.map(r => r.note).filter(Boolean).join('; ') });
    }
    const years = [];
    for (let y = 0; y < Math.ceil(s.months / 12); y++) {
      const slice = months.slice(y * 12, y * 12 + 12);
      years.push({ year: y + 1, from: slice[0].month, to: slice[slice.length - 1].month,
        amount: slice.reduce((a, b) => a + b.amount, 0), target: slice.length * s.monthly });
    }
    return { months, years, initialSum };
  }

  /* Aylık dağılım planı: bu ay coin başına hedef / alınan / kalan */
  function allocationStatus(state, ymStr) {
    const al = state.settings.allocation || {};
    const bought = {}, extra = {};
    const extraIds = new Set(state.contributions.filter(x => x.kind === 'extra' && x.linkTx).map(x => x.linkTx));
    for (const t of state.txs) if (t.type === 'buy' && ym(t.date) === ymStr) {
      const box = extraIds.has(t.id) ? extra : bought; // ek parayla yapılan alımlar plana sayılmaz
      box[t.coin] = (box[t.coin] || 0) + (+t.total) + (+t.fee || 0);
    }
    const rows = Object.keys(al).filter(k => k !== 'CASH' && al[k] > 0).map(sym => ({ sym, target: +al[sym], bought: bought[sym] || 0, left: Math.max(0, al[sym] - (bought[sym] || 0)) }));
    for (const sym in bought) if (!al[sym]) rows.push({ sym, target: 0, bought: bought[sym], left: 0, extra: true });
    const coinTarget = rows.reduce((a, r) => a + r.target, 0), cashTarget = +al.CASH || 0;
    return { rows, coinTarget, cashTarget, total: coinTarget + cashTarget, bought: rows.reduce((a, r) => a + r.bought, 0), extra };
  }

  /* Coin bazında ay sonu birikim ve ortalama maliyet gelişimi */
  function evolution(state, sym) {
    const txs = sortTxs(state.txs.filter(t => t.coin === sym));
    if (!txs.length) return [];
    const out = []; let qty = 0, cost = 0;
    let m = ym(txs[0].date); const last = ym(txs[txs.length - 1].date);
    let j = 0;
    while (m <= last) {
      while (j < txs.length && ym(txs[j].date) === m) {
        const t = txs[j++]; const q = +t.qty;
        if (t.type === 'buy') { qty += q; cost += +t.total + (+t.fee || 0); }
        else { const sq = Math.min(q, qty); const avg = qty > EPS ? cost / qty : 0; cost -= avg * sq; qty -= sq; if (qty < 1e-10) { qty = 0; cost = 0; } }
      }
      out.push({ month: m, qty, avg: qty > EPS ? cost / qty : 0, cost });
      m = addMonths(m, 1);
    }
    return out;
  }

  /* Varsayımsal senaryo: aylık bileşik getiri, garanti değildir */
  function scenario(startCapital, monthly, months, annualPct, currentValue, investedSoFar, elapsed) {
    const r = Math.pow(1 + annualPct / 100, 1 / 12) - 1;
    let v = currentValue != null ? currentValue : startCapital;
    let inv = investedSoFar != null ? investedSoFar : startCapital;
    const series = [{ m: elapsed || 0, v, inv }];
    for (let i = (elapsed || 0) + 1; i <= months; i++) {
      v = v * (1 + r) + monthly; inv += monthly;
      series.push({ m: i, v, inv });
    }
    return series;
  }

  /* Günlük kapanış fiyatlarından yıllıklandırılmış volatilite (%) */
  function volatility(prices) {
    if (!prices || prices.length < 3) return null;
    const rets = [];
    for (let i = 1; i < prices.length; i++) if (prices[i - 1] > 0 && prices[i] > 0) rets.push(Math.log(prices[i] / prices[i - 1]));
    if (rets.length < 2) return null;
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    const v = rets.reduce((a, b) => a + (b - mean) * (b - mean), 0) / (rets.length - 1);
    return Math.sqrt(v) * Math.sqrt(365) * 100;
  }

  /* Uyarı üretimi: fiyat seviyeleri, büyük değişimler, yoğunlaşma, kilit açılımları, aylık hatırlatma */
  function notices(state, sum, todayStr) {
    const out = [];
    const s = state.settings;
    const today = todayStr || new Date().toISOString().slice(0, 10);
    const curYm = today.slice(0, 7);
    // aylık hatırlatma
    const p = plan(state, curYm);
    const cur = p.months.find(m => m.month === curYm);
    if (cur && cur.amount < s.monthly && +today.slice(8, 10) >= (s.reminderDay || 1)) {
      out.push({ key: 'ay-' + curYm, level: 'info', icon: '📅', title: 'Aylık yatırım hatırlatması',
        text: curYm + ' için ' + fmtTL(s.monthly - cur.amount) + ' katkı bekleniyor.' });
    }
    // fiyat alarmları
    for (const a of state.alerts.filter(a => a.active)) {
      const price = priceOf(state, a.coin, 'try');
      if (price == null) continue;
      if ((a.dir === 'above' && price >= a.price) || (a.dir === 'below' && price <= a.price)) {
        out.push({ key: 'alarm-' + a.id + '-' + a.dir + a.price, level: 'warn', icon: '🔔', alertId: a.id,
          title: a.coin + ' fiyat alarmı', text: a.coin + ' fiyatı ' + fmtTL(price) + ' — hedef: ' + (a.dir === 'above' ? '≥ ' : '≤ ') + fmtTL(a.price) });
      }
    }
    // büyük değişim
    for (const c of state.coins) {
      const d = state.prices.data[c.cg];
      if (d && d.ch24 != null && Math.abs(d.ch24) >= s.bigMovePct) {
        out.push({ key: 'move-' + c.sym + '-' + today, level: d.ch24 > 0 ? 'good' : 'bad', icon: d.ch24 > 0 ? '🚀' : '⚠️',
          title: c.sym + ' 24 saatte ' + fmtPct(d.ch24), text: 'Büyük fiyat hareketi (eşik ±' + s.bigMovePct + '%).' });
      }
    }
    // yoğunlaşma
    if (sum) for (const r of sum.rows) {
      if (r.weight >= s.concentrationPct) {
        out.push({ key: 'conc-' + r.sym + '-' + today, level: 'warn', icon: '⚖️', title: 'Risk yoğunlaşması: ' + r.sym,
          text: 'Portföyün %' + r.weight.toFixed(1) + '\'i tek coinde (eşik %' + s.concentrationPct + ').' });
      }
    }
    // kilit açılımları (kullanıcının girdiği tarihler)
    for (const sym in state.riskNotes) {
      for (const u of (state.riskNotes[sym].unlocks || [])) {
        const days = Math.round((Date.parse(u.date) - Date.parse(today)) / 86400000);
        if (days >= 0 && days <= 14) out.push({ key: 'unlock-' + sym + u.date, level: 'warn', icon: '🔓',
          title: sym + ' token kilit açılımı', text: (days === 0 ? 'Bugün' : days + ' gün sonra') + ' (' + u.date + ')' + (u.desc ? ': ' + u.desc : '') });
      }
    }
    return out;
  }

  /* Biçimlendirme */
  const nfTL = typeof Intl !== 'undefined' ? new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY', maximumFractionDigits: 2 }) : null;
  function fmtTL(v, compact) {
    if (v == null || isNaN(v)) return '—';
    if (compact && Math.abs(v) >= 1e6) return (v / 1e6).toLocaleString('tr-TR', { maximumFractionDigits: 2 }) + ' Mn ₺';
    if (Math.abs(v) > 0 && Math.abs(v) < 1) return v.toLocaleString('tr-TR', { maximumSignificantDigits: 4 }) + ' ₺';
    return nfTL.format(v);
  }
  function fmtUSD(v) {
    if (v == null || isNaN(v)) return '—';
    if (Math.abs(v) > 0 && Math.abs(v) < 1) return '$' + v.toLocaleString('en-US', { maximumSignificantDigits: 4 });
    return '$' + v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  }
  function fmtNum(v, max) {
    if (v == null || isNaN(v)) return '—';
    return (+v).toLocaleString('tr-TR', { maximumFractionDigits: max == null ? 8 : max });
  }
  function fmtBig(v) {
    if (v == null || isNaN(v)) return 'Bilinmiyor';
    const a = Math.abs(v);
    if (a >= 1e12) return (v / 1e12).toLocaleString('tr-TR', { maximumFractionDigits: 2 }) + ' Tn';
    if (a >= 1e9) return (v / 1e9).toLocaleString('tr-TR', { maximumFractionDigits: 2 }) + ' Mr';
    if (a >= 1e6) return (v / 1e6).toLocaleString('tr-TR', { maximumFractionDigits: 2 }) + ' Mn';
    return v.toLocaleString('tr-TR', { maximumFractionDigits: 0 });
  }
  function fmtPct(v) {
    if (v == null || isNaN(v)) return '—';
    return (v > 0 ? '+' : '') + v.toLocaleString('tr-TR', { maximumFractionDigits: 2 }) + '%';
  }

  const Core = { DEFAULT_COINS, seedNotes, defaultState, allocationStatus, computeHoldings, cashReserve, totalInvested, summary, plan, evolution,
    scenario, volatility, notices, addMonths, monthIndex, ym, sortTxs, priceOf, fmtTL, fmtUSD, fmtNum, fmtBig, fmtPct };
  if (typeof module !== 'undefined' && module.exports) module.exports = Core; else root.Core = Core;
})(typeof window !== 'undefined' ? window : this);

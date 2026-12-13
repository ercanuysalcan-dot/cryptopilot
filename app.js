/* CryptoPilot - arayüz katmanı */
(function () {
  'use strict';
  const C = window.Core;
  const { fmtTL, fmtUSD, fmtNum, fmtBig, fmtPct } = C;
  const KEY = 'cryptopilot_v1', CHART_KEY = 'cryptopilot_charts';
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const cls = v => v == null ? '' : v > 0 ? 'good' : v < 0 ? 'bad' : '';
  function parseNum(v) {
    if (typeof v === 'number') return v;
    let s = String(v || '').trim().replace(/\s|₺|\$/g, '');
    if (!s) return NaN;
    if (s.includes(',') && s.includes('.')) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    else if (s.includes(',')) s = (s.match(/,/g).length > 1) ? s.replace(/,/g, '') : s.replace(',', '.');
    else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, ''); // 4.000.000 → 4000000
    return Number(s);
  }

  /* ---------- Veri ---------- */
  let state;
  function load() {
    try { state = JSON.parse(localStorage.getItem(KEY)); } catch (e) { state = null; }
    const def = C.defaultState();
    if (!state || !state.settings) state = def;
    else { state.settings = Object.assign({}, def.settings, state.settings); for (const k in def) if (state[k] == null) state[k] = def[k]; }
    // yeni eklenen coinleri mevcut verilere ekle (kayıtlı işlemler korunur)
    const added = [];
    for (const c of C.DEFAULT_COINS) if (!state.coins.some(x => x.sym === c.sym)) { state.coins.push(Object.assign({}, c)); added.push(c.sym); }
    if (added.length) C.seedNotes(state.riskNotes, added);
  }
  function save() {
    if (state.prices && state.prices.ts) snapshot();
    try { localStorage.setItem(KEY, JSON.stringify(state)); }
    catch (e) { toast('Kayıt hatası: depolama dolu olabilir. Yedek alın.'); }
  }
  let charts = {};
  try { charts = JSON.parse(localStorage.getItem(CHART_KEY)) || {}; } catch (e) { charts = {}; }

  /* ---------- Fiyat API katmanı (CoinGecko) ---------- */
  const API = {
    base: 'https://api.coingecko.com/api/v3',
    headers() { const h = { accept: 'application/json' }; if (state.settings.cgKey) h['x-cg-demo-api-key'] = state.settings.cgKey; return h; },
    async get(path) {
      const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 15000);
      try {
        const r = await fetch(this.base + path, { headers: this.headers(), signal: ctl.signal });
        if (r.status === 429) throw new Error('İstek limiti aşıldı (429). Biraz sonra tekrar deneyin.');
        if (!r.ok) throw new Error('Sunucu hatası: ' + r.status);
        return await r.json();
      } finally { clearTimeout(to); }
    },
    async markets() {
      if (window.CP_PREVIEW) return previewData();
      const ids = state.coins.map(c => c.cg).join(',');
      const q = '/coins/markets?ids=' + ids + '&price_change_percentage=24h,7d,30d&per_page=50&sparkline=false&vs_currency=';
      const [usd, tr] = await Promise.all([this.get(q + 'usd'), this.get(q + 'try')]);
      const data = {};
      for (const u of usd) data[u.id] = { usd: u.current_price, mcapUsd: u.market_cap, rank: u.market_cap_rank, circ: u.circulating_supply, total: u.total_supply, max: u.max_supply,
        volUsd: u.total_volume, ch24: u.price_change_percentage_24h_in_currency, ch7: u.price_change_percentage_7d_in_currency, ch30: u.price_change_percentage_30d_in_currency,
        fdvUsd: u.fully_diluted_valuation, ath: u.ath, athDate: u.ath_date, updated: u.last_updated };
      for (const t of tr) if (data[t.id]) Object.assign(data[t.id], { try: t.current_price, mcapTry: t.market_cap, volTry: t.total_volume });
      return data;
    },
    async history(cg) {
      const c = charts[cg];
      if (c && Date.now() - c.ts < 6 * 3600e3) return c.prices;
      if (window.CP_PREVIEW) { const p = []; let v = 100; for (let k = 0; k < 91; k++) { v *= 1 + Math.sin(k * 1.7) * 0.03; p.push(v); } charts[cg] = { ts: Date.now(), prices: p }; return p; }
      const j = await this.get('/coins/' + cg + '/market_chart?vs_currency=usd&days=90&interval=daily');
      const prices = (j.prices || []).map(p => p[1]);
      charts[cg] = { ts: Date.now(), prices };
      try { localStorage.setItem(CHART_KEY, JSON.stringify(charts)); } catch (e) {}
      return prices;
    }
  };
  /* Önizleme (test) modu: dış bağlantı engelli ortamlarda ÖRNEK fiyatlar */
  function previewData() {
    const base = { bitcoin: [100000, 19.9e6, 21e6], ethereum: [3500, 120e6, null], solana: [200, 520e6, null], chainlink: [20, 650e6, 1e9], aave: [300, 15e6, 16e6], 'avalanche-2': [35, 420e6, 720e6], sui: [4, 3.4e9, 10e9], ripple: [2, 59e9, 100e9], eigenlayer: [1.5, 300e6, null], helium: [3, 180e6, 223e6] };
    const usdTry = 43, data = {}; let i = 0;
    for (const id in base) { const [u, circ, max] = base[id]; i++;
      data[id] = { usd: u, try: u * usdTry, mcapUsd: u * circ, mcapTry: u * circ * usdTry, rank: i, circ, total: max || circ * 1.05, max, volUsd: u * circ * 0.03, volTry: u * circ * 0.03 * usdTry,
        ch24: [1.2, -0.8, 2.5, -1.4, 0.6, -2.1, 11.3, 0.4, -3.2, 1.8][i - 1], ch7: [3, -2, 6, 1, -4, 2, 15, 1, -6, 4][i - 1], ch30: [8, -5, 12, -3, 9, -7, 20, 2, -10, 6][i - 1], fdvUsd: u * (max || circ * 1.05), ath: u * 1.3, updated: new Date().toISOString() }; }
    return data;
  }
  let loading = false, lastError = '';
  async function refreshPrices(silent) {
    if (loading) return; loading = true; renderTop();
    try {
      const data = await API.markets();
      state.prices = { ts: Date.now(), data };
      lastError = '';
      snapshot(); save();
      if (!silent) toast('Fiyatlar güncellendi');
      pushNotices();
    } catch (e) {
      lastError = e.name === 'AbortError' ? 'Bağlantı zaman aşımı' : (e.message || 'Bağlantı hatası');
      if (!silent) toast('Fiyat alınamadı: ' + lastError + '. Son kayıtlı fiyatlar gösteriliyor.');
    } finally { loading = false; render(); }
  }
  function snapshot() {
    const s = C.summary(state); if (s.missingPrice.length || (s.total === 0 && s.invested === 0)) return;
    const d = today(); const snap = { date: d, total: s.total, invested: s.invested, pnl: s.pnl };
    const i = state.snapshots.findIndex(x => x.date === d);
    if (i >= 0) state.snapshots[i] = snap; else state.snapshots.push(snap);
    if (state.snapshots.length > 2000) state.snapshots = state.snapshots.slice(-2000);
  }
  function priceAge() {
    if (!state.prices.ts) return { text: 'Fiyat verisi yok', stale: true };
    const m = Math.round((Date.now() - state.prices.ts) / 60000);
    const t = m < 1 ? 'az önce' : m < 60 ? m + ' dk önce' : m < 1440 ? Math.round(m / 60) + ' sa önce' : Math.round(m / 1440) + ' gün önce';
    return { text: 'Fiyat: ' + t, stale: m > 15 || !!lastError };
  }

  /* ---------- Bildirimler ---------- */
  function pushNotices() {
    const sum = C.summary(state);
    const list = C.notices(state, sum, today());
    let changed = false;
    for (const n of list) {
      if (state.seenNotices[n.key]) continue;
      state.seenNotices[n.key] = Date.now(); changed = true;
      if (window.Notification && Notification.permission === 'granted') {
        const opt = { body: n.text, icon: 'icon-192.png', badge: 'icon-192.png', tag: n.key };
        if (navigator.serviceWorker && navigator.serviceWorker.ready) navigator.serviceWorker.ready.then(r => r.showNotification(n.title, opt)).catch(() => { try { new Notification(n.title, opt); } catch (e) {} });
        else try { new Notification(n.title, opt); } catch (e) {}
      }
    }
    // eski kayıtları temizle (60 gün)
    for (const k in state.seenNotices) if (Date.now() - state.seenNotices[k] > 60 * 864e5) delete state.seenNotices[k];
    if (changed) save();
  }

  /* ---------- SVG grafikler ---------- */
  const W = 340;
  function lineChart(series, opt) {
    opt = opt || {}; const H = opt.h || 180, pl = 46, pr = 8, pt = 10, pb = 24;
    const all = series.flatMap(s => s.pts.map(p => p.y)).filter(v => v != null && isFinite(v));
    if (!all.length) return '<div class="empty small">Grafik için yeterli veri yok.</div>';
    let min = Math.min(...all, opt.zero ? 0 : Infinity), max = Math.max(...all);
    if (min === max) { max += Math.abs(max) * .1 || 1; min -= Math.abs(min) * .1 || 1; }
    const n = Math.max(...series.map(s => s.pts.length));
    const X = i => pl + (n <= 1 ? (W - pl - pr) / 2 : i * (W - pl - pr) / (n - 1));
    const Y = v => pt + (max - v) / (max - min) * (H - pt - pb);
    let g = '';
    for (let k = 0; k <= 3; k++) { const v = min + (max - min) * k / 3, y = Y(v);
      g += `<line x1="${pl}" x2="${W - pr}" y1="${y}" y2="${y}" stroke="rgba(255,255,255,.07)"/><text x="${pl - 5}" y="${y + 3}" fill="#8a9bb8" font-size="9" text-anchor="end">${short(v)}</text>`; }
    if (min < 0 && max > 0) g += `<line x1="${pl}" x2="${W - pr}" y1="${Y(0)}" y2="${Y(0)}" stroke="rgba(255,255,255,.25)" stroke-dasharray="3 3"/>`;
    const labels = series[0].pts; const step = Math.ceil(labels.length / 5);
    labels.forEach((p, i) => { if (i % step === 0 || i === labels.length - 1) g += `<text x="${X(i)}" y="${H - 6}" fill="#8a9bb8" font-size="9" text-anchor="middle">${esc(p.x)}</text>`; });
    series.forEach((s, si) => {
      const pts = s.pts.map((p, i) => p.y == null ? null : [X(i), Y(p.y)]).filter(Boolean);
      if (!pts.length) return;
      const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
      if (s.fill) g += `<defs><linearGradient id="lg${si}${s.color.slice(1)}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${s.color}" stop-opacity=".35"/><stop offset="1" stop-color="${s.color}" stop-opacity="0"/></linearGradient></defs><path d="${d} L${pts[pts.length - 1][0]} ${H - pb} L${pts[0][0]} ${H - pb} Z" fill="url(#lg${si}${s.color.slice(1)})"/>`;
      g += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.w || 2.2}" ${s.dash ? 'stroke-dasharray="5 4"' : ''} stroke-linejoin="round" stroke-linecap="round"/>`;
      if (pts.length === 1) g += `<circle cx="${pts[0][0]}" cy="${pts[0][1]}" r="4" fill="${s.color}"/>`;
    });
    const leg = series.length > 1 ? '<div class="legend">' + series.map(s => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('') + '</div>' : '';
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img">${g}</svg>${leg}`;
  }
  function barChart(items, opt) {
    opt = opt || {}; const H = opt.h || 180, pl = 46, pr = 8, pt = 10, pb = 26;
    if (!items.length) return '<div class="empty small">Grafik için yeterli veri yok.</div>';
    const vals = items.flatMap(i => [i.v, i.t]).filter(v => v != null);
    let max = Math.max(0, ...vals), min = Math.min(0, ...vals); if (max === min) max = 1;
    const Y = v => pt + (max - v) / (max - min) * (H - pt - pb);
    const bw = (W - pl - pr) / items.length;
    let g = '';
    for (let k = 0; k <= 3; k++) { const v = min + (max - min) * k / 3, y = Y(v); g += `<line x1="${pl}" x2="${W - pr}" y1="${y}" y2="${y}" stroke="rgba(255,255,255,.07)"/><text x="${pl - 5}" y="${y + 3}" fill="#8a9bb8" font-size="9" text-anchor="end">${short(v)}${opt.pct ? '%' : ''}</text>`; }
    const step = Math.ceil(items.length / 8);
    items.forEach((it, i) => {
      const x = pl + i * bw + bw * .15, w = bw * .7, y0 = Y(0), y1 = Y(it.v || 0);
      const col = it.c || (it.v >= 0 ? '#2dd4bf' : '#f87171');
      g += `<rect x="${x}" y="${Math.min(y0, y1)}" width="${w}" height="${Math.max(1, Math.abs(y1 - y0))}" rx="${Math.min(4, w / 3)}" fill="${col}" opacity=".9"/>`;
      if (it.t != null) g += `<line x1="${x - 1}" x2="${x + w + 1}" y1="${Y(it.t)}" y2="${Y(it.t)}" stroke="#d9b45a" stroke-width="1.5"/>`;
      if (i % step === 0) g += `<text x="${x + w / 2}" y="${H - 8}" fill="#8a9bb8" font-size="9" text-anchor="middle">${esc(it.l)}</text>`;
    });
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img">${g}</svg>`;
  }
  function donut(items) {
    const tot = items.reduce((a, b) => a + b.v, 0);
    if (tot <= 0) return '<div class="empty small">Dağılım için portföy değeri yok.</div>';
    let a = -Math.PI / 2, g = ''; const cx = 90, cy = 90, R = 78, r = 50;
    for (const it of items) {
      if (it.v <= 0) continue;
      const ang = it.v / tot * Math.PI * 2, b = a + Math.min(ang, Math.PI * 2 - 1e-4);
      const p = (rad, ang2) => [cx + rad * Math.cos(ang2), cy + rad * Math.sin(ang2)];
      const [x1, y1] = p(R, a), [x2, y2] = p(R, b), [x3, y3] = p(r, b), [x4, y4] = p(r, a), lg = b - a > Math.PI ? 1 : 0;
      g += `<path d="M${x1} ${y1} A${R} ${R} 0 ${lg} 1 ${x2} ${y2} L${x3} ${y3} A${r} ${r} 0 ${lg} 0 ${x4} ${y4} Z" fill="${it.c}" stroke="#0b1a33" stroke-width="2"/>`;
      a += ang;
    }
    const leg = items.filter(i => i.v > 0).map(i => `<div class="kv"><span><i style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${i.c};margin-right:6px"></i>${esc(i.l)}</span><b>%${(i.v / tot * 100).toFixed(1)}</b></div>`).join('');
    return `<div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap"><svg viewBox="0 0 180 180" width="150" style="flex:none;filter:drop-shadow(0 6px 10px rgba(0,0,0,.5))">${g}<circle cx="90" cy="90" r="49" fill="url(#dg)"/><defs><radialGradient id="dg"><stop offset="0" stop-color="#13284d"/><stop offset="1" stop-color="#07112a"/></radialGradient></defs></svg><div style="flex:1;min-width:140px">${leg}</div></div>`;
  }
  function short(v) { const a = Math.abs(v); if (a >= 1e6) return (v / 1e6).toFixed(2).replace('.', ',') + 'M'; if (a >= 1e3) return (v / 1e3).toFixed(a >= 1e5 ? 0 : 1).replace('.', ',') + 'B'; return (+v.toFixed(2)).toString().replace('.', ','); }

  /* ---------- Yardımcı UI ---------- */
  function coinIcon(c) { return `<div class="cicon" style="background:linear-gradient(145deg,${c.color},${c.color}88)">${esc(c.sym)}</div>`; }
  function toast(msg) { const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 3200); }
  function modal(html, onMount) {
    const m = document.createElement('div'); m.className = 'modal';
    m.innerHTML = `<div class="sheet">${html}</div>`;
    m.addEventListener('click', e => { if (e.target === m || e.target.closest('[data-close]')) m.remove(); });
    document.body.appendChild(m); if (onMount) onMount(m.querySelector('.sheet'), () => m.remove());
    return m;
  }
  function confirmBox(text, ok) {
    modal(`<div class="hd"><h3>Emin misiniz?</h3></div><p>${esc(text)}</p><div class="btns"><button class="btn" data-close>Vazgeç</button><button class="btn danger" id="cfOk">Evet, sil</button></div>`,
      (el, close) => el.querySelector('#cfOk').onclick = () => { close(); ok(); });
  }
  function staleChip() { const a = priceAge(); return `<span class="chip ${a.stale ? 'stale' : ''}">${a.stale ? '⚠ ' : '● '}${a.text}${lastError ? ' (bağlantı yok)' : ''}</span>`; }

  /* ---------- Görünümler ---------- */
  const routes = {};
  routes.panel = () => {
    const s = C.summary(state); const st = state.settings;
    const curYm = today().slice(0, 7); const p = C.plan(state, curYm);
    const cur = p.months.find(m => m.month === curYm);
    const notes = C.notices(state, s, today());
    const hasData = state.txs.length || state.contributions.length;
    let h = `<div class="card hero"><div class="lbl">Toplam portföy değeri</div><div class="big">${fmtTL(s.total)}</div>
      <div class="btns" style="gap:6px"><span class="chip ${cls(s.pnl)}">${s.pnl >= 0 ? '▲' : '▼'} ${fmtTL(s.pnl)} (${fmtPct(s.pnlPct)})</span>${staleChip()}</div>
      ${s.missingPrice.length ? `<div class="small" style="color:var(--warn);margin-top:6px">Fiyatı olmayan: ${s.missingPrice.join(', ')} — değere dahil değil.</div>` : ''}
      <div style="margin-top:12px" class="small muted">5 yıllık ana para hedefi: ${fmtTL(s.planInvested)} / ${fmtTL(s.target)}</div>
      <div class="progress"><i style="width:${Math.min(100, s.progress)}%"></i></div><div class="small"><b class="gold">%${s.progress.toFixed(1)}</b> <span class="muted">tamamlandı</span></div></div>`;
    if (!hasData) h += `<div class="card"><h3>Hoş geldin 👋</h3><p class="muted small">Başlamak için:</p>
      <div class="btns"><button class="btn gold" onclick="CP.addInitial()">1) Başlangıç sermayesini kaydet (${fmtTL(st.startCapital)})</button>
      <button class="btn teal" onclick="CP.txForm()">2) İlk alımını ekle</button></div></div>`;
    if (notes.length) h += notes.slice(0, 4).map(n => `<div class="notice ${n.level}"><div>${n.icon}</div><div><div class="t1">${esc(n.title)}</div><div class="t2">${esc(n.text)}</div></div></div>`).join('');
    h += `<div class="grid2">
      <div class="stat"><div class="k">Toplam yatırılan</div><div class="v">${fmtTL(s.invested)}</div></div>
      <div class="stat"><div class="k">Nakit rezervi</div><div class="v ${s.cash < 0 ? 'bad' : 'teal'}">${fmtTL(s.cash)}</div></div>
      <div class="stat"><div class="k">Gerçekleşmemiş K/Z</div><div class="v ${cls(s.unrealized)}">${fmtTL(s.unrealized)}</div></div>
      <div class="stat"><div class="k">Gerçekleşmiş K/Z</div><div class="v ${cls(s.realized)}">${fmtTL(s.realized)}</div></div>
      <div class="stat"><div class="k">Bu ayın hedefi</div><div class="v">${cur ? fmtTL(cur.amount) + ' / ' + fmtTL(st.monthly) : fmtTL(st.monthly)}</div></div>
      <div class="stat"><div class="k">Coin değeri</div><div class="v">${fmtTL(s.coinValue)}</div></div></div>`;
    if (s.cash < -0.01) h += `<div class="notice bad"><div>💸</div><div><div class="t2">Nakit rezervi eksi görünüyor: alımlar kaydedilen katkılardan fazla. Plandan önce aldığın coinler varsa plan dışı önceki yatırım olarak kaydet.</div><button class="btn sm gold" style="margin-top:8px" onclick="CP.addPrior()">Önceki yatırım olarak kaydet (${fmtTL(-s.cash)})</button></div></div>`;
    if (s.errors.length) h += `<div class="notice bad"><div>❗</div><div class="t2">${s.errors.map(e => esc(e.msg)).join('<br>')}</div></div>`;
    h += `<h2>Varlıklar</h2><div class="card">` + s.rows.map(r => { const c = state.coins.find(x => x.sym === r.sym);
      return `<div class="row" onclick="location.hash='#/coin/${r.sym}'">${coinIcon(c)}<div class="grow"><div class="t1">${r.sym} <span class="muted small">${fmtNum(r.qty, 8)}</span></div>
      <div class="t2">Ort. maliyet ${r.qty > 0 ? fmtTL(r.avg) : '—'}</div></div><div class="r"><div class="t1">${r.value != null ? fmtTL(r.value) : '—'}</div>
      <div class="t2 ${cls(r.unreal)}">${r.qty > 0 && r.unreal != null ? fmtPct(r.pct) : r.price != null ? fmtTL(r.price) : ''}</div></div></div>`; }).join('') +
      `<div class="row" onclick="location.hash='#/plan'"><div class="cicon" style="background:linear-gradient(145deg,#2dd4bf,#0f766e)">₺</div><div class="grow"><div class="t1">Nakit rezervi</div><div class="t2">Henüz coin'e çevrilmemiş katkı</div></div><div class="r t1">${fmtTL(s.cash)}</div></div></div>`;
    h += `<h2>Dağılım</h2><div class="card">${donut(s.rows.filter(r => r.value > 0).map(r => ({ l: r.sym, v: r.value, c: r.color })).concat(s.cash > 0 ? [{ l: 'Nakit', v: s.cash, c: '#2dd4bf' }] : []))}</div>`;
    return h;
  };

  routes.coinler = () => {
    const s = C.summary(state);
    return `<h2>Coinler ${staleChip()}</h2><div class="card">` + s.rows.map(r => { const c = state.coins.find(x => x.sym === r.sym); const d = state.prices.data[c.cg] || {};
      return `<div class="row" onclick="location.hash='#/coin/${r.sym}'">${coinIcon(c)}<div class="grow"><div class="t1">${esc(c.name)}</div><div class="t2">${r.sym} · ${fmtUSD(d.usd)}</div></div>
      <div class="r"><div class="t1">${fmtTL(d.try)}</div><div class="t2 ${cls(d.ch24)}">${fmtPct(d.ch24)} (24s)</div></div></div>`; }).join('') + '</div>';
  };

  routes.coin = (sym) => {
    const c = state.coins.find(x => x.sym === sym); if (!c) return '<div class="empty">Coin bulunamadı.</div>';
    const s = C.summary(state); const r = s.rows.find(x => x.sym === sym); const d = state.prices.data[c.cg];
    const txs = C.sortTxs(state.txs.filter(t => t.coin === sym)).reverse();
    const ev = C.evolution(state, sym);
    const k = (a, b, cl) => `<div class="kv"><span class="muted">${a}</span><b class="${cl || ''}">${b}</b></div>`;
    let h = `<div class="top" style="position:static;padding:4px 0 0"><button class="iconbtn" onclick="history.back()">←</button>${coinIcon(c)}<div><div class="t1">${esc(c.name)}</div><div class="t2">${sym}</div></div><span class="sp" style="flex:1"></span><button class="btn sm" onclick="location.hash='#/risk/${sym}'">Risk ›</button></div>`;
    h += `<div class="card hero" style="margin-top:10px"><div class="lbl">Güncel fiyat</div><div class="big">${d ? fmtTL(d.try) : '—'}</div><div class="btns" style="gap:6px"><span class="chip">${d ? fmtUSD(d.usd) : '—'}</span>${staleChip()}</div></div>`;
    if (!d) h += `<div class="notice warn"><div>⚠️</div><div class="t2">Bu coin için kayıtlı fiyat verisi yok. İnternete bağlanınca ↻ ile güncelleyin.</div></div>`;
    h += `<div class="grid2"><div class="stat"><div class="k">24 saat</div><div class="v ${cls(d && d.ch24)}">${fmtPct(d && d.ch24)}</div></div><div class="stat"><div class="k">7 gün</div><div class="v ${cls(d && d.ch7)}">${fmtPct(d && d.ch7)}</div></div>
      <div class="stat"><div class="k">30 gün</div><div class="v ${cls(d && d.ch30)}">${fmtPct(d && d.ch30)}</div></div><div class="stat"><div class="k">Piyasa sırası</div><div class="v">${d && d.rank ? '#' + d.rank : '—'}</div></div></div>`;
    h += `<h2>Pozisyonum</h2><div class="card">${k('Elde bulunan', fmtNum(r.qty) + ' ' + sym)}${k('Ortalama alış fiyatı', r.qty > 0 ? fmtTL(r.avg) : '—')}${k('Toplam maliyet', fmtTL(r.cost))}
      ${k('Güncel değer', r.value != null ? fmtTL(r.value) : '—')}${k('Gerçekleşmemiş K/Z', r.unreal != null ? fmtTL(r.unreal) + ' (' + fmtPct(r.pct) + ')' : '—', cls(r.unreal))}
      ${k('Gerçekleşmiş K/Z', fmtTL(r.realized), cls(r.realized))}${k('Toplam alınan / satılan', fmtNum(r.buyQty) + ' / ' + fmtNum(r.sellQty))}${k('Ödenen komisyon', fmtTL(r.fees))}
      <div class="btns" style="margin-top:10px"><button class="btn gold" onclick="CP.txForm(null,'${sym}','buy')">+ Alış</button><button class="btn" onclick="CP.txForm(null,'${sym}','sell')">− Satış</button><button class="btn" onclick="CP.alertForm('${sym}')">🔔 Alarm</button></div></div>`;
    h += `<h2>Piyasa verileri</h2><div class="card">${k('Piyasa değeri', d ? fmtBig(d.mcapTry) + ' ₺ · $' + fmtBig(d.mcapUsd) : '<span class="unknown">Bilinmiyor</span>')}
      ${k('24s işlem hacmi', d ? '$' + fmtBig(d.volUsd) : '—')}${k('Dolaşımdaki arz', d ? fmtBig(d.circ) : '—')}${k('Toplam arz', d ? fmtBig(d.total) : '—')}
      ${k('Maksimum arz', d ? (d.max ? fmtBig(d.max) : '<span class="unknown">Kaynak bildirmiyor</span>') : '—')}${k('Tüm zamanların zirvesi', d ? fmtUSD(d.ath) : '—')}
      <div class="small muted" style="margin-top:6px">Kaynak: CoinGecko${d && d.updated ? ' · ' + new Date(d.updated).toLocaleString('tr-TR') : ''}</div></div>`;
    if (ev.length) h += `<h2>Ortalama maliyet gelişimi</h2><div class="card">${lineChart([{ name: 'Ort. maliyet (₺)', color: '#d9b45a', pts: ev.map(e => ({ x: e.month.slice(2), y: e.qty > 0 ? e.avg : null })) }].concat(d ? [{ name: 'Güncel fiyat', color: '#2dd4bf', dash: 1, w: 1.5, pts: ev.map(e => ({ x: e.month.slice(2), y: d.try })) }] : []))}</div>
      <div class="card">${barChart(ev.map(e => ({ l: e.month.slice(2), v: e.qty, c: c.color })))}<div class="small muted">Ay sonu ${sym} birikimi</div></div>`;
    h += `<h2>İşlemler (${txs.length})</h2><div class="card">${txs.length ? txs.map(txRow).join('') : '<div class="empty small">Henüz işlem yok.</div>'}</div>`;
    const al = state.alerts.filter(a => a.coin === sym);
    if (al.length) h += `<h2>Fiyat alarmları</h2><div class="card">${al.map(alertRow).join('')}</div>`;
    return h;
  };
  function txRow(t) {
    const c = state.coins.find(x => x.sym === t.coin) || { sym: t.coin, color: '#888' };
    return `<div class="row" onclick="CP.txForm('${t.id}')">${coinIcon(c)}<div class="grow"><div class="t1"><span class="${t.type === 'buy' ? 'good' : 'bad'}">${t.type === 'buy' ? 'Alış' : 'Satış'}</span> · ${fmtNum(t.qty)} ${esc(t.coin)}</div>
      <div class="t2">${t.date} · ${fmtTL(t.price)}${t.fee ? ' · kom. ' + fmtTL(t.fee) : ''}${t.note ? ' · ' + esc(t.note) : ''}</div></div>
      <div class="r"><div class="t1">${fmtTL(t.total)}</div>${t.type === 'sell' && t._realized != null ? `<div class="t2 ${cls(t._realized)}">K/Z ${fmtTL(t._realized)}</div>` : ''}</div></div>`;
  }
  function alertRow(a) {
    return `<div class="row"><div class="grow"><div class="t1">${esc(a.coin)} ${a.dir === 'above' ? '≥' : '≤'} ${fmtTL(a.price)}</div><div class="t2">${a.active ? 'Aktif' : 'Pasif'}</div></div>
      <button class="btn sm" onclick="CP.toggleAlert('${a.id}')">${a.active ? 'Durdur' : 'Aç'}</button><button class="btn sm danger" onclick="CP.delAlert('${a.id}')">Sil</button></div>`;
  }

  let txFilter = 'all';
  routes.islemler = () => {
    C.computeHoldings(state.txs, state.coins); // _realized alanlarını doldurur
    let txs = C.sortTxs(state.txs).reverse();
    if (txFilter !== 'all') txs = txs.filter(t => t.coin === txFilter || t.type === txFilter);
    return `<h2>İşlem geçmişi</h2><div class="tabs">${['all', 'buy', 'sell'].concat(state.coins.map(c => c.sym)).map(f => `<button class="${txFilter === f ? 'on' : ''}" onclick="CP.setFilter('${f}')">${f === 'all' ? 'Tümü' : f === 'buy' ? 'Alışlar' : f === 'sell' ? 'Satışlar' : f}</button>`).join('')}</div>
      <div class="card">${txs.length ? txs.map(txRow).join('') : '<div class="empty">İşlem yok. Sağ alttaki + ile ekleyin.</div>'}</div><p class="small muted">Düzenlemek veya silmek için işleme dokunun.</p>`;
  };

  routes.plan = () => {
    const st = state.settings; const curYm = today().slice(0, 7); const p = C.plan(state, curYm); const s = C.summary(state);
    const lbl = { tam: 'Tamam', eksik: 'Eksik', yapilmadi: 'Yapılmadı', kayitsiz: 'Kayıt yok', 'bu-ay': 'Bu ay', gelecek: 'Gelecek' };
    let h = `<h2>60 aylık yatırım planı</h2><div class="card hero"><div class="lbl">Plana yatırılan ana para</div><div class="big">${fmtTL(s.planInvested)}</div>
      <div class="small muted">Hedef ${fmtTL(s.target)} · ${st.months} ay × ${fmtTL(st.monthly)} + ${fmtTL(st.startCapital)} başlangıç</div><div class="progress"><i style="width:${Math.min(100, s.progress)}%"></i></div>
      <div class="small"><b class="gold">%${s.progress.toFixed(1)}</b> · Başlangıç: ${st.startMonth}</div></div>
      <div class="btns" style="margin-bottom:12px"><button class="btn gold" onclick="CP.contribForm()">+ Katkı ekle</button><button class="btn" onclick="CP.skipMonth()">Bu ay yatırım yapmadım</button></div>
      <div class="card"><div class="kv"><span>Başlangıç sermayesi</span><b>${p.initialSum ? fmtTL(p.initialSum) + ' ✓' : `<button class="btn sm gold" onclick="CP.addInitial()">Kaydet</button>`}</b></div>
      <div class="kv"><span>Önceki + ek yatırımlar <span class="small muted">(plan dışı, hedefe sayılmaz)</span></span><b>${s.priorSum ? fmtTL(s.priorSum) : `<button class="btn sm" onclick="CP.addPrior()">Ekle</button>`}</b></div></div>`;
    h += `<div class="card"><h3>Aylar</h3><div class="months">${p.months.map(m => `<div class="mcell st-${m.status}" title="${m.month}" onclick="CP.monthDetail('${m.month}')">${m.i}</div>`).join('')}</div>
      <div class="legend">${Object.keys(lbl).map(k => `<span><span class="badge st-${k}">${lbl[k]}</span></span>`).join('')}</div></div>`;
    const al = C.allocationStatus(state, curYm);
    h += `<h2>Aylık dağılım planı · ${curYm}</h2><div class="card">
      ${al.rows.map(r => { const c = state.coins.find(x => x.sym === r.sym) || { sym: r.sym, color: '#888' }; const pct = r.target ? Math.min(100, r.bought / r.target * 100) : 100;
        return `<div style="padding:7px 0"><div class="kv" style="border:0;padding:0"><span><b>${esc(r.sym)}</b>${r.extra ? ' <span class="small muted">(plan dışı alım)</span>' : ''}</span><b>${fmtTL(r.bought)} <span class="muted small">/ ${fmtTL(r.target)}</span></b></div>
        <div class="progress" style="height:7px;margin:5px 0 0"><i style="width:${pct}%;background:${r.bought >= r.target - 0.5 && r.target ? 'var(--good)' : c.color}"></i></div></div>`; }).join('')}
      ${Object.keys(al.extra).length ? `<div class="kv"><span>Plan dışı ek alımlar <span class="small muted">(ek parayla)</span></span><b class="teal">${Object.keys(al.extra).map(k => esc(k) + ' ' + fmtTL(al.extra[k])).join(' · ')}</b></div>` : ''}
      <div class="kv"><span>Nakit rezervine ayrılan</span><b>${fmtTL(al.cashTarget)}</b></div>
      <div class="kv"><span>Plan toplamı</span><b class="${Math.abs(al.total - st.monthly) > 0.5 ? 'bad' : 'good'}">${fmtTL(al.total)}${Math.abs(al.total - st.monthly) > 0.5 ? ' (aylık ' + fmtTL(st.monthly) + ' ile uyuşmuyor)' : ' ✓'}</b></div>
      <div class="btns" style="margin-top:10px"><button class="btn gold" onclick="CP.monthBuyForm()">Bu ayın alımlarını gir</button><button class="btn" onclick="CP.allocForm()">Dağılımı düzenle</button></div></div>`;
    h += `<h2>Yıllık toplamlar</h2><div class="card"><table class="t"><tr><th>Yıl</th><th>Dönem</th><th>Yatırılan</th><th>Hedef</th></tr>${p.years.map(y => `<tr><td>${y.year}. yıl</td><td>${y.from}→${y.to}</td><td>${fmtTL(y.amount)}</td><td>${fmtTL(y.target)}</td></tr>`).join('')}</table></div>`;
    h += `<h2>Aylık katkılar</h2><div class="card">${barChart(p.months.filter(m => m.status !== 'gelecek' || m.amount).map(m => ({ l: m.month.slice(2), v: m.amount, t: m.target, c: m.amount >= m.target ? '#2dd4bf' : '#fbbf24' })))}<div class="small muted">Altın çizgi: aylık hedef</div></div>`;
    h += `<h2>5 yıllık ilerleme</h2><div class="card">${lineChart([
      { name: 'Hedef birikim', color: '#d9b45a', dash: 1, pts: p.months.map(m => ({ x: m.month.slice(2), y: m.cumTarget })) },
      { name: 'Gerçekleşen', color: '#2dd4bf', fill: 1, pts: p.months.map(m => ({ x: m.month.slice(2), y: m.status === 'gelecek' ? null : m.cum })) }])}</div>`;
    h += `<h2>Coin bazında birikim</h2><div class="card">${s.rows.map(r => `<div class="kv"><span>${r.sym}</span><b>${fmtNum(r.qty)} <span class="muted small">· ort. ${r.qty > 0 ? fmtTL(r.avg) : '—'}</span></b></div>`).join('')}</div>`;
    const contribs = state.contributions.slice().sort((a, b) => (b.month || '') < (a.month || '') ? -1 : 1);
    h += `<h2>Katkı kayıtları</h2><div class="card">${contribs.length ? contribs.map(c => `<div class="row" onclick="${c.linkTx ? `CP.txForm('${c.linkTx}')` : `CP.contribForm('${c.id}')`}"><div class="grow"><div class="t1">${c.kind === 'initial' ? 'Başlangıç sermayesi' : c.kind === 'prior' ? 'Önceki yatırım (plan dışı)' : c.kind === 'extra' ? 'Ek yatırım (plan dışı)' : c.month}${c.skipped ? ' <span class="badge st-yapilmadi">Yatırım yok</span>' : ''}</div><div class="t2">${c.date || ''}${c.note ? ' · ' + esc(c.note) : ''}</div></div><div class="r t1">${fmtTL(c.amount)}</div></div>`).join('') : '<div class="empty small">Katkı kaydı yok.</div>'}</div>`;
    return h;
  };

  routes.grafikler = () => {
    const s = C.summary(state); const st = state.settings; const snaps = state.snapshots.slice(-365);
    const curYm = today().slice(0, 7); const elapsed = Math.max(0, Math.min(st.months, C.monthIndex(st.startMonth, curYm)));
    const lab = snaps.map(x => x.date.slice(5));
    let h = `<h2>Portföy büyümesi</h2><div class="card">${snaps.length ? lineChart([{ name: 'Portföy değeri', color: '#2dd4bf', fill: 1, pts: snaps.map((x, i) => ({ x: lab[i], y: x.total })) }, { name: 'Yatırılan', color: '#d9b45a', dash: 1, pts: snaps.map((x, i) => ({ x: lab[i], y: x.invested })) }]) : '<div class="empty small">Fiyatlar her güncellendiğinde günlük kayıt alınır; grafik zamanla oluşur.</div>'}</div>`;
    h += `<h2>Kâr / zarar</h2><div class="card">${snaps.length ? lineChart([{ name: 'K/Z', color: s.pnl >= 0 ? '#34d399' : '#f87171', fill: 1, pts: snaps.map((x, i) => ({ x: lab[i], y: x.pnl })) }], { zero: 1 }) : '<div class="empty small">Veri birikiyor.</div>'}</div>`;
    const monthly = {}; snaps.forEach(x => { monthly[x.date.slice(0, 7)] = x; });
    const mk = Object.keys(monthly).sort(); const perf = mk.map((m, i) => { const prev = i ? monthly[mk[i - 1]] : null; const cur = monthly[m];
      return { l: m.slice(2), v: prev ? (cur.total - prev.total - (cur.invested - prev.invested)) : null }; }).filter(x => x.v != null);
    h += `<h2>Aylık performans</h2><div class="card">${perf.length ? barChart(perf) + '<div class="small muted">Ay sonu değer farkı − o ayki yeni katkı (₺)</div>' : '<div class="empty small">En az iki ayın kaydı gerekiyor.</div>'}</div>`;
    h += `<h2>Coin dağılımı</h2><div class="card">${donut(s.rows.filter(r => r.value > 0).map(r => ({ l: r.sym, v: r.value, c: r.color })).concat(s.cash > 0 ? [{ l: 'Nakit', v: s.cash, c: '#2dd4bf' }] : []))}</div>`;
    const held = s.rows.filter(r => r.qty > 0 && r.pct != null);
    h += `<h2>Coin performans karşılaştırması</h2><div class="card">${held.length ? barChart(held.map(r => ({ l: r.sym, v: r.pct })), { pct: 1 }) + '<div class="small muted">Ortalama maliyete göre K/Z %</div>' : '<div class="empty small">Elde coin yok.</div>'}
      <div style="margin-top:10px">${barChart(state.coins.map(c => ({ l: c.sym, v: (state.prices.data[c.cg] || {}).ch30 || 0 })), { pct: 1 })}<div class="small muted">Piyasa: 30 günlük değişim %</div></div></div>`;
    const rates = [-20, 0, 15, 35]; const cols = ['#f87171', '#8a9bb8', '#2dd4bf', '#d9b45a'];
    const base = s.total > 0 ? s.total : st.startCapital; const inv = s.invested > 0 ? s.invested : st.startCapital;
    const sc = rates.map(r => C.scenario(st.startCapital, st.monthly, st.months, r, base, inv, elapsed));
    h += `<h2>5 yıllık varsayımsal senaryolar</h2><div class="card"><div class="disclaimer">Bunlar <b>tahmin değildir</b>. Sabit yıllık getiri varsayan matematiksel örneklerdir; kripto piyasası bu kadar düzenli hareket etmez, kayıp da mümkündür.</div>
      ${lineChart(sc.map((ser, i) => ({ name: 'Yıllık ' + (rates[i] > 0 ? '+' : '') + rates[i] + '%', color: cols[i], pts: ser.map(p => ({ x: p.m + '.ay', y: p.v })) })).concat([{ name: 'Yatırılan', color: '#ffffff', dash: 1, w: 1, pts: sc[0].map(p => ({ x: p.m + '.ay', y: p.inv })) }]))}
      ${rates.map((r, i) => `<div class="kv"><span><i style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${cols[i]};margin-right:6px"></i>Yıllık ${r > 0 ? '+' : ''}${r}% varsayımı</span><b>${fmtTL(sc[i][sc[i].length - 1].v)}</b></div>`).join('')}
      <div class="kv"><span>Kendi oranın (yıllık %)</span><b><input id="ownRate" inputmode="decimal" style="width:90px;padding:6px" placeholder="örn. 10" oninput="CP.ownRate(this.value)"></b></div><div id="ownOut" class="small muted"></div></div>`;
    return h;
  };

  routes.risk = (sym) => {
    sym = sym || state.coins[0].sym;
    const c = state.coins.find(x => x.sym === sym); const d = state.prices.data[c.cg]; const n = state.riskNotes[sym] || {};
    const s = C.summary(state); const r = s.rows.find(x => x.sym === sym);
    const U = '<span class="unknown">Bilinmiyor — veri yok</span>';
    const k = (a, b, sub) => `<div class="kv"><span class="muted">${a}</span><b>${b}</b></div>${sub ? `<div class="small muted" style="margin:-4px 0 6px">${sub}</div>` : ''}`;
    let liq = U, liqSub = '';
    if (d && d.volUsd && d.mcapUsd) { const ratio = d.volUsd / d.mcapUsd * 100; liq = '%' + ratio.toFixed(2) + ' hacim/piyasa değeri'; liqSub = '24s hacim $' + fmtBig(d.volUsd) + '. Bu oran yalnızca o günkü işlem yoğunluğunu gösterir.'; }
    let supply = U, supSub = '';
    if (d && d.circ) {
      if (d.max) { const pct = d.circ / d.max * 100; supply = '%' + pct.toFixed(1) + ' dolaşımda'; supSub = 'Maksimum arzın %' + (100 - pct).toFixed(1) + '\'i henüz dolaşımda değil (gelecekte piyasaya girebilir).'; }
      else if (d.total) { const pct = d.circ / d.total * 100; supply = '%' + pct.toFixed(1) + ' (toplam arza göre)'; supSub = 'Kaynak maksimum arz bildirmiyor; arz sınırsız ya da bilinmiyor olabilir. Yıllık enflasyon oranı burada hesaplanmıyor.'; }
      else supply = fmtBig(d.circ) + ' dolaşımda';
    }
    const vol = charts[c.cg] ? C.volatility(charts[c.cg].prices.slice(-31)) : null;
    let h = `<h2>Risk analizi</h2><div class="tabs">${state.coins.map(x => `<button class="${x.sym === sym ? 'on' : ''}" onclick="location.hash='#/risk/${x.sym}'">${x.sym}</button>`).join('')}</div>
      <div class="disclaimer">Burada yalnızca kaynaktan gelen veya senin girdiğin bilgiler gösterilir. Bilinmeyen alanlar tahminle doldurulmaz. Yatırım tavsiyesi değildir.</div>
      <div class="card"><h3>📊 Piyasa verileri ${staleChip()}</h3>${k('Piyasa değeri', d ? '$' + fmtBig(d.mcapUsd) + (d.rank ? ' · #' + d.rank : '') : U)}
      ${k('Tam seyreltilmiş değer (FDV)', d && d.fdvUsd ? '$' + fmtBig(d.fdvUsd) : U, d && d.fdvUsd && d.mcapUsd ? 'Piyasa değeri / FDV: %' + (d.mcapUsd / d.fdvUsd * 100).toFixed(1) : '')}
      ${k('Likidite', liq, liqSub)}${k('Arz / yeni arz', supply, supSub)}
      ${k('Volatilite (30 gün, yıllık)', vol != null ? '%' + vol.toFixed(1) : `<button class="btn sm" onclick="CP.loadVol('${sym}')">Hesapla</button>`, vol != null ? 'Son 30 günlük kapanışların standart sapmasından. Yüksek değer = sert fiyat hareketi.' : 'Geçmiş fiyat indirilir (CoinGecko).')}
      ${k('Portföydeki payı', r && r.weight ? '%' + r.weight.toFixed(1) + (r.weight >= state.settings.concentrationPct ? ' <span class="badge st-eksik">Yoğunlaşma</span>' : '') : '%0')}</div>`;
    h += `<div class="card"><h3>🔓 Token kilit açılımları</h3>${(n.unlocks || []).length ? n.unlocks.sort((a, b) => a.date < b.date ? -1 : 1).map((u, i) => `<div class="row"><div class="grow"><div class="t1">${u.date}</div><div class="t2">${esc(u.desc || '')}</div></div><button class="btn sm danger" onclick="CP.delUnlock('${sym}',${i})">Sil</button></div>`).join('') : `<p>${U}</p>`}
      <p class="small muted">Kilit açılım takvimi ücretsiz bir API ile alınamıyor. Tarihi kendin ekle, 14 gün kala uyarı verilir. Kontrol için: <a href="https://tokenomist.ai/" target="_blank" rel="noopener">Tokenomist</a>.</p>
      <button class="btn sm gold" onclick="CP.unlockForm('${sym}')">+ Kilit açılımı ekle</button></div>`;
    const field = (key, title, icon, help) => `<div class="card"><h3>${icon} ${title}</h3>${n[key] ? `<p style="white-space:pre-wrap">${esc(n[key])}</p>` : `<p>${U}</p>`}<p class="small muted">${help}</p><button class="btn sm" onclick="CP.noteForm('${sym}','${key}','${title}')">${n[key] ? 'Düzenle' : 'Not ekle'}</button></div>`;
    h += field('dev', 'Proje geliştirme durumu', '🛠', 'Örn. GitHub aktivitesi, yol haritası, son güncellemeler.');
    h += field('usage', 'Ağ kullanımı', '🌐', 'Örn. günlük aktif adres, işlem sayısı, TVL (<a href="https://defillama.com/" target="_blank" rel="noopener">DefiLlama</a>).');
    h += field('security', 'Güvenlik riskleri', '🛡', 'Örn. geçmiş hack/kesinti, denetimler, merkezileşme.');
    h += `<p class="small"><a href="https://www.coingecko.com/tr/coins/${c.cg}" target="_blank" rel="noopener">${esc(c.name)} — CoinGecko sayfası ↗</a></p>`;
    return h;
  };

  routes.uyarilar = () => {
    const s = C.summary(state); const list = C.notices(state, s, today()); const st = state.settings;
    const perm = window.Notification ? Notification.permission : 'yok';
    return `<h2>Bildirimler</h2>${list.length ? list.map(n => `<div class="notice ${n.level}"><div>${n.icon}</div><div><div class="t1">${esc(n.title)}</div><div class="t2">${esc(n.text)}</div></div></div>`).join('') : '<div class="card empty">Şu an aktif uyarı yok.</div>'}
      <div class="card"><h3>Telefon bildirimleri</h3><p class="small muted">Durum: <b>${perm === 'granted' ? 'Açık' : perm === 'denied' ? 'Engellendi (tarayıcı ayarlarından açın)' : perm === 'yok' ? 'Desteklenmiyor' : 'Kapalı'}</b>. Not: Web uygulaması sunucusuz çalıştığı için bildirimler uygulama açıkken veya arka planda yakın zamanda açıkken kontrol edilir; tamamen kapalıyken fiyat izlenemez.</p>
      ${perm !== 'granted' && perm !== 'yok' ? '<button class="btn teal" onclick="CP.askNotif()">Bildirimlere izin ver</button>' : ''}</div>
      <h2>Fiyat alarmları</h2><div class="card">${state.alerts.length ? state.alerts.map(alertRow).join('') : '<div class="empty small">Alarm yok.</div>'}<button class="btn gold" style="margin-top:8px" onclick="CP.alertForm()">+ Alarm ekle</button></div>
      <h2>Uyarı ayarları</h2><div class="card"><label>Büyük fiyat değişimi eşiği (24s, %)</label><input id="sBig" inputmode="decimal" value="${st.bigMovePct}">
      <label>Risk yoğunlaşması eşiği (tek coin payı, %)</label><input id="sConc" inputmode="decimal" value="${st.concentrationPct}">
      <label>Aylık hatırlatma günü (ayın kaçı)</label><input id="sDay" inputmode="numeric" value="${st.reminderDay}">
      <button class="btn gold block" style="margin-top:12px" onclick="CP.saveNoticeSettings()">Kaydet</button></div>`;
  };

  routes.rapor = () => `<h2>Raporlar ve yedek</h2>
    <div class="card"><h3>📗 Excel</h3><p class="small muted">Özet, coinler, işlem geçmişi, aylık plan ve yıllık toplamlar ayrı sayfalarda (.xlsx).</p><button class="btn gold" onclick="CP.exportXlsx()">Excel indir</button></div>
    <div class="card"><h3>📄 PDF raporlar</h3><p class="small muted">Rapor açılır, yazdırma ekranında <b>“PDF olarak kaydet”</b> seçin.</p>
      <div class="btns"><button class="btn teal" onclick="CP.pdf('portfoy')">Portföy raporu</button><button class="btn" onclick="CP.pdf('aylik')">Aylık yatırım</button><button class="btn" onclick="CP.pdf('yillik')">Yıllık performans</button><button class="btn" onclick="CP.pdf('islem')">İşlem geçmişi</button></div></div>
    <div class="card"><h3>💾 Yedekleme</h3><p class="small muted">Tüm veriler yalnızca bu telefonda saklanır. Bulut yedeği isteğe bağlıdır: yedek dosyasını indirip Google Drive'a kendin yükleyebilirsin.</p>
      <div class="btns"><button class="btn gold" onclick="CP.backup()">Yedek indir (.json)</button><label class="btn" style="margin:0;color:var(--text)">Yedekten geri yükle<input type="file" accept=".json,application/json" style="display:none" onchange="CP.restore(this)"></label></div>
      <p class="small muted">Son yedek: ${state.lastBackup ? new Date(state.lastBackup).toLocaleString('tr-TR') : 'hiç alınmadı'}</p></div>`;

  routes.ayarlar = () => {
    const st = state.settings;
    return `<h2>Ayarlar</h2><div class="card"><h3>Yatırım planı</h3>
      <label>Başlangıç sermayesi (₺)</label><input id="aCap" inputmode="decimal" value="${st.startCapital}">
      <label>Aylık yatırım (₺)</label><input id="aMon" inputmode="decimal" value="${st.monthly}">
      <label>Süre (ay)</label><input id="aMonths" inputmode="numeric" value="${st.months}">
      <label>Plan başlangıç ayı</label><input id="aStart" type="month" value="${st.startMonth}">
      <p class="small muted">Hedef ana para: ${fmtTL(st.startCapital + st.monthly * st.months)}</p></div>
      <div class="card"><h3>Fiyat API (CoinGecko)</h3><p class="small muted">Anahtarsız da çalışır. İstek limitine takılırsan ücretsiz <b>Demo API anahtarı</b> alıp buraya gir. Anahtar uygulama koduna gömülmez, yalnızca bu cihazda saklanır.</p>
      <label>Demo API anahtarı (isteğe bağlı)</label><input id="aKey" type="password" autocomplete="off" value="${esc(st.cgKey)}" placeholder="CG-...">
      <a class="small" href="https://www.coingecko.com/en/developers/dashboard" target="_blank" rel="noopener">Ücretsiz anahtar al ↗</a></div>
      <button class="btn gold block" onclick="CP.saveSettings()">Ayarları kaydet</button>
      <div class="card" style="margin-top:12px"><h3>🔒 Güvenlik</h3><p class="small muted">CryptoPilot yalnızca takip ve analiz uygulamasıdır. Özel anahtar veya seed phrase <b>asla istemez</b>, borsa hesabına bağlanmaz, alım-satım yapmaz. Verilerin sunucuya gönderilmez; yalnızca fiyat çekmek için CoinGecko'ya istek atılır.</p></div>
      <div class="card"><h3>Tehlikeli bölge</h3><button class="btn danger" onclick="CP.wipe()">Tüm verileri sil</button></div>
      <p class="small muted" style="text-align:center">CryptoPilot v1.0 · MVP</p>`;
  };

  routes.diger = () => `<h2>Diğer</h2><div class="card">
    ${[['#/grafikler', '📈', 'Grafikler', 'Büyüme, dağılım, K/Z, senaryolar'], ['#/risk', '🛡', 'Risk analizi', 'Coin bazında risk ekranları'], ['#/uyarilar', '🔔', 'Bildirimler ve alarmlar', 'Fiyat alarmı, eşikler'],
      ['#/coinler', '🪙', 'Coinler', 'Canlı fiyatlar ve detay'], ['#/rapor', '📄', 'Raporlar ve yedek', 'Excel, PDF, yedekleme'], ['#/ayarlar', '⚙️', 'Ayarlar', 'Plan, API anahtarı, güvenlik']]
      .map(x => `<div class="row" onclick="location.hash='${x[0]}'"><div class="cicon" style="background:linear-gradient(145deg,#13284d,#0b1a33);font-size:18px">${x[1]}</div><div class="grow"><div class="t1">${x[2]}</div><div class="t2">${x[3]}</div></div><span class="muted">›</span></div>`).join('')}</div>`;

  /* ---------- Formlar ---------- */
  const CP = window.CP = {};
  CP.txForm = (id, coin, type) => {
    const t = id ? state.txs.find(x => x.id === id) : { coin: coin || state.coins[0].sym, type: type || 'buy', date: today(), qty: '', price: '', total: '', fee: '', note: '' };
    let tp = t.type;
    modal(`<div class="hd"><h3>${id ? 'İşlemi düzenle' : 'Yeni işlem'}</h3><button class="iconbtn" data-close>✕</button></div>
      <div class="seg"><button data-t="buy" class="buy">Alış</button><button data-t="sell" class="sell">Satış</button></div>
      <label>Coin</label><select id="fCoin">${state.coins.map(c => `<option ${c.sym === t.coin ? 'selected' : ''}>${c.sym}</option>`).join('')}</select>
      <label>İşlem tarihi</label><input id="fDate" type="date" value="${t.date}" max="${today()}">
      <label>Coin miktarı <span id="fHave" class="teal"></span></label><input id="fQty" inputmode="decimal" value="${t.qty}" placeholder="0,00">
      <label>Birim fiyat (₺) <a href="#" id="fNow" class="small">güncel fiyatı kullan</a></label><input id="fPrice" inputmode="decimal" value="${t.price}" placeholder="0,00">
      <label>TL tutarı (otomatik hesaplanır, değiştirilebilir)</label><input id="fTotal" inputmode="decimal" value="${t.total}" placeholder="0,00">
      <label>Komisyon (₺)</label><input id="fFee" inputmode="decimal" value="${t.fee || ''}" placeholder="0">
      <label>Not</label><input id="fNote" value="${esc(t.note || '')}" placeholder="Örn. Binance TR, aylık alım">
      <label id="fExtraWrap" style="display:flex;gap:8px;align-items:center;color:var(--text);margin-top:12px"><input type="checkbox" id="fExtra" style="width:20px;height:20px;flex:none"> Bu alımı plan dışı ek parayla yaptım <span class="small muted">(nakitten düşmez, hedefe sayılmaz)</span></label>
      <div id="fErr" class="bad small" style="margin-top:8px"></div>
      <div class="btns" style="margin-top:14px">${id ? '<button class="btn danger" id="fDel">Sil</button>' : ''}<button class="btn gold" id="fSave" style="flex:1">Kaydet</button></div>`, (el, close) => {
      const q = s => el.querySelector(s);
      const seg = () => el.querySelectorAll('.seg button').forEach(b => b.classList.toggle('on', b.dataset.t === tp));
      const have = () => { const others = state.txs.filter(x => x.id !== id); const h = C.computeHoldings(others, state.coins).holdings[q('#fCoin').value]; q('#fHave').textContent = '(elde: ' + fmtNum(h ? h.qty : 0) + ')'; return h ? h.qty : 0; };
      const linked = id ? state.contributions.find(x => x.linkTx === id) : null;
      const inPlan = sym => !!((state.settings.allocation || {})[sym] > 0);
      const extraUi = (auto) => { q('#fExtraWrap').style.display = tp === 'buy' ? 'flex' : 'none'; if (auto) q('#fExtra').checked = !inPlan(q('#fCoin').value); };
      el.querySelectorAll('.seg button').forEach(b => b.onclick = () => { tp = b.dataset.t; seg(); extraUi(false); });
      seg(); have(); q('#fCoin').onchange = () => { have(); extraUi(true); };
      extraUi(!id); if (id) q('#fExtra').checked = !!linked;
      const calc = () => { const a = parseNum(q('#fQty').value), p = parseNum(q('#fPrice').value); if (a > 0 && p > 0) q('#fTotal').value = +(a * p).toFixed(2); };
      q('#fQty').oninput = calc; q('#fPrice').oninput = calc;
      q('#fTotal').oninput = () => { const a = parseNum(q('#fQty').value), tt = parseNum(q('#fTotal').value); if (a > 0 && tt > 0) q('#fPrice').value = +(tt / a).toPrecision(10); };
      q('#fNow').onclick = e => { e.preventDefault(); const p = C.priceOf(state, q('#fCoin').value, 'try'); if (p == null) return toast('Kayıtlı fiyat yok'); q('#fPrice').value = p; calc(); };
      if (id) q('#fDel').onclick = () => confirmBox('Bu işlem silinecek.', () => { state.txs = state.txs.filter(x => x.id !== id); state.contributions = state.contributions.filter(x => x.linkTx !== id); save(); close(); render(); toast('İşlem silindi'); });
      q('#fSave').onclick = () => {
        const qty = parseNum(q('#fQty').value), price = parseNum(q('#fPrice').value), total = parseNum(q('#fTotal').value), fee = parseNum(q('#fFee').value) || 0;
        const err = m => { q('#fErr').textContent = m; };
        if (!(qty > 0)) return err('Geçerli bir coin miktarı girin.');
        if (!(total > 0) && !(price > 0)) return err('Birim fiyat veya TL tutarı girin.');
        if (fee < 0) return err('Komisyon negatif olamaz.');
        const date = q('#fDate').value || today();
        const rec = { id: id || uid(), seq: t.seq || Date.now(), coin: q('#fCoin').value, type: tp, date, qty, price: price > 0 ? price : total / qty, total: total > 0 ? total : qty * price, fee, note: q('#fNote').value.trim() };
        const test = state.txs.filter(x => x.id !== rec.id).concat([rec]);
        const errs = C.computeHoldings(test, state.coins).errors;
        if (errs.length) return err('Satış miktarı eldeki bakiyeyi aşıyor: ' + errs[0].msg);
        state.txs = test;
        state.contributions = state.contributions.filter(x => x.linkTx !== rec.id);
        if (tp === 'buy' && q('#fExtra').checked) state.contributions.push({ id: uid(), kind: 'extra', amount: Math.round((rec.total + rec.fee) * 100) / 100, date, note: 'Ek alım: ' + rec.coin, linkTx: rec.id });
        save(); close(); render(); toast(id ? 'İşlem güncellendi' : 'İşlem eklendi');
      };
    });
  };
  CP.contribForm = (id, month) => {
    const c = id ? state.contributions.find(x => x.id === id) : { month: month || today().slice(0, 7), amount: state.settings.monthly, date: today(), note: '' };
    const initial = c.kind === 'initial' || c.kind === 'prior';
    modal(`<div class="hd"><h3>${c.kind === 'initial' ? 'Başlangıç sermayesi' : c.kind === 'prior' ? 'Önceki yatırım (plan dışı)' : id ? 'Katkıyı düzenle' : 'Aylık katkı ekle'}</h3><button class="iconbtn" data-close>✕</button></div>
      ${initial ? '' : `<label>Plan ayı</label><input id="cMonth" type="month" value="${c.month}">`}
      <label>Tutar (₺)</label><input id="cAmt" inputmode="decimal" value="${c.amount}">
      <label>Tarih</label><input id="cDate" type="date" value="${c.date || today()}">
      <label>Not</label><input id="cNote" value="${esc(c.note || '')}" placeholder="Örn. maaştan">
      <p class="small muted">${c.kind === 'prior' ? 'Plandan önce coin almak için kullandığın para. Nakit rezervini düzeltir, toplam yatırılana eklenir ama 60 aylık hedefe sayılmaz.' : 'Katkı nakit rezervine eklenir; coin alımı yaptıkça nakitten düşer.'}</p>
      <div class="btns" style="margin-top:10px">${id ? '<button class="btn danger" id="cDel">Sil</button>' : ''}<button class="btn gold" id="cSave" style="flex:1">Kaydet</button></div>`, (el, close) => {
      const q = s => el.querySelector(s);
      if (id) q('#cDel').onclick = () => confirmBox('Bu katkı kaydı silinecek.', () => { state.contributions = state.contributions.filter(x => x.id !== id); save(); close(); render(); });
      q('#cSave').onclick = () => {
        const amt = parseNum(q('#cAmt').value); if (!(amt >= 0)) return toast('Geçerli tutar girin');
        const rec = Object.assign({}, c, { id: id || uid(), amount: amt, date: q('#cDate').value, note: q('#cNote').value.trim(), skipped: amt === 0 ? c.skipped : false });
        if (!initial) rec.month = q('#cMonth').value || today().slice(0, 7);
        state.contributions = state.contributions.filter(x => x.id !== rec.id).concat([rec]); save(); close(); render(); toast('Katkı kaydedildi');
      };
    });
  };
  CP.addInitial = () => {
    if (state.contributions.some(c => c.kind === 'initial')) return toast('Başlangıç sermayesi zaten kayıtlı');
    const rec = { kind: 'initial', amount: state.settings.startCapital, date: today(), note: '' };
    const tmpId = uid(); rec.id = tmpId;
    state.contributions.push(rec); save(); render(); CP.contribForm(tmpId);
  };
  CP.addPrior = () => {
    const ex = state.contributions.find(c => c.kind === 'prior');
    const gap = Math.max(0, -C.cashReserve(state));
    if (ex) { if (gap > 0) { ex.amount = Math.round((ex.amount + gap) * 100) / 100; save(); render(); } return CP.contribForm(ex.id); }
    const rec = { id: uid(), kind: 'prior', amount: Math.round(gap * 100) / 100, date: today(), note: 'Plandan önce alınan coinler' };
    state.contributions.push(rec); save(); render(); CP.contribForm(rec.id);
  };
  CP.allocForm = () => {
    const al = state.settings.allocation || {};
    const keys = state.coins.map(c => c.sym).concat(['CASH']);
    modal(`<div class="hd"><h3>Aylık dağılım (₺)</h3><button class="iconbtn" data-close>✕</button></div><p class="small muted">Her ay hangi coin'e ne kadar ayıracağını yaz. Boş/0 olanlar plana dahil edilmez.</p>
      ${keys.map(k => `<div class="kv" style="align-items:center"><span>${k === 'CASH' ? 'Nakit rezervi' : k}</span><input data-k="${k}" inputmode="decimal" style="width:120px;padding:8px" value="${al[k] || ''}" placeholder="0"></div>`).join('')}
      <div class="kv"><span>Toplam</span><b id="alSum"></b></div>
      <button class="btn gold block" style="margin-top:12px" id="alOk">Kaydet</button>`, (el, close) => {
      const ins = [...el.querySelectorAll('input[data-k]')];
      const sum = () => { const t = ins.reduce((s, i) => s + (parseNum(i.value) || 0), 0); const b = el.querySelector('#alSum'); b.textContent = fmtTL(t) + ' / ' + fmtTL(state.settings.monthly); b.className = Math.abs(t - state.settings.monthly) > 0.5 ? 'bad' : 'good'; };
      ins.forEach(i => i.oninput = sum); sum();
      el.querySelector('#alOk').onclick = () => { const n = {}; ins.forEach(i => { const v = parseNum(i.value); if (v > 0) n[i.dataset.k] = v; }); state.settings.allocation = n; save(); close(); render(); toast('Dağılım kaydedildi'); };
    });
  };
  CP.monthBuyForm = () => {
    const m = today().slice(0, 7); const al = C.allocationStatus(state, m);
    const rows = al.rows.filter(r => !r.extra && r.left > 0);
    if (!rows.length) return toast('Bu ayın planlı alımları tamamlanmış ✓');
    const hasContrib = state.contributions.some(c => c.kind !== 'initial' && c.kind !== 'prior' && c.month === m && c.amount > 0);
    modal(`<div class="hd"><h3>${m} alımları</h3><button class="iconbtn" data-close>✕</button></div>
      <p class="small muted">Tutarlar plandan gelir. Borsada gerçekleşen fiyatı/tutarı yaz; miktar otomatik hesaplanır. Almadığın coin'in işaretini kaldır.</p>
      ${rows.map(r => { const p = C.priceOf(state, r.sym, 'try'); return `<div class="card" style="padding:10px;margin-bottom:8px" data-row="${r.sym}">
        <div class="kv" style="border:0;padding:0 0 6px"><label style="margin:0;display:flex;gap:8px;align-items:center;color:var(--text);font-size:15px"><input type="checkbox" checked style="width:20px;height:20px"> <b>${r.sym}</b></label><span class="small muted">kalan ${fmtTL(r.left)}</span></div>
        <div class="grid2"><div><label style="margin-top:0">TL tutarı</label><input class="mT" inputmode="decimal" value="${+r.left.toFixed(2)}"></div><div><label style="margin-top:0">Birim fiyat ₺</label><input class="mP" inputmode="decimal" value="${p != null ? p : ''}"></div></div>
        <div class="small teal mQ" style="margin-top:6px"></div></div>`; }).join('')}
      <label>Komisyon oranı (%, isteğe bağlı)</label><input id="mFee" inputmode="decimal" placeholder="örn. 0,1">
      ${hasContrib ? '' : `<label style="display:flex;gap:8px;align-items:center;color:var(--text);margin-top:12px"><input type="checkbox" id="mC" checked style="width:20px;height:20px"> Bu ayın ${fmtTL(state.settings.monthly)} katkısını da kaydet</label>`}
      <div id="mErr" class="bad small" style="margin-top:8px"></div>
      <button class="btn gold block" style="margin-top:12px" id="mOk">Alımları kaydet</button>`, (el, close) => {
      const blocks = [...el.querySelectorAll('[data-row]')];
      const upd = () => blocks.forEach(b => { const t = parseNum(b.querySelector('.mT').value), p = parseNum(b.querySelector('.mP').value); b.querySelector('.mQ').textContent = t > 0 && p > 0 ? '≈ ' + fmtNum(t / p) + ' ' + b.dataset.row : 'Fiyat girin'; });
      blocks.forEach(b => b.querySelectorAll('input').forEach(i => i.oninput = upd)); upd();
      el.querySelector('#mOk').onclick = () => {
        const feePct = parseNum(el.querySelector('#mFee').value) || 0; const add = [];
        for (const b of blocks) { if (!b.querySelector('input[type=checkbox]').checked) continue;
          const t = parseNum(b.querySelector('.mT').value), p = parseNum(b.querySelector('.mP').value);
          if (!(t > 0) || !(p > 0)) { el.querySelector('#mErr').textContent = b.dataset.row + ' için tutar ve fiyat girin.'; return; }
          const fee = Math.round(t * feePct / 100 * 100) / 100;
          add.push({ id: uid(), seq: Date.now() + add.length, coin: b.dataset.row, type: 'buy', date: today(), qty: t / p, price: p, total: t, fee, note: 'Aylık plan alımı' }); }
        if (!add.length) { el.querySelector('#mErr').textContent = 'En az bir coin seçin.'; return; }
        const mc = el.querySelector('#mC'); if (mc && mc.checked) state.contributions.push({ id: uid(), month: m, amount: state.settings.monthly, date: today(), note: '' });
        state.txs = state.txs.concat(add); save(); close(); render(); toast(add.length + ' alım kaydedildi');
      };
    });
  };
  CP.skipMonth = (m) => {
    m = m || today().slice(0, 7);
    modal(`<div class="hd"><h3>${m} — yatırım yapılmadı</h3><button class="iconbtn" data-close>✕</button></div><label>Neden? (isteğe bağlı)</label><input id="sNote" placeholder="Örn. ekstra harcama">
      <button class="btn gold block" style="margin-top:12px" id="sOk">Kaydet</button>`, (el, close) => {
      el.querySelector('#sOk').onclick = () => { state.contributions.push({ id: uid(), month: m, amount: 0, skipped: true, date: today(), note: el.querySelector('#sNote').value.trim() }); save(); close(); render(); toast(m + ' yatırımsız olarak kaydedildi'); };
    });
  };
  CP.monthDetail = (m) => {
    const p = C.plan(state, today().slice(0, 7)); const x = p.months.find(y => y.month === m);
    const recs = state.contributions.filter(c => c.kind !== 'initial' && c.month === m);
    modal(`<div class="hd"><h3>${x.i}. ay · ${m}</h3><button class="iconbtn" data-close>✕</button></div>
      <div class="kv"><span>Hedef</span><b>${fmtTL(x.target)}</b></div><div class="kv"><span>Yatırılan</span><b>${fmtTL(x.amount)}</b></div><div class="kv"><span>Kümülatif</span><b>${fmtTL(x.cum)} / ${fmtTL(x.cumTarget)}</b></div>
      ${recs.map(r => `<div class="row" onclick="CP.contribForm('${r.id}')"><div class="grow">${r.skipped ? 'Yatırım yapılmadı' : 'Katkı'} ${r.note ? '· ' + esc(r.note) : ''}</div><b>${fmtTL(r.amount)}</b></div>`).join('')}
      <div class="btns" style="margin-top:12px"><button class="btn gold" onclick="this.closest('.modal').remove();CP.contribForm(null,'${m}')">+ Katkı</button><button class="btn" onclick="this.closest('.modal').remove();CP.skipMonth('${m}')">Yatırım yapılmadı</button></div>`);
  };
  CP.alertForm = (sym) => {
    modal(`<div class="hd"><h3>Fiyat alarmı</h3><button class="iconbtn" data-close>✕</button></div>
      <label>Coin</label><select id="aCoin">${state.coins.map(c => `<option ${c.sym === sym ? 'selected' : ''}>${c.sym}</option>`).join('')}</select>
      <label>Koşul</label><select id="aDir"><option value="above">Fiyat bu seviyenin üstüne çıkınca</option><option value="below">Fiyat bu seviyenin altına inince</option></select>
      <label>Fiyat seviyesi (₺) <span id="aCur" class="teal small"></span></label><input id="aPrice" inputmode="decimal">
      <button class="btn gold block" style="margin-top:12px" id="aOk">Alarmı kur</button>`, (el, close) => {
      const q = s => el.querySelector(s); const cur = () => { q('#aCur').textContent = '(şu an ' + fmtTL(C.priceOf(state, q('#aCoin').value, 'try')) + ')'; }; cur(); q('#aCoin').onchange = cur;
      q('#aOk').onclick = () => { const p = parseNum(q('#aPrice').value); if (!(p > 0)) return toast('Geçerli fiyat girin');
        state.alerts.push({ id: uid(), coin: q('#aCoin').value, dir: q('#aDir').value, price: p, active: true }); save(); close(); render(); toast('Alarm kuruldu'); };
    });
  };
  CP.toggleAlert = id => { const a = state.alerts.find(x => x.id === id); a.active = !a.active; save(); render(); };
  CP.delAlert = id => { state.alerts = state.alerts.filter(x => x.id !== id); save(); render(); };
  CP.unlockForm = sym => modal(`<div class="hd"><h3>${sym} kilit açılımı</h3><button class="iconbtn" data-close>✕</button></div><label>Tarih</label><input id="uDate" type="date" value="${today()}"><label>Açıklama</label><input id="uDesc" placeholder="Örn. 64 Mn token, ekip payı">
      <button class="btn gold block" style="margin-top:12px" id="uOk">Ekle</button>`, (el, close) => {
    el.querySelector('#uOk').onclick = () => { const n = state.riskNotes[sym] = state.riskNotes[sym] || {}; (n.unlocks = n.unlocks || []).push({ date: el.querySelector('#uDate').value, desc: el.querySelector('#uDesc').value.trim() }); save(); close(); render(); };
  });
  CP.delUnlock = (sym, i) => { state.riskNotes[sym].unlocks.splice(i, 1); save(); render(); };
  CP.noteForm = (sym, key, title) => modal(`<div class="hd"><h3>${sym} · ${title}</h3><button class="iconbtn" data-close>✕</button></div><textarea id="nT" rows="6" placeholder="Kendi araştırmanı ve kaynağını yaz">${esc((state.riskNotes[sym] || {})[key] || '')}</textarea>
      <button class="btn gold block" style="margin-top:12px" id="nOk">Kaydet</button>`, (el, close) => {
    el.querySelector('#nOk').onclick = () => { const n = state.riskNotes[sym] = state.riskNotes[sym] || {}; n[key] = el.querySelector('#nT').value.trim(); save(); close(); render(); };
  });
  CP.loadVol = async sym => { const c = state.coins.find(x => x.sym === sym); toast('Geçmiş fiyatlar indiriliyor…');
    try { await API.history(c.cg); render(); } catch (e) { toast('Veri alınamadı: ' + (e.message || 'bağlantı hatası')); } };
  CP.setFilter = f => { txFilter = f; render(); };
  CP.ownRate = v => { const r = parseNum(v); const out = $('#ownOut'); if (!out) return; if (!isFinite(r)) { out.textContent = ''; return; }
    const st = state.settings, s = C.summary(state); const el = Math.max(0, Math.min(st.months, C.monthIndex(st.startMonth, today().slice(0, 7))));
    const ser = C.scenario(st.startCapital, st.monthly, st.months, r, s.total > 0 ? s.total : st.startCapital, s.invested > 0 ? s.invested : st.startCapital, el);
    out.textContent = 'Yıllık %' + r + ' varsayımıyla ' + st.months + '. ay sonunda: ' + fmtTL(ser[ser.length - 1].v) + ' (garanti değildir)'; };
  CP.askNotif = async () => { try { await Notification.requestPermission(); } catch (e) {} render(); };
  CP.saveNoticeSettings = () => { const st = state.settings; st.bigMovePct = parseNum($('#sBig').value) || 10; st.concentrationPct = parseNum($('#sConc').value) || 40; st.reminderDay = Math.min(28, Math.max(1, parseInt($('#sDay').value) || 1)); save(); toast('Kaydedildi'); render(); };
  CP.saveSettings = () => { const st = state.settings;
    const cap = parseNum($('#aCap').value), mon = parseNum($('#aMon').value), months = parseInt($('#aMonths').value);
    if (!(cap >= 0) || !(mon > 0) || !(months > 0 && months <= 600)) return toast('Değerleri kontrol edin');
    const keyChanged = st.cgKey !== $('#aKey').value.trim();
    Object.assign(st, { startCapital: cap, monthly: mon, months, startMonth: $('#aStart').value || st.startMonth, cgKey: $('#aKey').value.trim() });
    save(); toast('Ayarlar kaydedildi'); render(); if (keyChanged) refreshPrices(); };
  CP.wipe = () => confirmBox('Tüm işlemler, katkılar ve ayarlar bu cihazdan silinecek. Önce yedek almanız önerilir.', () => { localStorage.removeItem(KEY); load(); render(); toast('Veriler silindi'); });

  /* ---------- Rapor ve yedek ---------- */
  function download(name, data, type) { const b = new Blob([data], { type }); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500); }
  CP.backup = () => { state.lastBackup = Date.now(); save(); download('CryptoPilot-yedek-' + today() + '.json', JSON.stringify(state, null, 1), 'application/json'); };
  CP.restore = input => { const f = input.files[0]; if (!f) return; const rd = new FileReader();
    rd.onload = () => { try { const d = JSON.parse(rd.result); if (!d.settings || !Array.isArray(d.txs)) throw 0;
      confirmBox('Mevcut veriler yedektekilerle değiştirilecek.', () => { localStorage.setItem(KEY, JSON.stringify(d)); load(); render(); toast('Yedek geri yüklendi'); }); } catch (e) { toast('Geçersiz yedek dosyası'); } };
    rd.readAsText(f); input.value = ''; };
  function reportData() {
    const s = C.summary(state); C.computeHoldings(state.txs, state.coins); const p = C.plan(state, today().slice(0, 7));
    return { s, p, txs: C.sortTxs(state.txs) };
  }
  CP.exportXlsx = () => {
    const { s, p, txs } = reportData(); const r2 = v => v == null ? '' : Math.round(v * 100) / 100;
    const sheets = [
      { name: 'Özet', rows: [['Kalem', 'Değer (₺)'], ['Rapor tarihi', today()], ['Toplam portföy değeri', r2(s.total)], ['Toplam yatırılan', r2(s.invested)], ['Plana yatırılan', r2(s.planInvested)], ['Önceki yatırım (plan dışı)', r2(s.priorSum)], ['Toplam K/Z', r2(s.pnl)], ['Toplam K/Z %', r2(s.pnlPct)],
        ['Gerçekleşmemiş K/Z', r2(s.unrealized)], ['Gerçekleşmiş K/Z', r2(s.realized)], ['Nakit rezervi', r2(s.cash)], ['5 yıllık hedef', r2(s.target)], ['Hedefe ilerleme %', r2(s.progress)],
        ['Fiyat zamanı', state.prices.ts ? new Date(state.prices.ts).toLocaleString('tr-TR') : 'yok']] },
      { name: 'Coinler', rows: [['Coin', 'Miktar', 'Ort. maliyet ₺', 'Toplam maliyet ₺', 'Güncel fiyat ₺', 'Güncel değer ₺', 'Gerçekleşmemiş K/Z ₺', 'K/Z %', 'Gerçekleşmiş K/Z ₺', 'Pay %']]
        .concat(s.rows.map(r => [r.sym, r.qty, r2(r.avg), r2(r.cost), r2(r.price), r2(r.value), r2(r.unreal), r2(r.pct), r2(r.realized), r2(r.weight)])) },
      { name: 'İşlemler', rows: [['Tarih', 'Coin', 'Tür', 'Miktar', 'Birim fiyat ₺', 'TL tutarı', 'Komisyon ₺', 'Gerçekleşen K/Z ₺', 'Not']]
        .concat(txs.map(t => [t.date, t.coin, t.type === 'buy' ? 'Alış' : 'Satış', +t.qty, r2(t.price), r2(t.total), r2(t.fee || 0), t.type === 'sell' ? r2(t._realized) : '', t.note || ''])) },
      { name: 'Aylık plan', rows: [['Ay no', 'Ay', 'Hedef ₺', 'Yatırılan ₺', 'Durum', 'Kümülatif ₺', 'Kümülatif hedef ₺', 'Not']]
        .concat(p.months.map(m => [m.i, m.month, m.target, r2(m.amount), m.status, r2(m.cum), r2(m.cumTarget), m.notes])) },
      { name: 'Yıllık', rows: [['Yıl', 'Başlangıç', 'Bitiş', 'Yatırılan ₺', 'Hedef ₺']].concat(p.years.map(y => [y.year, y.from, y.to, r2(y.amount), y.target])) }
    ];
    download('CryptoPilot-rapor-' + today() + '.xlsx', MiniXLSX.build(sheets), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  };
  CP.pdf = kind => {
    const { s, p, txs } = reportData(); const T = (head, rows) => `<table><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</table>`;
    const titles = { portfoy: 'Portföy Raporu', aylik: 'Aylık Yatırım Raporu', yillik: 'Yıllık Performans Raporu', islem: 'İşlem Geçmişi' };
    let h = `<h1>CryptoPilot — ${titles[kind]}</h1><div class="note">Oluşturma: ${new Date().toLocaleString('tr-TR')} · Fiyat verisi: ${state.prices.ts ? new Date(state.prices.ts).toLocaleString('tr-TR') : 'yok'} (CoinGecko)</div>`;
    const ozet = T(['Kalem', 'Değer'], [['Toplam portföy değeri', fmtTL(s.total)], ['Toplam yatırılan', fmtTL(s.invested)], ['Toplam K/Z', fmtTL(s.pnl) + ' (' + fmtPct(s.pnlPct) + ')'], ['Gerçekleşmemiş K/Z', fmtTL(s.unrealized)], ['Gerçekleşmiş K/Z', fmtTL(s.realized)], ['Nakit rezervi', fmtTL(s.cash)], ['Önceki yatırım (plan dışı)', fmtTL(s.priorSum)], ['5 yıllık hedefe ilerleme', '%' + s.progress.toFixed(1) + ' (' + fmtTL(s.planInvested) + ' / ' + fmtTL(s.target) + ')']]);
    if (kind === 'portfoy') h += '<h2>Özet</h2>' + ozet + '<h2>Varlıklar</h2>' + T(['Coin', 'Miktar', 'Ort. maliyet', 'Maliyet', 'Fiyat', 'Değer', 'K/Z', 'Pay'], s.rows.map(r => [r.sym, fmtNum(r.qty), r.qty ? fmtTL(r.avg) : '—', fmtTL(r.cost), fmtTL(r.price), fmtTL(r.value), r.unreal != null ? fmtTL(r.unreal) + ' (' + fmtPct(r.pct) + ')' : '—', '%' + r.weight.toFixed(1)]));
    if (kind === 'aylik') h += '<h2>Özet</h2>' + ozet + '<h2>60 aylık plan</h2>' + T(['#', 'Ay', 'Hedef', 'Yatırılan', 'Durum', 'Kümülatif'], p.months.map(m => [m.i, m.month, fmtTL(m.target), fmtTL(m.amount), m.status, fmtTL(m.cum) + ' / ' + fmtTL(m.cumTarget)]));
    if (kind === 'yillik') { h += '<h2>Özet</h2>' + ozet + '<h2>Yıllık yatırım</h2>' + T(['Yıl', 'Dönem', 'Yatırılan', 'Hedef', 'Gerçekleşme'], p.years.map(y => [y.year + '. yıl', y.from + ' → ' + y.to, fmtTL(y.amount), fmtTL(y.target), '%' + (y.amount / y.target * 100).toFixed(1)]));
      const byYear = {}; state.snapshots.forEach(x => { byYear[x.date.slice(0, 4)] = x; });
      h += '<h2>Takvim yılı sonu değerleri</h2>' + (Object.keys(byYear).length ? T(['Yıl', 'Son kayıt', 'Portföy değeri', 'Yatırılan', 'K/Z'], Object.keys(byYear).sort().map(y => [y, byYear[y].date, fmtTL(byYear[y].total), fmtTL(byYear[y].invested), fmtTL(byYear[y].pnl)])) : '<p class="note">Henüz değer kaydı yok.</p>'); }
    if (kind === 'islem') h += T(['Tarih', 'Coin', 'Tür', 'Miktar', 'Birim fiyat', 'Tutar', 'Komisyon', 'K/Z', 'Not'], txs.map(t => [t.date, t.coin, t.type === 'buy' ? 'Alış' : 'Satış', fmtNum(t.qty), fmtTL(t.price), fmtTL(t.total), fmtTL(t.fee || 0), t.type === 'sell' ? fmtTL(t._realized) : '', esc(t.note || '')]));
    h += '<p class="note">Bu rapor yalnızca bilgilendirme amaçlıdır, yatırım tavsiyesi değildir.</p>';
    $('#print').innerHTML = h; setTimeout(() => window.print(), 50);
  };

  /* ---------- Yönlendirme ---------- */
  function renderTop() {
    const b = $('#refresh'); if (b) b.innerHTML = `<span class="${loading ? 'spin' : ''}" style="display:inline-block">↻</span>`;
    const n = $('#bell'); if (n) { const cnt = C.notices(state, C.summary(state), today()).length; n.innerHTML = '🔔' + (cnt ? '<span class="dot"></span>' : ''); }
  }
  function render() {
    const parts = (location.hash.replace(/^#\/?/, '') || 'panel').split('/');
    const r = routes[parts[0]] ? parts[0] : 'panel';
    const pv = window.CP_PREVIEW ? '<div class="notice warn"><div>🧪</div><div class="t2"><b>Test sürümü.</b> Fiyatlar ÖRNEK verilerdir, gerçek değildir. Excel, PDF, yedek ve bildirimler burada çalışmaz; GitHub Pages sürümünde çalışır. Girdiğin veriler kalıcı olmayabilir.</div></div>' : '';
    $('#view').innerHTML = pv + `<div class="view">${routes[r](parts[1] ? decodeURIComponent(parts[1]) : undefined)}</div>`;
    const tab = { coin: 'panel', coinler: 'diger', grafikler: 'diger', risk: 'diger', uyarilar: 'diger', rapor: 'diger', ayarlar: 'diger' }[r] || r;
    document.querySelectorAll('.nav a').forEach(a => a.classList.toggle('on', a.dataset.r === tab));
    $('#fab').style.display = (r === 'panel' || r === 'islemler') ? '' : 'none';
    renderTop();
  }
  let lastRoute = '';
  window.addEventListener('hashchange', () => { render(); if (lastRoute !== location.hash) window.scrollTo(0, 0); lastRoute = location.hash; });

  load(); render();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  $('#refresh').onclick = () => refreshPrices();
  $('#bell').onclick = () => { location.hash = '#/uyarilar'; };
  $('#fab').onclick = () => CP.txForm();
  if (Date.now() - state.prices.ts > 60000) refreshPrices(true); else pushNotices();
  setInterval(() => { if (document.visibilityState === 'visible') refreshPrices(true); }, 5 * 60000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Date.now() - state.prices.ts > 5 * 60000) refreshPrices(true); });
  window.addEventListener('online', () => refreshPrices(true));
  CP._state = () => state; CP._refresh = refreshPrices; // test kancası
})();

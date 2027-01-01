/* Kharcha UI. Runs in a desktop browser (preview, data from the local preview server) and inside the Android WebView
   (data from window.KharchaNative). All SMS-derived text is untrusted: always render through esc(). */
(function () {
  'use strict';
  const K = window.KharchaCore;
  const Native = window.KharchaNative || null;
  const DAY = 864e5;

  // ---------- Storage ----------
  const store = {
    get(key, fallback) {
      try { return JSON.parse(localStorage.getItem('kharcha.' + key)) ?? fallback; } catch { return fallback; }
    },
    set(key, value) { localStorage.setItem('kharcha.' + key, JSON.stringify(value)); },
  };
  let labels = store.get('labels', {});
  let overrides = store.get('overrides', {});
  let hints = store.get('hints', {});
  let aiCats = store.get('aiCats', {});
  // The API key is kept separately and is never included in label backups
  let aiKey = store.get('aiKey', '');
  const ai = { busy: false, error: null, lastAsked: 0 };
  const settings = Object.assign({ months: 6, showMoneyIn: false, countInvestments: false }, store.get('settings', {}));
  const REVIEW_MIN = 2000;

  // One-time import of labels saved by the earlier native version of the app
  if (Native && Native.getLegacyLabels && !store.get('migrated', false)) {
    try {
      const legacy = JSON.parse(Native.getLegacyLabels() || '{}');
      for (const [k, v] of Object.entries(legacy.payees || {})) if (!labels[k]) labels[k] = v;
      for (const [k, v] of Object.entries(legacy.overrides || {})) if (!overrides[k]) overrides[k] = v;
      store.set('labels', labels);
      store.set('overrides', overrides);
    } catch (e) { /* nothing to migrate */ }
    store.set('migrated', true);
  }

  // ---------- Data source ----------
  const source = Native ? {
    kind: 'phone',
    async sms(since) { return JSON.parse(Native.getSms(since)); },
    async notifications(since) { return Native.getNotifications ? JSON.parse(Native.getNotifications(since)) : []; },
    async contacts() { return Native.getContacts ? JSON.parse(Native.getContacts()) : null; },
  } : {
    kind: 'preview',
    async sms(since) { const r = await fetch('/api/sms?since=' + since); if (!r.ok) throw new Error('No SMS data'); return r.json(); },
    async notifications(since) { const r = await fetch('/api/notifications?since=' + since); return r.ok ? r.json() : []; },
    async contacts() { const r = await fetch('/api/contacts'); return r.ok ? r.json() : null; },
  };

  // ---------- State ----------
  const state = {
    tab: 'overview',
    month: monthKey(new Date()),
    filter: null,
    sort: { key: 'amount', dir: 'desc' },
    query: '',
    raw: null,
    notifs: [],
    txns: [],
    unread: [],
    error: null,
  };

  function monthKey(d) { return d.getFullYear() * 12 + d.getMonth(); }
  function monthDate(k) { return new Date(Math.floor(k / 12), k % 12, 1); }
  const fmtMonth = (k, opts) => monthDate(k).toLocaleDateString('en-IN', opts || { month: 'long', year: 'numeric' });
  const txMonth = (t) => monthKey(new Date(t.date));

  function rupees(n, dec) {
    const d = dec === undefined ? n % 1 !== 0 : dec;
    return '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: d ? 2 : 0, maximumFractionDigits: d ? 2 : 0 });
  }
  function short(n) {
    if (n >= 1e7) return '₹' + (n / 1e7).toFixed(1).replace(/\.0$/, '') + 'Cr';
    if (n >= 1e5) return '₹' + (n / 1e5).toFixed(1).replace(/\.0$/, '') + 'L';
    if (n >= 1e3) return '₹' + (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'k';
    return '₹' + Math.round(n);
  }
  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  const pct = (part, whole) => { const v = whole ? (part / whole) * 100 : 0; return v > 0 && v < 1 ? '<1%' : Math.round(v) + '%'; };
  // ---------- Your own categories: added to the shared list so filters, charts and the sheet pick them up ----------
  let customCats = store.get('customCats', []);
  const walletManual = store.get('walletManual', {});
  const CUSTOM_COLORS = ['#00838F', '#AD1457', '#6A1B9A', '#EF6C00', '#2E7D32', '#283593', '#4E342E', '#C62828'];
  function registerCustomCats() {
    for (let i = K.CATEGORIES.length - 1; i >= 0; i--) if (K.CATEGORIES[i].custom) K.CATEGORIES.splice(i, 1);
    for (const k of Object.keys(K.CATEGORY_BY_NAME)) if (K.CATEGORY_BY_NAME[k].custom) delete K.CATEGORY_BY_NAME[k];
    const at = K.CATEGORIES.findIndex((c) => c.name === 'Other');
    customCats.forEach((c, i) => {
      const cat = { name: c.name, icon: '🏷️', color: CUSTOM_COLORS[i % CUSTOM_COLORS.length], custom: true };
      K.CATEGORIES.splice(at + i, 0, cat);
      K.CATEGORY_BY_NAME[c.name] = cat;
    });
  }
  registerCustomCats();
  const findCat = (name) => K.CATEGORIES.find((c) => c.name.toLowerCase() === name.toLowerCase());
  function addCategory(name) {
    const existing = findCat(name);
    if (existing) return existing.name;
    customCats.push({ name });
    store.set('customCats', customCats);
    registerCustomCats();
    return name;
  }
  function renameCategory(from, to) {
    const existing = findCat(to);
    if (existing && existing.name !== from) { toast(`"${existing.name}" already exists`); return null; }
    customCats.forEach((c) => { if (c.name === from) c.name = to; });
    for (const l of Object.values(labels)) if (l.category === from) l.category = to;
    for (const k of Object.keys(overrides)) if (overrides[k] === from) overrides[k] = to;
    if (state.filter === from) state.filter = to;
    store.set('customCats', customCats); store.set('labels', labels); store.set('overrides', overrides);
    registerCustomCats();
    return to;
  }

  const catInfo = (name) => K.CATEGORY_BY_NAME[name] || { name: name || 'Needs a label', icon: '❓', color: '#9E9E9E' };
  const isSpend = (t) => t.direction === 'debit' && !K.NOT_SPENDING.has(t.category) && (settings.countInvestments || t.category !== 'Investments');

  // ---------- Loading ----------
  async function load() {
    const since = Date.now() - settings.months * 31 * DAY;
    try {
      if (Native && Native.hasSmsPermission && !Native.hasSmsPermission()) { state.raw = null; state.needsPermission = true; render(); return; }
      state.needsPermission = false;
      const [sms, notifs, contacts] = await Promise.all([
        source.sms(since), source.notifications(since).catch(() => []), source.contacts().catch(() => null),
      ]);
      state.raw = sms;
      state.loadedAt = Date.now();
      state.notifs = notifs;
      state.contacts = contacts && contacts.length ? contacts : null;
      state.error = null;
      recompute();
      openFromNotification();
    } catch (e) {
      state.error = e.message || String(e);
      render();
    }
  }

  function recompute() {
    if (!state.raw) return render();
    const r = K.buildTransactions(state.raw, labels, overrides, { hints, notifications: state.notifs, contacts: state.contacts, aiCats });
    if (Object.keys(r.newHints).some((k) => hints[k] !== r.newHints[k])) {
      hints = Object.assign(hints, r.newHints);
      store.set('hints', hints);
    }
    if (applyQuickLabels(r.txns)) return recompute();
    state.txns = r.txns;
    state.unread = r.unread;
    publishQuickProfile();
    render();
    maybeAskAi();
  }

  // ---------- "You just spent" notifications (phone only) ----------
  // Categories tapped on a notification are queued natively and applied here as one-off fixes
  function applyQuickLabels(txns) {
    if (!Native || !Native.getQuickLabels) return false;
    let pending = [];
    try { pending = JSON.parse(Native.getQuickLabels() || '[]'); } catch (e) { return false; }
    if (!pending.length) return false;
    const matches = K.matchQuickLabels(txns, pending);
    // A category typed in the notification may be new, or an existing one in different case
    for (const m of matches) overrides[m.txnId] = addCategory(m.category);
    // Drop matched ones, and unmatched ones older than 3 days (SMS outside the history window or deleted)
    const done = new Set(matches.map((m) => m.id));
    pending.forEach((p) => { if (Date.now() - p.time > 3 * DAY) done.add(p.id); });
    if (done.size) Native.ackQuickLabels(JSON.stringify([...done]));
    if (!matches.length) return false;
    store.set('overrides', overrides);
    return true;
  }

  // Tapping a spend notification opens that payment, so any category (or a new one) can be picked
  function openFromNotification() {
    if (!Native || !Native.takeOpenRequest) return;
    let req;
    try { req = JSON.parse(Native.takeOpenRequest() || 'null'); } catch (e) { return; }
    if (!req || !req.amount) return;
    const t = state.txns
      .filter((x) => x.direction === 'debit' && Math.abs(x.amount - req.amount) < 0.01 && Math.abs(x.date - req.time) < 20 * 60 * 1000)
      .sort((a, b) => Math.abs(a.date - req.time) - Math.abs(b.date - req.time))[0];
    if (!t) return toast(`Couldn't find the ${rupees(req.amount)} payment yet. Pull it up in Transactions.`);
    state.month = txMonth(t);
    state.tab = 'txns';
    state.filter = null;
    render();
    openSheet(t.id);
  }

  // Tells the phone which buttons to offer: your most-used categories, and what known payees usually are
  function publishQuickProfile() {
    if (!Native || !Native.setQuickProfile) return;
    const counts = {};
    const known = {};
    const recent = Date.now() - 90 * DAY;
    for (const t of state.txns) {
      if (!isSpend(t) || t.category === K.CAT.UPI) continue;
      if (t.date > recent) counts[t.category] = (counts[t.category] || 0) + 1;
      if (t.payee && !/^\*/.test(t.payee)) known[K.quickKey(t.payee)] = t.category;
    }
    const top = Object.entries(counts).sort((a, b) => b[1] - a[1]).map((x) => x[0]);
    for (const c of ['Food & drinks', 'Groceries', 'Shopping', 'Travel', 'Other']) if (!top.includes(c)) top.push(c);
    try { Native.setQuickProfile(JSON.stringify({ top: top.slice(0, 6), known })); } catch (e) { /* older app build */ }
  }

  // ---------- Gemini (optional): categorise unknown business names. Sends payee names only. ----------
  const AI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash'];
  const AI_BATCH = 40;

  async function maybeAskAi(force) {
    if (!aiKey || ai.busy) return;
    const todo = K.aiCandidates(state.txns, aiCats).slice(0, AI_BATCH);
    if (!todo.length) return;
    if (!force && ai.error) return; // don't retry automatically after a failure
    ai.busy = true;
    ai.error = null;
    if (state.tab === 'settings') render();
    try {
      const results = await askGemini(todo.map((x) => x.name));
      todo.forEach((x, i) => {
        const r = results.find((y) => y.i === i);
        // Remember "no idea" answers too, so the same name isn't sent again
        aiCats[x.key] = r && r.category !== 'Unknown' ? { category: r.category, merchant: r.merchant || null } : { category: null };
      });
      store.set('aiCats', aiCats);
      ai.lastAsked += todo.length;
      toast(`AI sorted ${results.filter((r) => r.category !== 'Unknown').length} of ${todo.length} new payees`);
    } catch (e) {
      ai.error = e.message || String(e);
    } finally {
      ai.busy = false;
    }
    recompute();
  }

  async function callGemini(prompt, responseSchema, temperature) {
    const body = {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: temperature ?? 0, responseMimeType: 'application/json', responseSchema },
    };
    let lastErr;
    for (const model of AI_MODELS) {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': aiKey },
        body: JSON.stringify(body),
      });
      if (res.status === 404) { lastErr = new Error('Model not available: ' + model); continue; }
      if (!res.ok) {
        const msg = (await res.json().catch(() => ({}))).error?.message || res.statusText;
        throw new Error(res.status === 429 ? 'Free-tier limit reached, try again later' : `Gemini error ${res.status}: ${msg}`);
      }
      const data = await res.json();
      return JSON.parse(data.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || 'null');
    }
    throw lastErr;
  }

  async function askGemini(names) {
    const cats = K.CATEGORIES.filter((c) => !c.custom).map((c) => c.name).filter((c) => !K.NOT_SPENDING.has(c) && c !== K.CAT.UPI && c !== K.CAT.PEOPLE);
    const prompt = 'You categorise payees from Indian bank and UPI transactions. For each numbered payee name, ' +
      'give the most likely spending category and a short, clean merchant name. Use "Unknown" if you cannot tell.\n' +
      'Categories: ' + cats.join(', ') + '\n\nPayees:\n' + names.map((n, i) => `${i}. ${n}`).join('\n');
    const body = {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0,
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              i: { type: 'INTEGER' },
              merchant: { type: 'STRING' },
              category: { type: 'STRING', enum: [...cats, 'Unknown'] },
            },
            required: ['i', 'category'],
          },
        },
      },
    };
    let lastErr;
    for (const model of AI_MODELS) {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': aiKey },
        body: JSON.stringify(body),
      });
      if (res.status === 404) { lastErr = new Error('Model not available: ' + model); continue; }
      if (!res.ok) {
        const msg = (await res.json().catch(() => ({}))).error?.message || res.statusText;
        throw new Error(res.status === 429 ? 'Free-tier limit reached, try again later' : `Gemini error ${res.status}: ${msg}`);
      }
      const data = await res.json();
      const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '[]';
      const parsed = JSON.parse(text);
      return Array.isArray(parsed) ? parsed.filter((r) => Number.isInteger(r.i) && r.i >= 0 && r.i < names.length) : [];
    }
    throw lastErr;
  }

  // ---------- Rendering ----------
  const $view = document.getElementById('view');

  function render() {
    document.querySelectorAll('.tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.tab === state.tab));
    document.getElementById('month-label').textContent = fmtMonth(state.month, { month: 'short', year: 'numeric' });
    document.querySelector('[data-action="next-month"]').disabled = state.month >= monthKey(new Date());
    document.querySelector('.month-switch').style.visibility = state.tab === 'overview' || state.tab === 'txns' ? 'visible' : 'hidden';

    const toReview = groupReview().filter((g) => g.total >= REVIEW_MIN).length;
    const badge = document.getElementById('label-badge');
    badge.hidden = !toReview;
    badge.textContent = toReview > 99 ? '99+' : toReview;

    if (state.needsPermission) return renderPermission();
    if (state.error) {
      $view.innerHTML = `<div class="empty">Couldn't load SMS: ${esc(state.error)}</div>`;
      return;
    }
    if (!state.raw) return;
    const html = { overview: renderOverview, txns: renderTxns, review: renderReview, settings: renderSettings }[state.tab]();
    $view.innerHTML = html;
    // Keep the selected month in view in the scrollable bar chart
    const bars = $view.querySelector('.bars');
    const sel = bars && bars.querySelector('.bar.sel');
    if (sel) bars.scrollLeft = sel.offsetLeft - (bars.clientWidth - sel.offsetWidth) / 2;
    const chips = $view.querySelector('.chips');
    const chip = chips && chips.querySelector('.chip.on');
    if (chip) chips.scrollLeft = chip.offsetLeft - 16;
  }

  function renderPermission() {
    $view.innerHTML = `
      <div class="card" style="text-align:center;margin-top:40px">
        <div style="font-size:44px">📩</div>
        <h3 style="justify-content:center">Let Kharcha read bank SMS</h3>
        <p style="color:var(--muted);font-size:14px">Kharcha reads your bank and UPI SMS to track spending automatically.
        Everything stays on this phone. Nothing is uploaded anywhere.</p>
        <button class="btn primary" data-action="grant-sms">Allow SMS access</button>
        <p style="color:var(--muted);font-size:12px;margin-top:14px">Blocked? Open App info → ⋮ → <b>Allow restricted settings</b>, then Permissions → SMS → Allow.</p>
        <button class="btn" data-action="app-settings">Open App info</button>
      </div>`;
  }

  function monthStats(k) {
    const list = state.txns.filter((t) => txMonth(t) === k);
    const spend = list.filter(isSpend);
    return {
      list,
      spend,
      spent: spend.reduce((a, t) => a + t.amount, 0),
      moneyIn: list.filter((t) => t.direction === 'credit').reduce((a, t) => a + t.amount, 0),
    };
  }

  function renderOverview() {
    const m = monthStats(state.month);
    const prev = monthStats(state.month - 1);
    const delta = prev.spent > 0 ? Math.round(((m.spent - prev.spent) / prev.spent) * 100) : null;
    // Colour by pace vs the 3-month average. For the current month, project spend to a full month.
    const history = [1, 2, 3].map((i) => monthStats(state.month - i).spent).filter((x) => x > 0);
    const avg3 = history.length ? history.reduce((a, x) => a + x, 0) / history.length : 0;
    const dim = new Date(monthDate(state.month).getFullYear(), monthDate(state.month).getMonth() + 1, 0).getDate();
    const elapsed = state.month === monthKey(new Date()) ? new Date().getDate() : dim;
    const projected = elapsed < dim ? (m.spent / elapsed) * dim : m.spent;
    const ratio = avg3 ? projected / avg3 : null;
    const tone = ratio === null ? 'neutral' : ratio > 1.1 ? 'bad' : ratio > 0.95 ? 'warn' : 'good';
    const toneText = ratio === null ? '' : elapsed < dim
      ? `On pace for ${short(projected)} · avg ${short(avg3)}`
      : `${ratio >= 1 ? Math.round((ratio - 1) * 100) + '% above' : Math.round((1 - ratio) * 100) + '% below'} your 3-month avg ${short(avg3)}`;
    const byCat = {};
    for (const t of m.spend) {
      const c = t.category || 'Needs a label';
      byCat[c] = byCat[c] || { amount: 0, count: 0 };
      byCat[c].amount += t.amount;
      byCat[c].count++;
    }
    const cats = Object.entries(byCat).sort((a, b) => b[1].amount - a[1].amount);
    const needs = groupReview().filter((g) => g.total >= REVIEW_MIN);
    const needAmt = needs.reduce((a, g) => a + g.total, 0);
    const balances = Object.entries(K.walletBalances(state.txns, walletManual));

    // Every month in the loaded history (at least 6), scrollable sideways
    const thisMonth = monthKey(new Date());
    const first = Math.min(thisMonth - 5, state.month, ...state.txns.map(txMonth));
    const months = [];
    for (let k = first; k <= thisMonth; k++) months.push({ k, spent: monthStats(k).spent });
    const max = Math.max(1, ...months.map((x) => x.spent));
    const daysInMonth = new Date(monthDate(state.month).getFullYear(), monthDate(state.month).getMonth() + 1, 0).getDate();
    const isCurrent = state.month === monthKey(new Date());
    const daysElapsed = isCurrent ? new Date().getDate() : daysInMonth;

    const topPayees = Object.values(m.spend.reduce((acc, t) => {
      const k = t.name;
      acc[k] = acc[k] || { name: t.name, category: t.category, amount: 0, count: 0 };
      acc[k].amount += t.amount;
      acc[k].count++;
      return acc;
    }, {})).sort((a, b) => b.amount - a.amount).slice(0, 5);

    return `
      <div class="card hero ${tone}">
        <div class="label">Spent in ${esc(fmtMonth(state.month, { month: 'long' }))}</div>
        <div class="big">${rupees(m.spent, false)}</div>
        ${toneText ? `<span class="delta">${{ good: '✓', warn: '●', bad: '▲' }[tone]} ${esc(toneText)}</span>` : delta === null ? '' : `<span class="delta">${delta >= 0 ? '▲' : '▼'} ${Math.abs(delta)}% vs ${esc(fmtMonth(state.month - 1, { month: 'short' }))}</span>`}
        <div class="row">
          ${balances.map(([w, b]) => `<button class="pill" data-wallet="${esc(w)}">${esc(w.replace(' balance', ''))} ✎<b>${rupees(b.balance, false)}</b><small class="asof">${shortAge(b.date)}</small></button>`).join('')}
          ${settings.showMoneyIn ? `<div class="pill">Money in<b>${rupees(m.moneyIn, false)}</b></div>` : ''}
          <div class="pill">Daily average<b>${rupees(m.spent / Math.max(1, daysElapsed), false)}</b></div>
          ${cats.length ? `<button class="pill" data-cat="${esc(cats[0][0])}">Biggest ›<b>${esc(cats[0][0].split(' ')[0])} ${short(cats[0][1].amount)}</b></button>` : ''}
        </div>
      </div>
      ${freshLine()}
      ${needs.length ? `
        <button class="banner" data-tab-go="review">
          <span class="e">🏷️</span>
          <span><b>${needs.length} big payment${needs.length > 1 ? 's' : ''}</b> auto-sorted (${rupees(needAmt, false)}). Quick check?</span>
          <span class="go">›</span>
        </button>` : ''}
      <div class="card">
        <h3>Monthly spending <small>swipe · tap a month</small></h3>
        <div class="bars">
          ${months.map((x) => `
            <button class="bar ${x.k === state.month ? 'sel' : ''}" data-month="${x.k}" ${x.k > monthKey(new Date()) ? 'disabled' : ''}>
              <span class="amt">${x.spent ? short(x.spent) : ''}</span>
              <span class="col" style="height:${Math.max(3, (x.spent / max) * 100)}%"></span>
              <span class="m">${esc(fmtMonth(x.k, { month: 'short' }))}${new Date(monthDate(x.k)).getMonth() === 0 || x.k === first ? `<i>${monthDate(x.k).getFullYear() % 100}</i>` : ''}</span>
            </button>`).join('')}
        </div>
      </div>
      <div class="card">
        <h3>Where it went ${cats.length ? '<small>tap a colour · centre for details</small>' : ''}</h3>
        ${cats.length ? `
          <div class="donut-wrap">
            <button class="donut-btn" data-action="breakdown" aria-label="Detailed breakdown">${donut(cats.map(([c, v]) => ({ color: catInfo(c).color, value: v.amount, cat: c })), m.spent, 'data-cat')}</button>
            <div class="legend">
              ${cats.slice(0, 6).map(([c, v]) => `
                <button class="li" data-cat="${esc(c)}"><span class="dot" style="background:${catInfo(c).color}"></span>
                <span class="nm">${esc(c)}</span><span class="pc">${pct(v.amount, m.spent)}</span></button>`).join('')}
            </div>
          </div>` : '<div class="empty">No spending this month.</div>'}
      </div>
      ${cats.length ? `
      <div class="card">
        <h3>By category</h3>
        ${cats.map(([c, v]) => {
          const ci = catInfo(c);
          return `
          <button class="cat-row" data-cat="${esc(c)}">
            <span class="avatar" style="background:${ci.color}22">${ci.icon}</span>
            <span class="info">
              <span class="top"><span>${esc(c)}</span><span>${rupees(v.amount, false)}</span></span>
              <span class="meter"><i style="width:${(v.amount / m.spent) * 100}%;background:${ci.color}"></i></span>
              <span class="sub">${v.count} payment${v.count > 1 ? 's' : ''} · ${pct(v.amount, m.spent)}</span>
            </span>
          </button>`;
        }).join('')}
      </div>` : ''}
      ${insightsCard(state.month)}
      ${prepaidCard(m)}
      ${topPayees.length ? `
      <div class="card">
        <h3>Top payees</h3>
        ${topPayees.map((p) => `
          <div class="cat-row">
            ${avatar(p.name, p.category)}
            <span class="info"><span class="top"><span>${esc(p.name)}</span><span>${rupees(p.amount, false)}</span></span>
            <span class="sub">${esc(p.category || 'Needs a label')} · ${p.count}×</span></span>
          </div>`).join('')}
      </div>` : ''}
      <p class="empty" style="padding:8px 0 0;font-size:12px">Excludes card bill payments, transfers between your own accounts, investments, and gift card / wallet loads (counted when you spend the balance).</p>`;
  }

  // ---------- Insights ----------
  const PEOPLE_SOURCES = new Set(['person', 'contact']);
  let insights = store.get('insights', {});
  const tips = { busy: false, error: null };

  function spendByCat(list) {
    const o = {};
    for (const t of list) { const c = t.category || 'Other'; o[c] = (o[c] || 0) + t.amount; }
    return o;
  }

  /** Facts computed on-device. Also the only data sent to Gemini (totals; payee names only for businesses). */
  function insightFacts(k) {
    const m = monthStats(k);
    const prevMonths = [1, 2, 3].map((i) => monthStats(k - i)).filter((x) => x.spent > 0);
    const cur = spendByCat(m.spend);
    const avg = {};
    for (const pm of prevMonths) for (const [c, v] of Object.entries(spendByCat(pm.spend))) avg[c] = (avg[c] || 0) + v / prevMonths.length;
    const small = m.spend.filter((t) => t.amount < 200);
    const upi = m.spend.filter((t) => t.category === K.CAT.UPI);
    const merchants = {};
    for (const t of m.spend) {
      if (PEOPLE_SOURCES.has(t.source) || t.category === K.CAT.PEOPLE || K.isOpaque(t.payee)) continue;
      // Never send account numbers, references or IDs: only plain business names
      if (/[*\/@#]|\d{4,}|\b(a\/?c|ach|nach|ref)\b/i.test(t.name) || /\b(?=\w*\d)(?=\w*[a-z])\w{8,}\b/i.test(t.name)) continue;
      merchants[t.name] = (merchants[t.name] || 0) + t.amount;
    }
    const isCurrent = k === monthKey(new Date());
    const daysInMonth = new Date(monthDate(k).getFullYear(), monthDate(k).getMonth() + 1, 0).getDate();
    return {
      month: fmtMonth(k),
      daysCovered: isCurrent ? new Date().getDate() : daysInMonth,
      daysInMonth,
      spent: Math.round(m.spent),
      categories: Object.entries(cur).sort((a, b) => b[1] - a[1]).map(([c, v]) => ({ category: c, amount: Math.round(v), avgPrev3Months: Math.round(avg[c] || 0) })),
      smallPayments: { count: small.length, total: Math.round(small.reduce((a, t) => a + t.amount, 0)) },
      everydayUpi: { count: upi.length, total: Math.round(upi.reduce((a, t) => a + t.amount, 0)) },
      topBusinesses: Object.entries(merchants).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, amount]) => ({ name, amount: Math.round(amount) })),
      transfersToPeople: Math.round(cur[K.CAT.PEOPLE] || 0),
    };
  }

  function localInsights(f) {
    const out = [];
    if (!f.spent) return out;
    const top3 = f.categories.slice(0, 3);
    out.push(`🏆 <b>${top3.map((c) => esc(c.category)).join(', ')}</b> make up ${pct(top3.reduce((a, c) => a + c.amount, 0), f.spent)} of spending.`);
    const ups = f.categories.filter((c) => c.avgPrev3Months > 0 && c.amount - c.avgPrev3Months > 1000)
      .sort((a, b) => (b.amount - b.avgPrev3Months) - (a.amount - a.avgPrev3Months));
    if (ups[0]) out.push(`📈 <b>${esc(ups[0].category)}</b> is ${rupees(ups[0].amount - ups[0].avgPrev3Months, false)} above your 3-month average.`);
    const downs = f.categories.filter((c) => c.avgPrev3Months - c.amount > 1000).sort((a, b) => (b.avgPrev3Months - b.amount) - (a.avgPrev3Months - a.amount));
    if (downs[0]) out.push(`📉 <b>${esc(downs[0].category)}</b> is ${rupees(downs[0].avgPrev3Months - downs[0].amount, false)} below average. Nice.`);
    if (f.smallPayments.count >= 10) out.push(`🪙 <b>${f.smallPayments.count} small payments</b> under ₹200 added up to ${rupees(f.smallPayments.total, false)}.`);
    if (f.everydayUpi.total > 0) out.push(`📲 <b>Everyday UPI</b>: ${f.everydayUpi.count} payments, ${rupees(f.everydayUpi.total, false)}. Labelling the biggest ones in Review sharpens this.`);
    return out;
  }

  function insightsCard(k) {
    const f = insightFacts(k);
    const local = localInsights(f);
    if (!local.length) return '';
    const saved = insights[k];
    const stale = saved && saved.spent !== f.spent;
    return `
      <div class="card insights">
        <h3>Insights <small>${esc(fmtMonth(k, { month: 'short' }))}</small></h3>
        ${local.map((l) => `<div class="ins">${l}</div>`).join('')}
        <div class="ai-tips">
          ${saved ? `
            <div class="ai-head">✨ AI suggestions${stale ? ' <small>(data changed since)</small>' : ''}</div>
            <p class="ai-sum">${esc(saved.summary)}</p>
            ${saved.tips.map((t) => `<div class="tip"><b>${esc(t.title)}</b>${t.saving ? `<span class="save">save ~${rupees(t.saving, false)}/mo</span>` : ''}<p>${esc(t.detail)}</p></div>`).join('')}` : ''}
          ${!aiKey ? `<p class="muted-s">Add a Gemini key in Settings for personalised suggestions.</p>`
            : tips.busy ? `<p class="muted-s">⏳ Thinking…</p>`
            : `${tips.error ? `<p class="muted-s">⚠️ ${esc(tips.error)}</p>` : ''}
               <button class="btn ${saved ? '' : 'primary'}" data-action="ai-tips" data-k="${k}">${saved ? '↻ Refresh suggestions' : '✨ Get AI suggestions'}</button>
               <p class="muted-s">Sends category totals and business names only — no people, accounts or SMS.</p>`}
        </div>
      </div>`;
  }

  async function getTips(k) {
    const f = insightFacts(k);
    tips.busy = true; tips.error = null; render();
    try {
      const prompt = 'You are a practical personal-finance coach for someone in India. Based only on the spending summary below, ' +
        'write a 1-2 sentence plain-English summary of where the money went, then 3-5 specific, realistic suggestions to spend less ' +
        'or spend smarter. Refer to actual categories and amounts. Treat Rent, EMI & loans, Insurance and Investments as fixed or ' +
        'good unless clearly unusual. Be concise. Amounts are in INR. "avgPrev3Months" is 0 when there is no history. ' +
        (f.daysCovered < f.daysInMonth ? `The month is in progress (${f.daysCovered} of ${f.daysInMonth} days).` : '') +
        '\n\n' + JSON.stringify(f);
      const r = await callGemini(prompt, {
        type: 'OBJECT',
        properties: {
          summary: { type: 'STRING' },
          tips: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
            title: { type: 'STRING' }, detail: { type: 'STRING' }, saving: { type: 'INTEGER' },
          }, required: ['title', 'detail'] } },
        },
        required: ['summary', 'tips'],
      }, 0.4);
      insights[k] = { summary: String(r.summary || ''), tips: (r.tips || []).slice(0, 5), spent: f.spent, at: Date.now() };
      store.set('insights', insights);
    } catch (e) {
      tips.error = e.message || String(e);
    } finally {
      tips.busy = false;
      render();
    }
  }

  const shortAge = (d) => {
    const days = Math.floor((Date.now() - d) / DAY);
    return days < 1 ? 'today' : `${new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`;
  };
  // "Checked 2 min ago · newest bank SMS 1:47 pm": how current the numbers are; tap to re-read
  function freshLine() {
    if (!state.loadedAt) return '';
    const last = state.txns.reduce((a, t) => Math.max(a, t.date), 0);
    const ago = Math.round((Date.now() - state.loadedAt) / 60000);
    const checked = ago < 1 ? 'just now' : ago < 60 ? `${ago} min ago` : new Date(state.loadedAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
    const when = (d) => {
      const day = new Date(d).toDateString() === new Date().toDateString() ? 'today'
        : new Date(d).toDateString() === new Date(Date.now() - DAY).toDateString() ? 'yesterday'
        : new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
      return `${new Date(d).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })} ${day}`;
    };
    return `<button class="fresh" data-action="refresh">🔄 SMS checked ${checked}${last ? ` · newest payment ${when(last)}` : ''}</button>`;
  }

  function walletNote(b) {
    const d = esc(new Date(b.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }));
    return b.source === 'manual' ? `you set it on ${d}` : `from Amazon's SMS on ${d}`;
  }

  // Amazon sends no SMS for gift-card adds and many payments, so let the user type the real balance
  function openWalletSheet(w) {
    const b = K.walletBalances(state.txns, walletManual)[w];
    const root = document.getElementById('sheet-root');
    root.innerHTML = `
      <div class="scrim"><div class="sheet" role="dialog" aria-modal="true">
        <div class="grab"></div>
        <h2>${esc(w)}</h2>
        <div class="src">${b ? `Showing ${rupees(b.balance)}, ${walletNote(b)}.` : ''}
          Amazon only texts your balance after some payments, not when a gift card is added. Open Amazon → Amazon Pay and type what it shows.</div>
        <label class="f">Balance in the Amazon app</label>
        <input type="text" inputmode="decimal" id="wallet-amt" placeholder="e.g. 9,875.50" autocomplete="off">
        <div class="actions"><button class="btn" data-action="close-sheet">Cancel</button><button class="btn primary" id="wallet-save">Save</button></div>
      </div></div>`;
    const sheet = root.querySelector('.sheet');
    const input = sheet.querySelector('#wallet-amt');
    setTimeout(() => input.focus(), 50);
    const save = () => {
      const v = parseFloat(input.value.replace(/[₹,\s]/g, ''));
      if (!(v >= 0)) return toast('Type the balance, e.g. 9875.50');
      walletManual[w] = { balance: v, date: Date.now() };
      store.set('walletManual', walletManual);
      closeSheet(); toast('Balance updated'); render();
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
    sheet.addEventListener('click', (e) => {
      if (e.target.closest('#wallet-save')) save();
      if (e.target.closest('button[data-action="close-sheet"]')) closeSheet();
      e.stopPropagation();
    });
  }

  function prepaidCard(m) {
    const loads = m.list.filter((t) => t.category === K.CAT.LOAD && t.direction === 'debit');
    const fromWallet = m.list.filter((t) => t.wallet && isSpend(t));
    const balances = Object.entries(K.walletBalances(state.txns, walletManual));
    if (!loads.length && !fromWallet.length && !balances.length) return '';
    const loaded = loads.reduce((a, t) => a + t.amount, 0);
    const used = fromWallet.reduce((a, t) => a + t.amount, 0);
    return `
      <div class="card">
        <h3>Gift cards & wallets <small>counted when spent</small></h3>
        <div class="cat-row"><span class="avatar" style="background:#78909c22">👛</span>
          <span class="info"><span class="top"><span>Loaded this month</span><span>${rupees(loaded, false)}</span></span>
          <span class="sub">${loads.length} load${loads.length === 1 ? '' : 's'} · not counted as spending</span></span></div>
        <div class="cat-row"><span class="avatar" style="background:#8e24aa22">🛍️</span>
          <span class="info"><span class="top"><span>Spent from balance</span><span>${rupees(used, false)}</span></span>
          <span class="sub">${fromWallet.length} payment${fromWallet.length === 1 ? '' : 's'} · included in spending</span></span></div>
        ${balances.map(([w, b]) => `
        <div class="cat-row"><span class="avatar" style="background:#1b8a5a22">💳</span>
          <span class="info"><span class="top"><span>${esc(w)} left</span><span>${rupees(b.balance)}</span></span>
          <span class="sub">${walletNote(b)} · <button class="linkbtn" data-wallet="${esc(w)}" style="padding:0">Update</button></span></span></div>`).join('')}
      </div>`;
  }

  // parts: [{ color, value, cat }]; with attr set (data-cat / data-bd-cat) each slice opens its category
  function donut(parts, total, attr) {
    const r = 52, c = 2 * Math.PI * r;
    let off = 0;
    const segs = parts.map((p) => {
      const len = (p.value / total) * c;
      const s = `<circle ${attr && p.cat ? `${attr}="${esc(p.cat)}" class="slice"` : ''} r="${r}" cx="66" cy="66" fill="none" stroke="${p.color}" stroke-width="20"
        stroke-dasharray="${Math.max(0, len - 1.5)} ${c}" stroke-dashoffset="${-off}" transform="rotate(-90 66 66)"/>`;
      off += len;
      return s;
    }).join('');
    return `<svg class="donut" viewBox="0 0 132 132">${segs}
      <text x="66" y="62" text-anchor="middle" font-size="11" opacity=".6">Spent</text>
      <text x="66" y="80" text-anchor="middle" font-size="16" font-weight="700">${short(total)}</text></svg>`;
  }

  // Detailed "Where it went": every category, with change vs last month and the 3-month average
  function openBreakdown() {
    const m = monthStats(state.month);
    const group = (list) => list.reduce((o, t) => {
      const c = t.category || 'Needs a label';
      (o[c] = o[c] || { amount: 0, count: 0 }).amount += t.amount;
      o[c].count++;
      return o;
    }, {});
    const cur = group(m.spend);
    const prev = group(monthStats(state.month - 1).spend);
    const past = [1, 2, 3].map((i) => group(monthStats(state.month - i).spend));
    const cats = Object.entries(cur).sort((a, b) => b[1].amount - a[1].amount);
    const root = document.getElementById('sheet-root');
    root.innerHTML = `
      <div class="scrim">
        <div class="sheet breakdown" role="dialog" aria-modal="true">
          <div class="grab"></div>
          <h2>Where it went · ${esc(fmtMonth(state.month, { month: 'long', year: 'numeric' }))}</h2>
          <div class="src">${rupees(m.spent, false)} across ${m.spend.length} payments · tap a category to see its payments</div>
          <div class="bd-donut">${donut(cats.map(([c, v]) => ({ color: catInfo(c).color, value: v.amount, cat: c })), m.spent, 'data-bd-cat')}</div>
          ${cats.map(([c, v]) => {
            const ci = catInfo(c);
            const p = prev[c] ? prev[c].amount : 0;
            const avg = past.reduce((a, g) => a + (g[c] ? g[c].amount : 0), 0) / 3;
            const d = p ? Math.round(((v.amount - p) / p) * 100) : null;
            return `
            <button class="cat-row" data-bd-cat="${esc(c)}">
              <span class="avatar" style="background:${ci.color}22">${ci.icon}</span>
              <span class="info">
                <span class="top"><span>${esc(c)}</span><span>${rupees(v.amount, false)}</span></span>
                <span class="meter"><i style="width:${(v.amount / m.spent) * 100}%;background:${ci.color}"></i></span>
                <span class="sub">${pct(v.amount, m.spent)} · ${v.count} payment${v.count > 1 ? 's' : ''} · avg ${short(v.amount / v.count)} each</span>
                <span class="sub">${d === null ? 'New vs last month' : `<b class="${d > 10 ? 'up' : d < -10 ? 'down' : ''}">${d >= 0 ? '▲' : '▼'} ${Math.abs(d)}%</b> vs last month (${short(p)})`}${avg ? ` · 3-month avg ${short(avg)}` : ''}</span>
              </span>
            </button>`;
          }).join('')}
          <div class="actions"><button class="btn" data-action="close-sheet">Close</button></div>
        </div>
      </div>`;
    const sheet = root.querySelector('.sheet');
    sheet.addEventListener('click', (e) => {
      const row = e.target.closest('[data-bd-cat]');
      if (row) {
        closeSheet();
        state.sort = { key: 'amount', dir: 'desc' };
        state.filter = row.dataset.bdCat;
        state.tab = 'txns';
        window.scrollTo(0, 0);
        render();
      } else if (e.target.closest('button[data-action="close-sheet"]')) closeSheet();
      e.stopPropagation();
    });
  }

  function avatar(name, category) {
    if (!category) return `<span class="avatar" style="background:#9e9e9e22">❓</span>`;
    const ci = catInfo(category);
    return `<span class="avatar" style="background:${ci.color}22">${ci.icon}</span>`;
  }

  const SOURCE_TEXT = {
    learned: 'You labelled this payee',
    manual: 'You set this category',
    'upi-app': 'Name from UPI app notification',
    merchant: 'Recognised merchant',
    person: 'Looks like a person',
    contact: 'In your contacts',
    auto: 'Auto-sorted: unknown UPI payee',
    guess: 'Learned from your labels',
    ai: 'Categorised by AI from the payee name',
    rule: 'Money received',
    unknown: 'Needs a label',
  };

  function renderTxns() {
    const q = state.query.trim().toLowerCase();
    let list = state.txns.filter((t) => txMonth(t) === state.month && (settings.showMoneyIn || t.direction === 'debit'));
    const catsInMonth = [...new Set(list.map((t) => t.category || 'Needs a label'))];
    if (state.filter) list = list.filter((t) => (t.category || 'Needs a label') === state.filter);
    const chart = dayChart(list);
    if (chart.day) list = list.filter((t) => new Date(t.date).getDate() === chart.day);
    if (q) list = list.filter((t) => [t.name, t.payee, t.category, t.bank, t.upiName, String(t.amount)].some((x) => x && String(x).toLowerCase().includes(q)));

    const days = [];
    for (const t of list) {
      const d = new Date(t.date).toDateString();
      if (!days.length || days[days.length - 1].d !== d) days.push({ d, date: t.date, items: [] });
      days[days.length - 1].items.push(t);
    }
    const chips = ['All', ...catsInMonth.sort()];
    const total = list.filter((t) => t.direction === 'debit').reduce((a, t) => a + t.amount, 0);
    const sk = state.sort;
    const arrow = (key) => (sk.key === key ? (sk.dir === 'desc' ? ' ↓' : ' ↑') : '');
    const hint = sk.key === 'amount' ? (sk.dir === 'desc' ? 'Highest first' : 'Lowest first') : (sk.dir === 'desc' ? 'Newest first' : 'Oldest first');
    const sortBar = state.filter ? `
      <div class="sortbar">
        <span><b>${rupees(total, false)}</b> · ${esc(hint)}</span>
        <span class="seg">
          <button class="${sk.key === 'amount' ? 'on' : ''}" data-sort="amount">₹ Amount${arrow('amount')}</button>
          <button class="${sk.key === 'date' ? 'on' : ''}" data-sort="date">📅 Date${arrow('date')}</button>
        </span>
      </div>` : '';
    const byAmount = state.filter && sk.key === 'amount';
    if (state.filter && sk.key === 'date' && sk.dir === 'asc') { days.reverse(); days.forEach((g) => g.items.reverse()); }
    return `
      <input class="search" type="search" placeholder="Search payee, amount, category…" value="${esc(state.query)}" data-input="query">
      <div class="chips">${chips.map((c) => `<button class="chip ${(c === 'All' ? !state.filter : state.filter === c) ? 'on' : ''}" data-filter="${esc(c)}">${c === 'All' ? 'All' : catInfo(c).icon + ' ' + esc(c)}</button>`).join('')}</div>
      ${chart.html}
      ${sortBar}
      ${byAmount ? (list.length ? `<div class="list">${[...list].sort((a, b) => (sk.dir === 'desc' ? b.amount - a.amount : a.amount - b.amount)).map((t) => txRow(t, true)).join('')}</div>` : '<div class="empty">No transactions.</div>')
      : days.length ? days.map((g) => {
        const out = g.items.filter((t) => t.direction === 'debit').reduce((a, t) => a + t.amount, 0);
        return `
        <div class="day"><span>${esc(new Date(g.date).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }))}</span><span>${out ? '−' + rupees(out, false) : ''}</span></div>
        <div class="list">${g.items.map(txRow).join('')}</div>`;
      }).join('') : '<div class="empty">No transactions.</div>'}`;
  }

  // Spending per day of the month for the current list; tap a day to see only that day's payments
  function dayChart(list) {
    const sel = state.day && state.day.month === state.month && state.day.filter === state.filter ? state.day.day : null;
    const d0 = monthDate(state.month);
    const dim = new Date(d0.getFullYear(), d0.getMonth() + 1, 0).getDate();
    const today = state.month === monthKey(new Date()) ? new Date().getDate() : dim;
    const per = new Array(dim + 1).fill(0);
    for (const t of list) if (t.direction === 'debit') per[new Date(t.date).getDate()] += t.amount;
    const max = Math.max(...per);
    if (!max) return { day: null, html: '' };
    const top = per.indexOf(max);
    // Square-root scale so one big payment (e.g. rent) doesn't flatten every other day
    const color = state.filter ? catInfo(state.filter).color : 'var(--brand)';
    const dayName = (d) => new Date(d0.getFullYear(), d0.getMonth(), d).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
    const bars = [];
    for (let d = 1; d <= dim; d++) {
      bars.push(`<button class="db ${d === sel ? 'sel' : ''}" data-day="${d}" ${d > today ? 'disabled' : ''} aria-label="${esc(dayName(d))}: ${rupees(per[d], false)}">
        <i style="height:${per[d] ? Math.max(5, Math.sqrt(per[d] / max) * 100) : 0}%;background:${color}"></i>
        <span>${d === 1 || d % 5 === 0 ? d : ''}</span></button>`);
    }
    return {
      day: sel,
      html: `
      <div class="card daychart ${sel ? 'picked' : ''}">
        <div class="dc-head">${sel
          ? `<span><b>${esc(dayName(sel))}</b> · ${rupees(per[sel], false)}</span><button class="btn" data-day="${sel}">Show all days</button>`
          : `<span>Biggest day: <b>${esc(dayName(top))}</b> · ${rupees(max, false)}</span><small>tap a day</small>`}</div>
        <div class="dbars">${bars.join('')}</div>
      </div>`,
    };
  }

  function txRow(t, withDate) {
    const time = withDate
      ? new Date(t.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
      : new Date(t.date).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
    return `
      <button class="tx" data-tx="${t.id}">
        ${avatar(t.name, t.category)}
        <span class="info">
          <span class="nm">${esc(t.name)}${t.source === 'upi-app' ? '<span class="tag upi">UPI app</span>' : t.source === 'ai' ? '<span class="tag upi">AI</span>' : t.source === 'guess' ? '<span class="tag">learned</span>' : ''}</span>
          <span class="sub">${t.category ? esc(t.category) : '<span class="warn">Needs a label</span>'} · ${esc(t.bank)}${t.account ? ' ••' + esc(t.account) : ''} · ${esc(time)}</span>
        </span>
        <span class="amt ${t.direction === 'credit' ? 'in' : ''}">${t.direction === 'credit' ? '+' : '−'}${rupees(t.amount)}</span>
      </button>`;
  }

  // Payments Kharcha sorted on its own (unknown payees, people guesses) that the user hasn't confirmed
  function groupReview() {
    const groups = {};
    for (const t of state.txns) {
      if (t.direction !== 'debit' || !['auto', 'person', 'contact', 'guess', 'ai'].includes(t.source)) continue;
      const key = K.payeeKey(t.payee) || '#' + t.id;
      if (!groups[key]) groups[key] = { key, payee: t.payee, items: [], total: 0 };
      groups[key].items.push(t);
      groups[key].total += t.amount;
    }
    return Object.values(groups).sort((a, b) => b.total - a.total);
  }

  const QUICK = ['Rent', 'Groceries', 'Food & drinks', 'Shopping', 'Travel', 'Health', 'Bills & utilities', 'Gifts & family'];

  function renderReview() {
    const groups = groupReview();
    const big = groups.filter((g) => g.total >= REVIEW_MIN);
    const small = groups.filter((g) => g.total < REVIEW_MIN);
    const smallTotal = small.reduce((a, g) => a + g.total, 0);
    const card = (g) => {
      const t = g.items[0];
      const ci = catInfo(t.category);
      return `
        <div class="card lbl" data-card="${t.id}">
          <div class="head">
            <span class="avatar" style="background:${ci.color}22">${ci.icon}</span>
            <span class="who"><b>${esc(t.name)}</b>
              <span>${rupees(g.total, false)} · ${g.items.length} payment${g.items.length > 1 ? 's' : ''} · now <b>${esc(t.category)}</b></span></span>
            <button class="btn primary" data-ok="${t.id}">✓ OK</button>
          </div>
          <div class="sms">${esc(SOURCE_TEXT[t.source])}. ${esc(t.body)}</div>
          <div class="quick">${QUICK.filter((c) => c !== t.category).map((c) => `<button class="chip" data-quick="${t.id}" data-c="${esc(c)}">${catInfo(c).icon} ${esc(c)}</button>`).join('')}
            <button class="chip" data-edit="${t.id}">More…</button></div>
        </div>`;
    };
    return `
      <p style="font-size:14px;margin:4px 0 12px">Kharcha sorts everything automatically. Unknown UPI payees count as <b>📲 Everyday UPI</b>${state.contacts ? ', people in your contacts as <b>👤 Transfers to people</b>' : ''}.
        Only big ones are worth a look — tap ✓ if it's right, or pick a category.</p>
      ${big.length ? big.map(card).join('') : '<div class="empty">✅ Nothing big to review.</div>'}
      ${small.length ? `<div class="day"><span>Small auto-sorted payees (${small.length})</span><span>${rupees(smallTotal, false)}</span></div>
        <p style="font-size:12px;color:var(--muted);margin:0 4px 10px">Fine to ignore. Fix any one by tapping it in Transactions.</p>` : ''}`;
  }

  function renderSettings() {
    const notifOn = Native && Native.hasNotificationAccess ? Native.hasNotificationAccess() : false;
    const nLabels = Object.keys(labels).length;
    return `
      <div class="card">
        <h3>Data</h3>
        <div class="set-row"><div><div class="t">History to read</div><div class="d">How far back to look in your SMS</div></div>
          <select class="btn" data-setting="months">
            ${[1, 3, 6, 13].map((n) => `<option value="${n}" ${settings.months === n ? 'selected' : ''}>${n} month${n > 1 ? 's' : ''}</option>`).join('')}
          </select></div>
        <div class="set-row"><div><div class="t">Show money in</div><div class="d">Salary, refunds and other credits. Hidden by default.</div></div>
          <input type="checkbox" data-setting="showMoneyIn" ${settings.showMoneyIn ? 'checked' : ''} style="width:22px;height:22px;accent-color:var(--brand)"></div>
        <div class="set-row"><div><div class="t">Count investments as spending</div><div class="d">SIPs, stocks, FDs. Off: the money is still yours, like a self transfer.</div></div>
          <input type="checkbox" data-setting="countInvestments" ${settings.countInvestments ? 'checked' : ''} style="width:22px;height:22px;accent-color:var(--brand)"></div>
        <div class="set-row"><div><div class="t">Running on</div><div class="d">${source.kind === 'phone' ? 'Your phone' : 'Browser preview (your Mac, SMS copied over USB)'}</div></div></div>
        <div class="set-row"><div><div class="t">Bank SMS read</div><div class="d">${state.txns.length} transactions from ${state.raw ? state.raw.length : 0} messages</div></div></div>
      </div>
      <div class="card">
        <h3>AI categorisation <small>optional</small></h3>
        <div class="set-row"><div><div class="t">Learn from your labels</div>
          <div class="d">Every label or fix teaches Kharcha. Similar payments are sorted the same way. On-device.</div></div>
          <span class="status on">${state.txns.filter((t) => t.source === 'guess').length} learned</span></div>
        <div class="set-row"><div style="flex:1"><div class="t">Gemini for unknown shop names</div>
          <div class="d">Sends <b>only business payee names</b> (never amounts, account numbers, people's names or SMS text) to Google Gemini.
          Free key from aistudio.google.com. On the free tier Google may use what you send to improve its products.</div>
          ${aiKey ? `<div class="d" style="margin-top:6px">${ai.busy ? '⏳ Asking Gemini…' : ai.error ? '⚠️ ' + esc(ai.error) : `✅ On · ${Object.values(aiCats).filter((x) => x.category).length} payees sorted by AI · ${K.aiCandidates(state.txns, aiCats).length} waiting`}</div>
            <div class="actions" style="margin-top:8px"><button class="btn" data-action="ai-run" ${ai.busy ? 'disabled' : ''}>Ask now</button><button class="btn danger" data-action="ai-off">Remove key</button></div>`
          : `<div class="actions" style="margin-top:8px"><input type="text" id="ai-key" placeholder="Paste Gemini API key" autocomplete="off" style="flex:2;border:1px solid var(--line);background:var(--bg);color:var(--text);border-radius:12px;padding:10px;font:inherit">
            <button class="btn primary" data-action="ai-save">Turn on</button></div>`}
        </div></div>
      </div>
      <div class="card">
        <h3>Contacts</h3>
        <div class="set-row"><div><div class="t">Recognise people you know</div>
          <div class="d">UPI payments to your contacts count as transfers; payments to strangers count as everyday spending. Read on-device only.</div></div>
          ${state.contacts ? `<span class="status on">${state.contacts.length} contacts</span>`
            : source.kind === 'phone' ? '<button class="btn primary" data-action="contacts">Turn on</button>' : '<span class="status off">Phone only</span>'}</div>
      </div>
      <div class="card">
        <h3>UPI app names</h3>
        <div class="set-row"><div><div class="t">Read GPay / PhonePe / Paytm notifications</div>
          <div class="d">Banks hide many payee names (e.g. *cnoz@paytm). Payment notifications from UPI apps show the real name. Read on-device only.</div></div>
          ${source.kind === 'phone'
            ? (notifOn ? '<span class="status on">On</span>' : '<button class="btn primary" data-action="notif-access">Turn on</button>')
            : '<span class="status off">Phone only</span>'}</div>
        <div class="set-row"><div><div class="t">Payment notifications captured</div><div class="d">${state.notifs.length} · names remembered for ${Object.keys(hints).length} payees</div></div></div>
        <div class="set-row"><div><div class="t">Amazon emails noticed <small>(testing)</small></div>
          <div class="d">${state.notifs.filter(K.isAmazonEmail).length} Gmail notifications from Amazon with an amount. Recorded on the phone only, not counted as payments yet.</div></div></div>
      </div>
      <div class="card">
        <h3>Spend alerts</h3>
        <div class="set-row"><div><div class="t">Ask me right after I pay</div>
          <div class="d">When a bank SMS for a payment arrives, Kharcha shows a notification with 3 category buttons. One tap and it's sorted. On-device only.</div></div>
          ${source.kind !== 'phone' || !Native.spendAlertsEnabled ? '<span class="status off">Phone only</span>'
            : Native.spendAlertsEnabled() ? '<button class="btn" data-action="alerts-off">Turn off</button>'
            : '<button class="btn primary" data-action="alerts-on">Turn on</button>'}</div>
      </div>
      <div class="card">
        <h3>Your labels <small>${nLabels} payees</small></h3>
        <div class="set-row"><div><div class="t">Back up labels</div><div class="d">Save to a file, e.g. to move between preview and phone</div></div>
          <button class="btn" data-action="export">Export</button></div>
        <div class="set-row"><div><div class="t">Restore labels</div><div class="d">Merge a previously exported file</div></div>
          <label class="btn">Import<input type="file" accept="application/json" data-action="import" hidden></label></div>
        <div class="set-row"><div><div class="t">Clear all labels</div></div><button class="btn danger" data-action="reset">Clear</button></div>
      </div>
      <div class="card">
        <h3>Messages Kharcha couldn't read <small>${state.unread.length}</small></h3>
        ${state.unread.length ? state.unread.slice(0, 30).map((u) => `<div class="set-row"><div class="mono">[${esc(u.bank)}] ${esc(u.body)}</div></div>`).join('')
          : '<div class="d" style="color:var(--muted);font-size:13px">None 🎉</div>'}
      </div>
      <p class="empty" style="font-size:12px">Kharcha v0.3 · All data stays on your device.</p>`;
  }

  // ---------- Sheet (edit a transaction / payee) ----------
  function openSheet(txId) {
    const t = state.txns.find((x) => String(x.id) === String(txId));
    if (!t) return;
    let chosen = t.category;
    const canAll = !!t.payee;
    const root = document.getElementById('sheet-root');
    root.innerHTML = `
      <div class="scrim">
        <div class="sheet edit" role="dialog" aria-modal="true">
          <div class="grab-zone"><div class="grab"></div>
          <h2>${t.direction === 'credit' ? '+' : '−'}${rupees(t.amount)} · ${esc(t.name)}</h2>
          <div class="src">${esc(SOURCE_TEXT[t.source] || '')}${t.upiName && t.source !== 'upi-app' ? ' · UPI app says “' + esc(t.upiName) + '”' : ''}
            · ${esc(new Date(t.date).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }))}</div></div>
          <div class="sheet-body">
          <div class="mono clamp" title="Tap to show the full SMS">${esc(t.body)}</div>
          ${canAll ? `<label class="f">Who is this?</label>
            <input type="text" id="sheet-name" placeholder="e.g. Chai stall, Sabzi wala" value="${esc(t.source === 'unknown' && K.isOpaque(t.payee) ? '' : t.name)}">` : ''}
          <label class="f">Category <button class="linkbtn" id="cat-rename" ${catInfo(chosen).custom ? '' : 'hidden'}>✏️ Rename</button></label>
          <div class="cat-grid">${catGrid(chosen, false)}</div>
          <div class="newcat" hidden><input type="text" id="cat-name" maxlength="24" placeholder="Category name, e.g. Pets" autocomplete="off">
            <button class="btn primary" id="cat-ok">Add</button><button class="btn" id="cat-cancel">✕</button></div>
          ${canAll ? `<label class="check"><input type="checkbox" id="sheet-all" checked> <span>Apply to all payments to <b>${esc(t.payee)}</b></span></label>` : ''}
          </div>
          <div class="actions sheet-foot"><button class="btn" data-action="close-sheet">Cancel</button><button class="btn primary" id="sheet-save" ${chosen ? '' : 'disabled'}>Save</button></div>
        </div>
      </div>`;
    const sheet = root.querySelector('.sheet');
    const box = sheet.querySelector('.newcat');
    const input = sheet.querySelector('#cat-name');
    let renaming = null;
    let showAll = false;
    const choose = (name) => {
      chosen = name;
      sheet.querySelector('.cat-grid').innerHTML = catGrid(chosen, showAll);
      sheet.querySelector('#cat-rename').hidden = !catInfo(chosen).custom;
      sheet.querySelector('#sheet-save').disabled = false;
    };
    const openBox = (value, label) => {
      input.value = value; sheet.querySelector('#cat-ok').textContent = label;
      box.hidden = false; input.focus();
    };
    const submitBox = () => {
      const name = input.value.trim().replace(/\s+/g, ' ');
      if (!name) return toast('Type a name');
      const done = renaming ? renameCategory(renaming, name) : addCategory(name);
      if (!done) return;
      if (renaming) { toast('Renamed'); recompute(); }
      renaming = null; box.hidden = true;
      choose(done);
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submitBox(); } });
    sheet.addEventListener('click', (e) => {
      if (e.target.closest('.mono.clamp, .mono.open')) { e.target.closest('.mono').classList.toggle('clamp'); e.target.closest('.mono').classList.toggle('open'); }
      if (e.target.closest('[data-action="more-cats"]')) {
        showAll = !showAll;
        sheet.querySelector('.cat-grid').innerHTML = catGrid(chosen, showAll);
        e.stopPropagation(); return;
      }
      if (e.target.closest('[data-action="new-cat"]')) { renaming = null; openBox('', 'Add'); e.stopPropagation(); return; }
      if (e.target.closest('#cat-rename')) { renaming = chosen; openBox(chosen, 'Rename'); e.stopPropagation(); return; }
      if (e.target.closest('#cat-ok')) { submitBox(); e.stopPropagation(); return; }
      if (e.target.closest('#cat-cancel')) { renaming = null; box.hidden = true; e.stopPropagation(); return; }
      const pick = e.target.closest('[data-pick]');
      if (pick) choose(pick.dataset.pick);
      if (e.target.closest('#sheet-save')) {
        const all = canAll && sheet.querySelector('#sheet-all').checked;
        const name = canAll ? sheet.querySelector('#sheet-name').value.trim() : '';
        saveLabel(t, chosen, all, name);
        closeSheet();
      }
      if (e.target.closest('button[data-action="close-sheet"]')) closeSheet();
      e.stopPropagation();
    });
  }
  // Short list: the current category plus the ones you use most; "More" shows everything
  function catGrid(chosen, all) {
    let list = K.CATEGORIES;
    if (!all) {
      const used = {};
      for (const t of state.txns) if (t.direction === 'debit') used[t.category] = (used[t.category] || 0) + 1;
      const ranked = K.CATEGORIES.filter((c) => c.name !== K.CAT.MONEY_IN)
        .sort((a, b) => (used[b.name] || 0) - (used[a.name] || 0));
      const pick = ranked.slice(0, 7);
      if (chosen && !pick.some((c) => c.name === chosen) && catInfo(chosen).name === chosen) pick[6] = catInfo(chosen);
      list = K.CATEGORIES.filter((c) => pick.includes(c));
    }
    const tile = (c) => `<button data-pick="${esc(c.name)}" class="${c.name === chosen ? 'on' : ''}"><span class="e">${c.icon}</span>${esc(c.name)}</button>`;
    return list.map(tile).join('')
      + `<button data-action="more-cats" class="add"><span class="e">${all ? '▴' : '⋯'}</span>${all ? 'Fewer' : 'More'}</button>`
      + '<button data-action="new-cat" class="add"><span class="e">＋</span>New category</button>';
  }

  // Drag the top of a sheet down (or tap the grab line) to close it
  function swipeToClose(sheet) {
    const scroller = sheet.querySelector('.sheet-body') || sheet;
    let y0 = null, dy = 0, t0 = 0, fromHead = false;
    sheet.addEventListener('touchstart', (e) => {
      fromHead = !!e.target.closest('.grab-zone, .grab');
      if (!fromHead && scroller.scrollTop > 0) return;
      y0 = e.touches[0].clientY; dy = 0; t0 = Date.now();
    }, { passive: true });
    sheet.addEventListener('touchmove', (e) => {
      if (y0 === null) return;
      dy = e.touches[0].clientY - y0;
      if (dy <= 0) { if (!fromHead) y0 = null; sheet.style.transform = ''; return; }
      if (!fromHead && scroller.scrollTop > 0) { y0 = null; return; }
      e.preventDefault();
      sheet.style.transition = 'none';
      sheet.style.transform = `translateY(${dy}px)`;
    }, { passive: false });
    sheet.addEventListener('touchend', () => {
      if (y0 === null) return;
      y0 = null;
      const fast = dy > 40 && dy / Math.max(1, Date.now() - t0) > 0.6;
      sheet.style.transition = 'transform .18s ease-out';
      if (dy > 110 || fast) {
        sheet.style.transform = 'translateY(100%)';
        setTimeout(closeSheet, 170);
      } else sheet.style.transform = '';
    });
    sheet.querySelector('.grab')?.addEventListener('click', (e) => { e.stopPropagation(); closeSheet(); });
  }
  // The tap that opens a sheet can arrive twice on some phones; the copy would pick whatever is under the finger
  let sheetAt = 0;
  document.getElementById('sheet-root').addEventListener('click', (e) => {
    if (Date.now() - sheetAt < 450) { e.stopPropagation(); e.preventDefault(); }
  }, true);
  new MutationObserver(() => {
    const sh = document.querySelector('#sheet-root .sheet');
    if (sh && !sh.dataset.swipe) { sh.dataset.swipe = '1'; sheetAt = Date.now(); swipeToClose(sh); }
  }).observe(document.getElementById('sheet-root'), { childList: true });
  function closeSheet() { document.getElementById('sheet-root').innerHTML = ''; }

  function saveLabel(t, category, applyToAll, name) {
    const before = { labels: JSON.stringify(labels), overrides: JSON.stringify(overrides) };
    const undo = () => {
      labels = JSON.parse(before.labels); overrides = JSON.parse(before.overrides);
      store.set('labels', labels); store.set('overrides', overrides);
      toast('Undone');
      recompute();
    };
    if (applyToAll && t.payee) {
      const key = K.payeeKey(t.payee);
      labels[key] = { name: name || t.upiName || (t.source !== 'unknown' ? t.name : t.payee), category };
      delete overrides[t.id];
      store.set('labels', labels);
      store.set('overrides', overrides);
      const n = state.txns.filter((x) => K.payeeKey(x.payee) === key).length;
      toast(`${category} · ${n} payment${n > 1 ? 's' : ''} updated`, undo);
    } else {
      overrides[t.id] = category;
      store.set('overrides', overrides);
      toast(`Saved as ${category}`, undo);
    }
    recompute();
  }

  let toastTimer;
  function toast(msg, undo) {
    const el = document.getElementById('toast');
    el.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button class="undo">Undo</button>' : ''}`;
    el.hidden = false;
    if (undo) el.querySelector('.undo').onclick = (e) => { e.stopPropagation(); el.hidden = true; clearTimeout(toastTimer); undo(); };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, undo ? 6000 : 2200);
  }

  // ---------- Events ----------
  // Some Android WebViews deliver a second click for one tap; after a screen change it would land on whatever is now under the finger
  let navAt = 0;
  const nav = () => { navAt = Date.now(); window.scrollTo(0, 0); return render(); };
  document.addEventListener('click', (e) => {
    const el = (sel) => e.target.closest(sel);
    let x;
    if (Date.now() - navAt < 500) return;
    if ((x = el('.tabbar [data-tab]'))) { state.tab = x.dataset.tab; return nav(); }
    if ((x = el('[data-tab-go]'))) { state.tab = x.dataset.tabGo; return nav(); }
    if (el('[data-action="prev-month"]')) { state.month--; return render(); }
    if (el('[data-action="next-month"]')) { state.month = Math.min(state.month + 1, monthKey(new Date())); return render(); }
    if ((x = el('[data-day]'))) {
      const d = +x.dataset.day;
      const cur = state.day && state.day.month === state.month && state.day.filter === state.filter ? state.day.day : null;
      state.day = cur === d ? null : { month: state.month, filter: state.filter, day: d };
      return render();
    }
    if ((x = el('[data-month]'))) { state.month = +x.dataset.month; return render(); }
    if ((x = el('[data-cat]'))) { state.sort = { key: 'amount', dir: 'desc' }; state.filter = x.dataset.cat; state.tab = 'txns'; return nav(); }
    if ((x = el('[data-sort]'))) {
      const key = x.dataset.sort;
      state.sort = state.sort.key === key ? { key, dir: state.sort.dir === 'desc' ? 'asc' : 'desc' } : { key, dir: 'desc' };
      return render();
    }
    if ((x = el('[data-filter]'))) {
      const f = x.dataset.filter === 'All' ? null : x.dataset.filter;
      // Tapping the selected category again clears it (back to All)
      state.filter = f === state.filter ? null : f;
      state.sort = { key: 'amount', dir: 'desc' };
      return render();
    }
    if ((x = el('[data-tx]'))) return openSheet(x.dataset.tx);
    if ((x = el('[data-edit]'))) return openSheet(x.dataset.edit);
    if ((x = el('[data-action="ai-tips"]'))) return getTips(+x.dataset.k);
    if ((x = el('[data-ok]'))) {
      const t = state.txns.find((y) => String(y.id) === x.dataset.ok);
      if (t) saveLabel(t, t.category, !!t.payee, t.name);
      return;
    }
    if ((x = el('[data-quick]'))) {
      const t = state.txns.find((y) => String(y.id) === x.dataset.quick);
      if (t) saveLabel(t, x.dataset.c, !!t.payee, '');
      return;
    }
    if (el('[data-action="grant-sms"]')) return Native && Native.requestSmsPermission();
    if (el('[data-action="app-settings"]')) return Native && Native.openAppSettings();
    if (el('[data-action="notif-access"]')) return Native && Native.openNotificationAccess();
    if (el('[data-action="alerts-on"]')) return Native && Native.setSpendAlerts(true);
    if (el('[data-action="alerts-off"]')) { Native && Native.setSpendAlerts(false); return render(); }
    if (el('[data-action="contacts"]')) return Native && Native.requestContactsPermission && Native.requestContactsPermission();
    if (el('[data-action="export"]')) return exportLabels();
    if (el('[data-action="ai-save"]')) {
      const v = (document.getElementById('ai-key').value || '').trim();
      // Google key formats vary (e.g. "AIza…", "AQ.…"); only reject obviously wrong input
      if (v.length < 20 || /\s/.test(v)) return toast('That doesn\'t look like an API key');
      aiKey = v; store.set('aiKey', aiKey); ai.error = null;
      render(); maybeAskAi(true);
      return;
    }
    if (el('[data-action="ai-run"]')) { ai.error = null; return maybeAskAi(true); }
    if (el('[data-action="ai-off"]')) { aiKey = ''; store.set('aiKey', ''); return render(); }
    if (el('[data-action="reset"]')) {
      if (confirm('Clear all labels and category changes?')) {
        labels = {}; overrides = {};
        store.set('labels', labels); store.set('overrides', overrides);
        recompute();
      }
      return;
    }
    if (el('[data-action="breakdown"]')) return openBreakdown();
    if (el('[data-action="refresh"]')) { toast('Reading SMS…'); return load(); }
    if ((x = el('[data-card]'))) return openSheet(x.dataset.card);
    if ((x = el('[data-wallet]'))) return openWalletSheet(x.dataset.wallet);
  });

  document.addEventListener('input', (e) => {
    if (e.target.dataset.input === 'query') {
      state.query = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const inp = document.querySelector('[data-input="query"]');
      inp.focus();
      inp.setSelectionRange(pos, pos);
    }
  });

  document.addEventListener('change', (e) => {
    if (e.target.dataset.setting === 'showMoneyIn' || e.target.dataset.setting === 'countInvestments') {
      settings[e.target.dataset.setting] = e.target.checked;
      store.set('settings', settings);
      return render();
    }
    if (e.target.dataset.setting === 'months') {
      settings.months = +e.target.value;
      store.set('settings', settings);
      state.raw = null;
      $view.innerHTML = '<div class="loading">Reading your bank SMS…</div>';
      load();
    }
    if (e.target.dataset.action === 'import' && e.target.files[0]) {
      e.target.files[0].text().then((txt) => {
        const data = JSON.parse(txt);
        Object.assign(labels, data.labels || {});
        Object.assign(overrides, data.overrides || {});
        Object.assign(hints, data.hints || {});
        Object.assign(aiCats, data.aiCats || {});
        for (const c of data.customCats || []) if (c && c.name && !findCat(c.name)) customCats.push({ name: String(c.name).slice(0, 24) });
        store.set('customCats', customCats); registerCustomCats();
        store.set('labels', labels); store.set('overrides', overrides); store.set('hints', hints); store.set('aiCats', aiCats);
        toast(`Imported ${Object.keys(data.labels || {}).length} payee labels`);
        recompute();
      }).catch(() => toast('That file could not be read'));
    }
  });

  function exportLabels() {
    const json = JSON.stringify({ version: 1, labels, overrides, hints, aiCats, customCats }, null, 2);
    if (Native && Native.shareText) return Native.shareText('kharcha-labels.json', json);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    a.download = 'kharcha-labels.json';
    a.click();
    URL.revokeObjectURL(a.href);
  }

  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });

  // Hooks called by the Android wrapper
  window.kharchaResume = () => load();
  window.kharchaOnPermission = () => load();
  window.kharchaBack = () => {
    if (document.querySelector('.scrim')) { closeSheet(); return true; }
    if (state.tab !== 'overview') { state.tab = 'overview'; render(); return true; }
    return false;
  };

  load();
})();

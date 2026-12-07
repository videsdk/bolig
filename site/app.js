'use strict';

/* ------------------------------------------------------------------ helpers */
const REPO_EDIT_URL = 'https://github.com/videsdk/bolig/edit/main/watchlist.txt';
const root = document.querySelector('.viz-root');
const cssVar = n => getComputedStyle(root).getPropertyValue(n).trim();
const dark = () => matchMedia('(prefers-color-scheme: dark)').matches;
const nf = new Intl.NumberFormat('da-DK', { maximumFractionDigits: 0 });
const kr = v => nf.format(Math.round(v)) + ' kr';
const krm2 = v => nf.format(Math.round(v)) + ' kr/m²';
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
const MONTHS_LONG = ['januar', 'februar', 'marts', 'april', 'maj', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'december'];
const DAY = 864e5;
const parseDate = s => new Date(s + 'T12:00:00');
const iso = d => d.toISOString().slice(0, 10);
const fmtDate = s => { const d = parseDate(s); return `${d.getDate()}. ${MONTHS[d.getMonth()]} ${d.getFullYear()}`; };
const fmtShort = s => { const d = parseDate(s); return `${d.getDate()}. ${MONTHS[d.getMonth()]}`; };
const monthKey = s => s.slice(0, 7);
const monthLabel = k => `${MONTHS[+k.slice(5, 7) - 1]} ${k.slice(2, 4)}`;
const pct = (a, b) => (a - b) / b * 100;
const fmtPct = v => (v > 0 ? '+' : '') + v.toLocaleString('da-DK', { maximumFractionDigits: 1, minimumFractionDigits: 1 }) + '%';
const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
const TODAY = new Date();
const TYPE_LABEL = { condo: 'Ejerlejlighed', villa: 'Villa', 'terraced house': 'Rækkehus' };

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) e.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return e;
}
const SVGNS = 'http://www.w3.org/2000/svg';
function sv(tag, attrs = {}, parent) {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
}

/* tooltip */
const tip = document.getElementById('tip');
const tips = new WeakMap();
function bindTip(node, build) {
  tips.set(node, build);
  node.addEventListener('pointerenter', ev => showTip(node, ev));
  node.addEventListener('pointermove', ev => placeTip(ev.clientX, ev.clientY));
  node.addEventListener('pointerleave', hideTip);
  node.addEventListener('focus', () => { const r = node.getBoundingClientRect(); showTip(node, { clientX: r.right, clientY: r.top }); });
  node.addEventListener('blur', hideTip);
}
function showTip(node, ev) {
  tip.replaceChildren(...tips.get(node)());
  tip.hidden = false;
  placeTip(ev.clientX, ev.clientY);
}
function placeTip(x, y) {
  const w = tip.offsetWidth, h = tip.offsetHeight;
  let left = x + 12, top = y - h - 10;
  if (left + w > innerWidth - 6) left = x - w - 12;
  if (top < 6) top = y + 14;
  tip.style.left = Math.max(6, left) + 'px';
  tip.style.top = top + 'px';
}
function hideTip() { tip.hidden = true; }
const tipRow = (color, value, label) => el('div', {},
  color ? el('span', { class: 'k', style: `background:${color}` }) : null, el('b', {}, value), ' ', label);

function seg(options, value, onChange, label) {
  const wrap = el('div', { class: 'seg', role: 'group', 'aria-label': label });
  for (const [v, text] of options) {
    wrap.append(el('button', {
      type: 'button', 'aria-pressed': String(v === value),
      onclick: () => { wrap.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', 'false')); wrap.children[options.findIndex(o => o[0] === v)].setAttribute('aria-pressed', 'true'); onChange(v); },
    }, text));
  }
  wrap.set = v => wrap.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-pressed', String(options[i][0] === v)));
  return wrap;
}

/* Read a typed number the way a Dane writes it: "7", "7,5", "7 mio", "7.000.000", "7000000".
   For prices (scale 1e6) small numbers mean millions and big numbers mean kroner. */
function parseAmount(v, scale = 1) {
  let t = String(v).toLowerCase().replace(/\s|kr\.?|mio\.?|mill?\.?|m²|kvm/g, '');
  if (!t) return null;
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, ''); // 7.000.000 / 1.250
  t = t.replace(',', '.');
  const n = parseFloat(t);
  if (!Number.isFinite(n)) return null;
  if (scale === 1) return n;
  return n >= 1000 ? n : n * scale;
}

/* min–max filter; empty fields mean no limit */
function rangeFilter(label, unit, onChange, scale = 1) {
  const mk = ph => el('input', { type: 'text', inputmode: 'decimal', placeholder: ph, class: 'rng', 'aria-label': `${label} ${ph}` });
  const lo = mk('min'), hi = mk('maks');
  let t;
  const fire = () => { clearTimeout(t); t = setTimeout(onChange, 250); };
  for (const i of [lo, hi]) { i.addEventListener('input', fire); i.addEventListener('change', onChange); }
  const wrap = el('label', { class: 'range' }, el('span', { class: 'muted' }, label), lo, '–', hi, el('span', { class: 'muted' }, unit));
  wrap.test = v => {
    const a = parseAmount(lo.value, scale), b = parseAmount(hi.value, scale);
    if (a == null && b == null) return true;
    if (v == null) return false;
    return (a == null || v >= a) && (b == null || v <= b);
  };
  return wrap;
}

/* "Bolig 120 m² · Grund 700 m² · Kælder 40 m²" – whole square metres, missing parts left out */
function areasText(x) {
  const parts = [];
  if (x.m2) parts.push(`Bolig ${Math.round(x.m2)} m²`);
  if (x.lot) parts.push(`Grund ${nf.format(Math.round(x.lot))} m²`);
  if (x.basement) parts.push(`Kælder ${Math.round(x.basement)} m²`);
  return parts.join(' · ');
}
const fixUrl = u => u && u.replace(/-\d{8}_[\w]*$/, ''); // older data carried a register id suffix
const bsLink = url => url ? el('a', { href: fixUrl(url), target: '_blank', rel: 'noopener' }, 'Se boligen på boligsiden.dk →') : null;

/* ------------------------------------------------------------------ data */
async function load(name) {
  try {
    const r = await fetch(`data/${name}.json?t=${Date.now()}`);
    return r.ok ? r.json() : null;
  } catch { return null; }
}

let D = {};
async function main() {
  const names = ['meta', 'events', 'cases', 'sales', 'news', 'fd', 'watch', 'udbud', 'husinfo'];
  const vals = await Promise.all(names.map(load));
  names.forEach((n, i) => { D[n] = vals[i]; });
  if (!D.meta) {
    document.getElementById('updated').textContent = 'Ingen data endnu – første kørsel er ikke gennemført.';
    return;
  }
  D.events = D.events || [];
  D.cases = D.cases || {};
  D.watch = D.watch || {};
  for (const c of Object.values(D.cases)) c.url = fixUrl(c.url);
  D.salesList = Object.values(D.sales || {})
    .filter(s => s.m2 && s.amount)
    .map(s => ({ ...s, d: parseDate(s.date), kr_m2: s.amount / s.m2, m2: Math.round(s.m2) }))
    .sort((a, b) => a.d - b.d);

  renderHeader();
  renderEvents();
  renderNyelandsvej();
  renderWatched();
  renderBoligtal();
  D.udbud = D.udbud || {};
  D.husinfo = D.husinfo || {};
  AREAS.forEach(a => buildArea(a));
  renderVillaer();
  renderCompare();
  renderNedrivning();
}

/* ------------------------------------------------------------------ header & events */
function renderHeader() {
  const t = new Date(D.meta.last_run_at);
  const wd = t.toLocaleDateString('da-DK', { weekday: 'long', day: 'numeric', month: 'long' });
  const hm = t.toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' });
  document.getElementById('updated').textContent = `Opdateret ${wd} kl. ${hm}`;
  const box = document.getElementById('errors');
  for (const e of D.meta.errors || []) box.append(el('div', { class: 'err' }, '⚠ ', e));
}

function badgeFor(e) {
  switch (e.kind) {
    case 'ny': return ['Ny', 'k-ny'];
    case 'pris': return e.price < e.old_price ? ['Prisfald', 'k-ned'] : ['Prisstigning', 'k-op'];
    case 'fjernet': return ['Fjernet', 'k-fjernet'];
    case 'solgt': return ['Solgt', 'k-solgt'];
    case 'trukket': return ['Trukket tilbage', 'k-trukket'];
    case 'genudbudt': return ['Genudbudt', 'k-genudbudt'];
    case 'boligtal': return ['Boligtal', 'k-boligtal'];
    case 'salg': return ['Salg', 'k-salg'];
    default: return [e.kind, ''];
  }
}

function eventRow(e) {
  const [label, cls] = badgeFor(e);
  const tagTxt = (e.tags || []).map(t => (t === 'nyelandsvej' ? 'Nyelandsvej' : 'Fulgt')).join(' · ');
  return el('div', { class: 'ev' },
    el('span', { class: 'when' }, fmtShort(e.date)),
    el('span', { class: 'txt' },
      el('span', { class: `badge ${cls}` }, label), ' ',
      e.url ? el('a', { href: e.url, target: '_blank', rel: 'noopener' }, e.text) : e.text,
      tagTxt ? el('span', { class: 'muted' }, ` · ${tagTxt}`) : null));
}

function renderEvents() {
  const latest = D.events.filter(e => e.run === D.meta.last_run);
  const box = document.getElementById('latest');
  box.replaceChildren(...(latest.length ? latest.map(eventRow) : [el('p', { class: 'empty' }, 'Ingen ændringer siden sidste kørsel.')]));
  const cutoff = iso(new Date(TODAY - 30 * DAY));
  const hist = D.events.filter(e => e.run !== D.meta.last_run && e.date >= cutoff).reverse();
  document.getElementById('history').replaceChildren(...(hist.length ? hist.map(eventRow) : [el('p', { class: 'empty' }, 'Intet andet de seneste 30 dage.')]));
}

/* ------------------------------------------------------------------ cards */
const STATUS = {
  aktiv: ['Til salg', 'k-ny'], fjernet: ['Fjernet fra markedet', 'k-fjernet'], solgt: ['Solgt', 'k-solgt'],
  trukket: ['Trukket tilbage', 'k-trukket'], genudbudt: ['Genudbudt', 'k-genudbudt'],
};

function sparkline(hist) {
  if (!hist || hist.length < 2) return null;
  const w = 140, h = 30, p = 3;
  const xs = hist.map(([d]) => parseDate(d).getTime());
  const ys = hist.map(([, v]) => v);
  const x0 = Math.min(...xs), x1 = Math.max(Math.max(...xs), Date.now());
  const y0 = Math.min(...ys), y1 = Math.max(...ys);
  const X = t => p + (w - 2 * p) * (x1 === x0 ? 0.5 : (t - x0) / (x1 - x0));
  const Y = v => h - p - (h - 2 * p) * (y1 === y0 ? 0.5 : (v - y0) / (y1 - y0));
  let d = `M${X(xs[0])},${Y(ys[0])}`;
  for (let i = 1; i < xs.length; i++) d += ` H${X(xs[i])} V${Y(ys[i])}`;
  d += ` H${X(x1)}`;
  const svg = sv('svg', { width: w, height: h, class: 'spark', role: 'img', 'aria-label': 'Prishistorik: ' + hist.map(([dd, v]) => `${fmtShort(dd)} ${kr(v)}`).join(', ') });
  sv('path', { d, fill: 'none', stroke: cssVar('--series-1'), 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, svg);
  return svg;
}

function card(c) {
  const hist = c.price_history || [];
  const first = hist.length ? hist[0][1] : null;
  const last = hist.length ? hist[hist.length - 1][1] : c.price;
  const [stLabel, stCls] = STATUS[c.status] || [c.status, ''];
  const total = first && last && first !== last ? pct(last, first) : null;
  const facts = [];
  if (c.m2) facts.push(areasText(c));
  if (c.rooms) facts.push(`${c.rooms} vær.`);
  if (c.m2 && last) facts.push(krm2(last / c.m2));
  if (c.status === 'aktiv' && c.daysOnMarket != null) facts.push(`${c.daysOnMarket} dage til salg`);
  if (c.removed_at && c.status !== 'aktiv') facts.push(`fjernet ${fmtShort(c.removed_at)}`);
  return el('div', { class: 'card' },
    c.image ? el('img', { src: c.image, alt: '', loading: 'lazy' }) : el('div', { class: 'noimg' }),
    el('div', {},
      el('a', { class: 'addr', href: c.url, target: '_blank', rel: 'noopener' }, c.address),
      el('div', { class: 'row' },
        el('span', { class: `badge ${stCls}` }, stLabel),
        c.sale ? el('span', {}, `${kr(c.sale.amount)} · ${fmtDate(c.sale.date)}`) : null),
      el('div', { class: 'price' }, c.sale ? `Udbudt til ${kr(last)}` : kr(last)),
      el('div', { class: 'facts' }, facts.join(' · ')),
      total != null ? el('div', { class: total < 0 ? 'delta-down' : 'delta-up' }, `${fmtPct(total)} siden første udbud (${kr(first)})`) : null,
      sparkline(hist),
      infoOf(c) ? factChips(c) : null,
      infoOf(c) ? compareToggle(c) : null));
}

function renderNyelandsvej() {
  const cutoff = iso(new Date(TODAY - 120 * DAY));
  const list = Object.values(D.cases)
    .filter(c => c.area === 'frederiksberg' && c.road === 'nyelandsvej' && c.type === 'condo')
    .filter(c => c.status === 'aktiv' || (c.removed_at && c.removed_at >= cutoff) || (c.sale && c.sale.date >= cutoff))
    .sort((a, b) => (a.status !== 'aktiv') - (b.status !== 'aktiv') || a.address.localeCompare(b.address, 'da'));
  const box = document.getElementById('nyelandsvej');
  box.replaceChildren(...(list.length ? list.map(card) : [el('p', { class: 'empty' }, 'Ingen ejerlejligheder til salg på Nyelandsvej lige nu.')]));
}

function renderWatched() {
  const box = document.getElementById('watched');
  const kids = [];
  for (const [line, w] of Object.entries(D.watch)) {
    if (!w.addressID) {
      kids.push(el('div', { class: 'err' }, 'Kunne ikke finde boligen: ', line));
      continue;
    }
    const cs = Object.values(D.cases).filter(c => c.addressID === w.addressID)
      .sort((a, b) => (b.status === 'aktiv') - (a.status === 'aktiv') || (b.first_seen || '').localeCompare(a.first_seen || ''));
    kids.push(cs.length ? card(cs[0]) : el('div', { class: 'card' }, el('div', { class: 'noimg' }),
      el('div', {}, el('a', { class: 'addr', href: line, target: '_blank', rel: 'noopener' }, 'Fulgt bolig'),
        el('div', { class: 'facts' }, 'Ikke til salg lige nu – status opdateres ved næste kørsel.'))));
  }
  if (!kids.length) kids.push(el('p', { class: 'empty' }, 'Du følger ingen boliger endnu. '));
  kids.push(el('p', { class: 'muted' }, el('a', { href: REPO_EDIT_URL, target: '_blank', rel: 'noopener' }, 'Tilføj eller fjern boliger'), ' – indsæt et boligsiden-link pr. linje.'));
  box.replaceChildren(...kids);
}

/* ------------------------------------------------------------------ boligtal */
function renderBoligtal() {
  const box = document.getElementById('boligtal');
  const items = (D.news && D.news.items) || [];
  const mk = iso(TODAY).slice(0, 7);
  const mName = MONTHS_LONG[TODAY.getMonth()];
  const thisMonth = items.filter(i => i.date && i.date.startsWith(mk));
  const answer = thisMonth.length
    ? `Ja – Boligsiden har udgivet ${thisMonth.length} ${thisMonth.length === 1 ? 'pressemeddelelse' : 'pressemeddelelser'} med boligtal i ${mName}.`
    : `Ikke endnu i ${mName}.` + (items[0] ? ` Seneste: ${fmtDate(items[0].date)}.` : '');
  box.append(el('p', { class: 'answer' }, answer));
  const recent = items.slice(0, 5);
  if (recent.length) {
    box.append(el('ul', { class: 'rel' }, recent.map(i => el('li', {},
      el('span', { class: 'muted' }, fmtShort(i.date) + ' '), el('a', { href: i.url, target: '_blank', rel: 'noopener' }, i.title)))));
  }

  // own monthly figures, recomputed from all registered sales on every run
  const prev = new Date(TODAY.getFullYear(), TODAY.getMonth() - 1, 15);
  const prev2 = new Date(TODAY.getFullYear(), TODAY.getMonth() - 2, 15);
  const k1 = iso(prev).slice(0, 7), k2 = iso(prev2).slice(0, 7);
  box.append(el('h3', {}, `Egne tal for ${MONTHS_LONG[prev.getMonth()]} (foreløbige, opdateres dagligt)`));
  const tiles = el('div', { class: 'tiles' });
  const segs = [['frederiksberg', 'condo', 'Frederiksberg, ejerlejligheder'], ['hvidovre', 'villa', 'Hvidovre, villaer'], ['hvidovre', 'terraced house', 'Hvidovre, rækkehuse']];
  for (const [area, type, label] of segs) {
    const m1 = D.salesList.filter(s => s.area === area && s.type === type && monthKey(s.date) === k1);
    const m2 = D.salesList.filter(s => s.area === area && s.type === type && monthKey(s.date) === k2);
    const since = (D.meta.tracking_since || {})[area];
    const notTracked = since && iso(new Date(prev.getFullYear(), prev.getMonth() + 1, 0)) < since;
    const v1 = m1.length ? mean(m1.map(s => s.kr_m2)) : null;
    const v2 = m2.length ? mean(m2.map(s => s.kr_m2)) : null;
    tiles.append(el('div', { class: 'tile' },
      el('div', { class: 'label' }, label),
      el('div', { class: 'value' }, v1 ? krm2(v1) : '–'),
      el('div', { class: 'delta' }, v1
        ? `${m1.length} salg` + (v2 ? ` · ${fmtPct(pct(v1, v2))} ift. ${MONTHS[prev2.getMonth()]}` : '')
        : notTracked ? `Følges fra ${fmtDate(since)}` : 'Ingen registrerede salg endnu')));
  }
  const fdSeries = (D.fd && D.fd.series) || {};
  for (const [key, label] of [['frederiksberg:ejerlejlighed', 'Finans Danmark, Frederiksberg ejerl.'], ['hvidovre:hus', 'Finans Danmark, Hvidovre huse']]) {
    const s = fdSeries[key] || [];
    if (!s.length) continue;
    const [q, v] = s[s.length - 1];
    const yearAgo = s.find(([qq]) => qq === `${+q.slice(0, 4) - 1}${q.slice(4)}`);
    tiles.append(el('div', { class: 'tile' },
      el('div', { class: 'label' }, `${label} (${q})`),
      el('div', { class: 'value' }, krm2(v)),
      el('div', { class: 'delta' }, yearAgo ? `${fmtPct(pct(v, yearAgo[1]))} på et år` : 'kvartalstal')));
  }
  box.append(tiles);
}

/* ------------------------------------------------------------------ area sections */
const AREAS = [
  {
    key: 'frederiksberg', types: [{ key: 'condo', label: 'Ejerlejligheder', color: '--series-1' }],
    fd: ['frederiksberg:ejerlejlighed', 'Finans Danmark, kvartal'], center: [55.680, 12.530], zoom: 14, mapZips: true,
  },
  {
    key: 'hvidovre', types: [{ key: 'villa', label: 'Villa', color: '--series-1' }, { key: 'terraced house', label: 'Rækkehus', color: '--series-2' }],
    fd: ['hvidovre:hus', 'Finans Danmark, parcel-/rækkehus, kvartal'], center: [55.640, 12.470], zoom: 13, mapTypes: true, salesList: true,
  },
];

function buildArea(A) {
  const sec = document.getElementById(`area-${A.key}`);
  const st = { mode: 'dag', years: 1, mapType: A.mapTypes ? 'villa' : null, view: 'hex' };
  const yearsSeg = seg([[1, '1 år'], [2, '2 år'], [5, '5 år']], st.years, v => { st.years = v; render(); }, 'Periode');
  const modeSeg = seg([['dag', 'Pr. dag'], ['maaned', 'Pr. måned']], st.mode, v => {
    st.mode = v; st.years = v === 'dag' ? 1 : 5; yearsSeg.set(st.years); render();
  }, 'Visning');
  sec.append(el('div', { class: 'controls' }, modeSeg, yearsSeg));

  const legend = () => el('div', { class: 'legend' },
    A.types.map(t => el('span', {}, el('span', { class: 'key dot', style: `background:${cssVar(t.color)}` }), t.label)),
    el('span', {}, el('span', { class: 'key', style: `background:${cssVar('--ref')}` }), A.fd[1]));
  const typeLegend = () => el('div', { class: 'legend' }, A.types.map(t => el('span', {}, el('span', { class: 'key', style: `background:${cssVar(t.color)}` }), t.label)));
  const u1 = el('div', { class: 'chart' }), u2 = el('div', { class: 'chart' });
  const ul1 = el('div'), ul2 = el('div');
  const drops = el('p', { class: 'muted' });
  sec.append(el('h3', {}, 'Udbudspris pr. m² (median af boliger til salg)'), ul1, u1, el('h3', {}, 'Antal boliger til salg'), ul2, u2, drops);

  const c1 = el('div', { class: 'chart' }), c2 = el('div', { class: 'chart' });
  const l1 = el('div'), l2 = el('div');
  const note = el('p', { class: 'muted' });
  const table = el('details', { class: 'more' });
  sec.append(el('h3', {}, 'Salgspris pr. m² (tinglyste salg)'), l1, c1, el('h3', {}, 'Samlet salgspris'), l2, c2, note, table);

  // map
  st.mapSrc = 'udbud';
  st.changeDays = 7;
  sec.append(el('h3', {}, 'Kort over priser (kr/m²)'));
  const mapCtl = el('div', { class: 'controls' });
  mapCtl.append(seg([['udbud', 'Til salg'], ['salg', 'Solgt']], st.mapSrc, v => { st.mapSrc = v; drawMap(); }, 'Datakilde'));
  const viewSeg = seg([['hex', 'Områder'], ['dots', 'Enkelte boliger']], st.view, v => { st.view = v; drawMap(); }, 'Kortvisning');
  st.zip = 'alle';
  if (A.mapZips) mapCtl.append(seg([['alle', 'Samlet'], ['2000', '2000 Frederiksberg'], ['C', 'Frederiksberg C']], st.zip, v => { st.zip = v; drawMap(); }, 'Postnummer'));
  if (A.mapTypes) mapCtl.append(seg([['villa', 'Villa'], ['terraced house', 'Rækkehus'], ['begge', 'Begge']], st.mapType, v => { st.mapType = v; drawMap(); }, 'Boligtype'));
  mapCtl.append(viewSeg);
  const fPrice = rangeFilter('Pris', 'mio. kr', () => drawMap(), 1e6);
  const fM2 = rangeFilter('Areal', 'm²', () => drawMap());
  const filterRow = el('div', { class: 'controls' }, fPrice, fM2);
  mapCtl.append(el('span', { class: 'muted', style: 'align-self:center' }, 'Nyt og prisfald:'), seg([[1, '1 dag'], [7, '7 dage'], [30, '30 dage']], st.changeDays, v => { st.changeDays = v; drawMap(); }, 'Ændringer'));
  const mapDiv = el('div', { class: 'map' });
  const mapLegend = el('div', { class: 'maplegend' });
  sec.append(mapCtl, filterRow, mapDiv, mapLegend);
  const map = makeMap(mapDiv, A);
  map.on('zoomend', () => drawMap());

  let listBox;
  if (A.salesList) { listBox = el('div', { class: 'sales-list' }); sec.append(listBox); }

  function salesFor(years) {
    const from = new Date(TODAY - years * 365.25 * DAY);
    return D.salesList.filter(s => s.area === A.key && s.d >= from && A.types.some(t => t.key === s.type));
  }

  function render() {
    const sales = salesFor(st.years);
    const from = new Date(TODAY - st.years * 365.25 * DAY);
    const fd = ((D.fd && D.fd.series && D.fd.series[A.fd[0]]) || [])
      .map(([q, v]) => ({ x: quarterMid(q), y: v, q })).filter(p => p.x >= from);
    l1.replaceChildren(legend());
    l2.replaceChildren(el('div', { class: 'legend' }, A.types.map(t => el('span', {}, el('span', { class: 'key dot', style: `background:${cssVar(t.color)}` }), t.label))));
    const since = D.meta.tracking_since && D.meta.tracking_since[A.key] ? parseDate(D.meta.tracking_since[A.key]) : null;
    const opts = { from, to: TODAY, mode: st.mode, since };
    const ud = A.types.map(t => ({
      ...t, sales: Object.entries(D.udbud).map(([date, v]) => v[`${A.key}:${t.key}`] && ({ date, d: parseDate(date), kr_m2: v[`${A.key}:${t.key}`].median_kr_m2, count: v[`${A.key}:${t.key}`].n }))
        .filter(x => x && x.d >= from && x.kr_m2),
    }));
    const empt = `Udbudspriser opsamles hver dag fra ${since ? fmtDate(iso(since)) : 'start'} – grafen bliver længere for hver kørsel.`;
    ul1.replaceChildren(typeLegend());
    ul2.replaceChildren(typeLegend());
    drawChart(u1, ud, { ...opts, metric: 'kr_m2', fmt: krm2, plain: true, sinceLabel: 'data fra her', emptyTxt: empt });
    drawChart(u2, ud, { ...opts, metric: 'count', fmt: v => `${nf.format(v)} boliger`, plain: true, sinceLabel: 'data fra her', emptyTxt: empt });
    drops.textContent = priceDropsText(A);
    drawChart(c1, A.types.map(t => ({ ...t, sales: sales.filter(s => s.type === t.key) })), { ...opts, metric: 'kr_m2', fmt: krm2, ref: fd, refLabel: A.fd[1] });
    drawChart(c2, A.types.map(t => ({ ...t, sales: sales.filter(s => s.type === t.key) })), { ...opts, metric: 'amount', fmt: kr });
    note.textContent = st.mode === 'dag'
      ? 'Prikker: salg pr. dag (større prik = flere salg). Linje: gennemsnit af de seneste 30 dage.'
      : 'Søjler: gennemsnit pr. måned, tallet over søjlen er antal salg. De seneste 3 måneder er lysere, fordi de er foreløbige.';
    renderTable(table, sales);
    drawMap();
    if (listBox) renderSalesList(listBox);
  }

  function drawMap() {
    const since = (D.meta.tracking_since || {})[A.key] || '';
    let items = st.mapSrc === 'salg'
      ? salesFor(st.years).filter(s => s.lat && s.lon)
      : Object.values(D.cases).filter(c => c.area === A.key && c.status === 'aktiv' && c.lat && c.m2 && c.price && A.types.some(t => t.key === c.type))
        .map(c => listingItem(c, since, st.changeDays));
    if (st.mapType && st.mapType !== 'begge') items = items.filter(s => s.type === st.mapType);
    items = items.filter(s => fPrice.test(s.amount) && fM2.test(s.m2));
    if (st.zip !== 'alle') items = items.filter(s => (st.zip === '2000') === (zipOf(s) === 2000));
    const marks = Object.values(D.cases).filter(c => c.status === 'aktiv' && c.lat && (c.tags || []).length &&
      (c.area === A.key || (c.area === 'fulgt' && map.getBounds().pad(0.5).contains([c.lat, c.lon]))));
    const demo = A.key === 'hvidovre' ? topDemolition().slice(0, 10).filter(c => c.status === 'aktiv' && c.lat) : [];
    const auto = map.getZoom() >= 17;
    drawSalesMap(map, items, marks, st.view === 'dots' || auto ? 'dots' : 'hex', mapLegend, { src: st.mapSrc, demo, days: st.changeDays });
  }

  render();
  let rt;
  addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(render, 200); });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', render);
}

function quarterMid(q) {
  const y = +q.slice(0, 4), k = +q.slice(5);
  return new Date(y, (k - 1) * 3 + 1, 15);
}

function renderTable(details, sales) {
  const months = [...new Set(sales.map(s => monthKey(s.date)))].sort().reverse();
  const types = [...new Set(sales.map(s => s.type))];
  const t = el('table', { class: 'data' },
    el('thead', {}, el('tr', {}, el('th', {}, 'Måned'), types.flatMap(ty => [el('th', {}, `${TYPE_LABEL[ty]}: antal`), el('th', {}, 'kr/m²'), el('th', {}, 'pris')]))),
    el('tbody', {}, months.map(m => el('tr', {}, el('td', {}, monthLabel(m)), types.flatMap(ty => {
      const ss = sales.filter(s => s.type === ty && monthKey(s.date) === m);
      return ss.length
        ? [el('td', {}, ss.length), el('td', {}, nf.format(mean(ss.map(s => s.kr_m2)))), el('td', {}, nf.format(mean(ss.map(s => s.amount))))]
        : [el('td', {}, '–'), el('td', {}, ''), el('td', {}, '')];
    })))));
  details.replaceChildren(el('summary', {}, 'Vis tal pr. måned'), months.length ? t : el('p', { class: 'empty' }, 'Ingen salg i perioden.'));
}

function renderSalesList(box) {
  const all = D.salesList.filter(s => s.area === 'hvidovre').slice().reverse();
  const cutoff = new Date(TODAY - 30 * DAY);
  let list = all.filter(s => s.d >= cutoff), title = 'Salg de seneste 30 dage';
  if (list.length < 5) { list = all.slice(0, 10); title = 'Seneste registrerede salg'; }
  box.replaceChildren(el('h3', {}, title), list.length ? el('table', { class: 'data' },
    el('thead', {}, el('tr', {}, ['Dato', 'Adresse', 'Type', 'Pris', 'm²', 'kr/m²'].map((h, i) => el('th', { style: i === 1 || i === 2 ? 'text-align:left' : null }, h)))),
    el('tbody', {}, list.map(s => el('tr', {},
      el('td', {}, fmtShort(s.date) + ' ' + s.date.slice(2, 4)), el('td', { style: 'text-align:left' }, s.address.split(',')[0]),
      el('td', { style: 'text-align:left' }, TYPE_LABEL[s.type] || s.type), el('td', {}, nf.format(s.amount)),
      el('td', {}, s.m2), el('td', {}, nf.format(s.kr_m2)))))) : el('p', { class: 'empty' }, 'Ingen salg endnu.'));
}

/* ------------------------------------------------------------------ chart */
function niceTicks(lo, hi, n = 4) {
  const span = hi - lo || Math.abs(hi) || 1;
  const step0 = span / n, mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= step0);
  const t0 = Math.floor(lo / step) * step, t1 = Math.ceil(hi / step) * step;
  const out = [];
  for (let v = t0; v <= t1 + step / 2; v += step) out.push(+v.toFixed(6));
  return out;
}
function axisFmt(v, metric) {
  if (metric === 'count') return nf.format(v);
  if (metric === 'amount') return v >= 1e6 ? (v / 1e6).toLocaleString('da-DK', { maximumFractionDigits: 1 }) + ' mio.' : nf.format(v / 1000) + 't';
  return v >= 10000 ? nf.format(v / 1000) + 't' : nf.format(v);
}
function roundTopBar(x, y, w, y0) {
  const h = y0 - y, r = Math.min(4, h, w / 2);
  if (h <= 0) return '';
  return `M${x},${y0} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y0} Z`;
}

function drawChart(box, series, o) {
  const W = Math.max(280, box.clientWidth || 600), H = 220;
  const m = { l: 52, r: 10, t: 16, b: 24 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b;
  const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img' });
  const t0 = o.from.getTime(), t1 = o.to.getTime();
  const X = d => m.l + iw * (d.getTime() - t0) / (t1 - t0);
  const surface = cssVar('--surface-1');

  // aggregate
  const groups = series.map(s => {
    const key = o.mode === 'dag' ? (x => x.date) : (x => monthKey(x.date));
    const map = new Map();
    for (const x of s.sales) { const k = key(x); if (!map.has(k)) map.set(k, []); map.get(k).push(x); }
    const pts = [...map.entries()].map(([k, xs]) => ({
      k, x: o.mode === 'dag' ? parseDate(k) : new Date(+k.slice(0, 4), +k.slice(5, 7) - 1, 1),
      y: mean(xs.map(v => v[o.metric])), n: xs.length, xs,
    })).sort((a, b) => a.x - b.x);
    let roll = [];
    if (o.mode === 'dag' && !o.plain) {
      roll = pts.map(p => {
        const w = s.sales.filter(v => v.d <= p.x && v.d > new Date(p.x - 30 * DAY));
        return { x: p.x, y: mean(w.map(v => v[o.metric])) };
      });
    }
    return { ...s, color: cssVar(s.color), pts, roll };
  });
  const ref = o.ref || [];
  const all = groups.flatMap(g => g.pts.map(p => p.y).concat(g.roll.map(p => p.y))).concat(ref.map(p => p.y));
  const hasSales = groups.some(g => g.pts.length);
  const sinceTxt = o.emptyTxt || (o.since ? `Rapporten registrerer salg fra ${fmtDate(iso(o.since))}: når en bolig forsvinder fra markedet og salget bliver tinglyst, kommer prisen med her (typisk 1–3 måneder efter salget).` : '');
  if (!hasSales && !ref.length) {
    box.replaceChildren(el('p', { class: 'empty' }, 'Ingen registrerede salg i perioden endnu. ' + sinceTxt));
    return;
  }
  let lo, hi;
  if (o.mode === 'dag') { lo = Math.min(...all) * 0.95; hi = Math.max(...all) * 1.03; } else { lo = 0; hi = Math.max(...all) * 1.08; }
  const ticks = niceTicks(lo, hi);
  lo = ticks[0]; hi = ticks[ticks.length - 1];
  const Y = v => m.t + ih - ih * (v - lo) / (hi - lo);

  const grid = sv('g', { class: 'grid' }, svg), ax = sv('g', { class: 'axis' }, svg);
  for (const t of ticks) {
    sv('line', { x1: m.l, x2: W - m.r, y1: Y(t), y2: Y(t) }, grid);
    sv('text', { x: m.l - 6, y: Y(t) + 4, 'text-anchor': 'end' }, ax).textContent = axisFmt(t, o.metric);
  }
  sv('line', { class: 'base', x1: m.l, x2: W - m.r, y1: m.t + ih, y2: m.t + ih }, svg);
  // x ticks: months
  const totalMonths = Math.round((t1 - t0) / (30.44 * DAY));
  const step = Math.max(1, Math.ceil(totalMonths / Math.max(2, Math.floor(iw / 70))));
  const startM = new Date(o.from.getFullYear(), o.from.getMonth() + 1, 1);
  for (let d = new Date(startM), i = 0; d <= o.to; d = new Date(d.getFullYear(), d.getMonth() + 1, 1), i++) {
    if ((d.getFullYear() * 12 + d.getMonth()) % step) continue;
    sv('text', { x: X(d), y: H - 6, 'text-anchor': 'middle' }, ax).textContent = step >= 12 ? String(d.getFullYear()) : `${MONTHS[d.getMonth()]} ${String(d.getFullYear()).slice(2)}`;
  }

  const prelim = new Date(TODAY.getFullYear(), TODAY.getMonth() - 2, 1);
  if (o.since && o.since > o.from) {
    const xs = X(o.since);
    sv('line', { x1: xs, x2: xs, y1: m.t, y2: m.t + ih, stroke: cssVar('--axis'), 'stroke-width': 1 }, svg);
    sv('text', { class: 'lbl', x: xs - 4, y: m.t + 2, 'text-anchor': 'end' }, svg).textContent = o.sinceLabel || 'salg registreret fra her';
  }
  const marks = sv('g', {}, svg);

  if (o.mode === 'maaned') {
    const S = groups.length;
    groups.forEach((g, si) => g.pts.forEach(p => {
      const next = new Date(p.x.getFullYear(), p.x.getMonth() + 1, 1);
      const band = X(next) - X(p.x);
      const bw = Math.max(2, Math.min(24, (band - 2) / S - 2));
      const x = X(p.x) + (band - (bw * S + 2 * (S - 1))) / 2 + si * (bw + 2);
      if (x < m.l - 1) return;
      const path = sv('path', { d: roundTopBar(x, Y(p.y), bw, Y(0)), fill: g.color, class: 'mark', tabindex: 0, opacity: p.x >= prelim ? 0.45 : 1 }, marks);
      if (bw >= 10 && !o.plain) sv('text', { class: 'lbl', x: x + bw / 2, y: Y(p.y) - 4, 'text-anchor': 'middle', 'font-size': 10 }, marks).textContent = p.n;
      bindTip(path, () => [tipRow(g.color, o.fmt(p.y), ''), el('div', {}, `${g.label} · ${monthLabel(p.k)}`),
        el('div', {}, o.plain ? `gennemsnit af ${p.n} dage` : `${p.n} salg${p.x >= prelim ? ' · foreløbig' : ''}`)]);
    }));
  } else if (o.plain) {
    groups.forEach(g => {
      if (g.pts.length > 1) sv('path', { d: 'M' + g.pts.map(p => `${X(p.x)},${Y(p.y)}`).join(' L'), fill: 'none', stroke: g.color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, marks);
      g.pts.forEach((p, i) => {
        if (g.pts.length <= 31 || i === g.pts.length - 1) sv('circle', { cx: X(p.x), cy: Y(p.y), r: 4, fill: g.color, stroke: surface, 'stroke-width': 2 }, marks);
        const hit = sv('circle', { cx: X(p.x), cy: Y(p.y), r: 12, fill: 'transparent', class: 'mark', tabindex: 0 }, marks);
        bindTip(hit, () => [tipRow(g.color, o.fmt(p.y), ''), el('div', {}, `${g.label} · ${fmtDate(p.k)}`)]);
      });
    });
  } else {
    groups.forEach(g => {
      if (g.roll.length > 1) {
        sv('path', { d: 'M' + g.roll.map(p => `${X(p.x)},${Y(p.y)}`).join(' L'), fill: 'none', stroke: g.color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, marks);
      }
    });
    groups.forEach(g => g.pts.forEach(p => {
      const r = 4 + Math.min(4, (p.n - 1) * 1.5);
      sv('circle', { cx: X(p.x), cy: Y(p.y), r, fill: g.color, stroke: surface, 'stroke-width': 2, opacity: 0.75 }, marks);
      const hit = sv('circle', { cx: X(p.x), cy: Y(p.y), r: 12, fill: 'transparent', class: 'mark', tabindex: 0 }, marks);
      bindTip(hit, () => [tipRow(g.color, o.fmt(p.y), ''), el('div', {}, `${g.label} · ${fmtDate(p.k)}`),
        ...p.xs.slice(0, 5).map(s => el('div', {}, `${s.address.split(',')[0]}: ${kr(s.amount)}, ${s.m2} m²`)),
        p.xs.length > 5 ? el('div', {}, `+ ${p.xs.length - 5} mere`) : null].filter(Boolean));
    }));
  }

  if (ref.length) {
    const rc = cssVar('--ref');
    if (ref.length > 1) sv('path', { d: 'M' + ref.map(p => `${X(p.x)},${Y(p.y)}`).join(' L'), fill: 'none', stroke: rc, 'stroke-width': 2, 'stroke-linejoin': 'round' }, marks);
    ref.forEach(p => {
      sv('circle', { cx: X(p.x), cy: Y(p.y), r: 4, fill: rc, stroke: surface, 'stroke-width': 2 }, marks);
      const hit = sv('circle', { cx: X(p.x), cy: Y(p.y), r: 12, fill: 'transparent', class: 'mark', tabindex: 0 }, marks);
      bindTip(hit, () => [tipRow(rc, o.fmt(p.y), ''), el('div', {}, `${o.refLabel} · ${p.q}`)]);
    });
  }
  svg.setAttribute('aria-label', `Graf: ${o.metric === 'kr_m2' ? 'pris pr. m²' : 'salgspris'}, ${groups.map(g => `${g.label} ${g.pts.reduce((s, p) => s + p.n, 0)} salg`).join(', ')}`);
  box.replaceChildren(svg, hasSales ? '' : el('p', { class: 'empty' }, sinceTxt));
}

/* ------------------------------------------------------------------ map */
const RAMP = ['#b6d5f8', '#84b9f3', '#519ced', '#2370cd', '#0f4a96'];
const HEX_R = 85; // metres, centre to corner (≈150 m across)

function makeMap(div, A) {
  const map = L.map(div, { scrollWheelZoom: false, zoomControl: true }).setView(A.center, A.zoom);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  const pts = D.salesList.filter(s => s.area === A.key && s.lat).map(s => [s.lat, s.lon]);
  if (pts.length > 5) map.fitBounds(L.latLngBounds(pts).pad(0.05));
  map._salesLayer = L.layerGroup().addTo(map);
  map._markLayer = L.layerGroup().addTo(map);
  return map;
}

function quantileBreaks(vals) {
  const v = vals.slice().sort((a, b) => a - b);
  if (!v.length) return [];
  return [0.2, 0.4, 0.6, 0.8].map(q => v[Math.min(v.length - 1, Math.floor(q * v.length))]);
}
const classOf = (v, br) => { let i = 0; while (i < br.length && v >= br[i]) i++; return i; };

function hexBin(sales, lat0) {
  const kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110574;
  const bins = new Map();
  for (const s of sales) {
    const x = s.lon * kx, y = s.lat * ky;
    const qf = (Math.sqrt(3) / 3 * x - y / 3) / HEX_R, rf = (2 / 3 * y) / HEX_R;
    let q = Math.round(qf), r = Math.round(rf), sx = Math.round(-qf - rf);
    const dq = Math.abs(q - qf), dr = Math.abs(r - rf), ds = Math.abs(sx + qf + rf);
    if (dq > dr && dq > ds) q = -r - sx; else if (dr > ds) r = -q - sx;
    const k = `${q},${r}`;
    if (!bins.has(k)) {
      const cx = HEX_R * (Math.sqrt(3) * q + Math.sqrt(3) / 2 * r), cy = HEX_R * 1.5 * r;
      const poly = [];
      for (let i = 0; i < 6; i++) {
        const a = Math.PI / 180 * (60 * i - 30);
        poly.push([(cy + HEX_R * Math.sin(a)) / ky, (cx + HEX_R * Math.cos(a)) / kx]);
      }
      bins.set(k, { k, poly, items: [] });
    }
    bins.get(k).items.push(s);
  }
  for (const b of bins.values()) b.avg = mean(b.items.map(s => s.kr_m2));
  return bins;
}

function saleLines(items, max = 8) {
  return items.slice().sort((a, b) => b.d - a.d).slice(0, max)
    .map(s => el('div', { class: 'pl' },
      s.url ? el('a', { href: s.url, target: '_blank', rel: 'noopener' }, s.address.split(',').slice(0, 2).join(',')) : s.address.split(',').slice(0, 2).join(','),
      el('div', { class: 'muted' }, (s.listing ? '' : `Solgt ${fmtShort(s.date)} ${s.date.slice(0, 4)} · `) + `${kr(s.amount)} · ${nf.format(s.kr_m2)} kr/m²`),
      el('div', { class: 'muted' }, areasText(s))));
}

/* a listing as a map item; flags new listings and price cuts inside the change window */
const zipOf = s => s.zip || +((s.address || '').match(/, (\d{4}) /) || [])[1] || null;

function listingItem(c, since, days) {
  const cutoff = iso(new Date(TODAY - days * DAY));
  const isNew = c.first_seen > since && c.first_seen >= cutoff;
  const h = c.price_history || [];
  let cut = null;
  for (let i = h.length - 1; i > 0; i--) {
    if (h[i][0] < cutoff) break;
    if (h[i][1] < h[i - 1][1]) { cut = { date: h[i][0], from: h[i - 1][1], to: h[i][1] }; break; }
  }
  return {
    listing: true, zip: c.zip, lat: c.lat, lon: c.lon, kr_m2: c.price / c.m2, amount: c.price, m2: c.m2, lot: c.lot, basement: c.basement, type: c.type,
    address: c.address, url: c.url, date: c.first_seen, d: parseDate(c.first_seen), isNew, cut, c,
  };
}

function isoWeek(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t - y0) / DAY + 1) / 7);
}

function priceDropsText(A) {
  const since = (D.meta.tracking_since || {})[A.key];
  if (!since) return '';
  const weeks = new Map();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(TODAY - i * 7 * DAY);
    if (iso(d) >= since || i === 0) weeks.set(isoWeek(d), 0);
  }
  for (const c of Object.values(D.cases)) {
    if (c.area !== A.key || !A.types.some(t => t.key === c.type)) continue;
    const h = c.price_history || [];
    for (let i = 1; i < h.length; i++) {
      if (h[i][1] < h[i - 1][1] && (TODAY - parseDate(h[i][0])) < 42 * DAY) {
        const w = isoWeek(parseDate(h[i][0]));
        if (weeks.has(w)) weeks.set(w, weeks.get(w) + 1);
      }
    }
  }
  return 'Prisfald pr. uge: ' + [...weeks.entries()].reverse().map(([w, n]) => `uge ${w}: ${n}`).join(' · ') + ` (registreres fra ${fmtDate(since)})`;
}

function drawSalesMap(map, items, marks, view, legendBox, opt = {}) {
  map._salesLayer.clearLayers();
  map._markLayer.clearLayers();
  const br = quantileBreaks(items.map(s => s.kr_m2));
  const surface = cssVar('--surface-1');
  const ink = cssVar('--text-primary');
  const cNew = cssVar('--series-1'), cCut = cssVar('--status-good') || '#0aac23';
  const lat0 = map.getCenter().lat;
  const bins = hexBin(items, lat0);
  const word = opt.src === 'salg' ? 'salg' : 'boliger til salg';

  if (view === 'hex') {
    for (const b of bins.values()) {
      const enough = b.items.length >= 3;
      const poly = L.polygon(b.poly, {
        color: surface, weight: 1, fillColor: enough ? RAMP[classOf(b.avg, br)] : '#9c9c9c', fillOpacity: enough ? 0.78 : 0.35,
      });
      poly.bindPopup(() => el('div', {},
        el('b', {}, enough ? krm2(b.avg) : `${krm2(b.avg)} (usikkert)`), el('div', {}, `${b.items.length} ${word}`), ...saleLines(b.items)));
      map._salesLayer.addLayer(poly);
    }
  } else {
    for (const s of items) {
      const c = L.circleMarker([s.lat, s.lon], { radius: 5, color: surface, weight: 2, fillColor: RAMP[classOf(s.kr_m2, br)], fillOpacity: 0.95 });
      c.bindPopup(() => itemPopup(s));
      map._salesLayer.addLayer(c);
    }
  }

  // changes: new listings and price cuts inside the window
  let nNew = 0, nCut = 0;
  if (opt.src !== 'salg') {
    for (const s of items) {
      if (!s.isNew && !s.cut) continue;
      if (s.isNew) nNew++;
      if (s.cut) nCut++;
      const ring = L.circleMarker([s.lat, s.lon], { radius: 9, color: s.cut ? cCut : cNew, weight: 3, fill: true, fillColor: RAMP[classOf(s.kr_m2, br)], fillOpacity: 0.95 });
      ring.bindPopup(() => itemPopup(s));
      ring.bindTooltip(s.cut ? `Prisfald ${fmtPct(pct(s.cut.to, s.cut.from))}` : 'Ny');
      map._markLayer.addLayer(ring);
    }
  }

  // demolition cases (Hvidovre)
  for (const c of opt.demo || []) {
    const icon = L.divIcon({ className: '', html: `<div class="demo-pin">${c.demo.score}</div>`, iconSize: [22, 22], iconAnchor: [11, 11] });
    const mk = L.marker([c.lat, c.lon], { icon });
    mk.bindPopup(() => el('div', {}, el('b', {}, c.address), el('div', {}, `${kr(c.price)} · byggeret ${c.demo.byggeret} m²`), el('div', {}, areasText(c)),
      el('div', {}, `Score ${c.demo.score}: ${c.demo.reasons.join(' · ')}`), infoOf(c) ? factLines(c) : null, bsLink(c.url)));
    map._markLayer.addLayer(mk);
  }

  // followed / Nyelandsvej homes
  for (const c of marks) {
    const mk = L.circleMarker([c.lat, c.lon], { radius: 8, color: surface, weight: 3, fillColor: ink, fillOpacity: 1 });
    const own = c.m2 ? c.price / c.m2 : null;
    const near = [...hexBin([{ lat: c.lat, lon: c.lon, kr_m2: 0 }], lat0).keys()][0];
    const b = bins.get(near);
    mk.bindPopup(() => el('div', {},
      el('b', {}, c.address), el('div', {}, `Udbudspris ${kr(c.price)}` + (own ? ` · ${krm2(own)}` : '')), el('div', {}, areasText(c)),
      b && own ? el('div', {}, `Området: ${krm2(b.avg)} (${b.items.length} ${word}) → ${fmtPct(pct(own, b.avg))}`) : el('div', {}, `Ingen ${word} i området`),
      infoOf(c) ? factLines(c) : null,
      bsLink(c.url)));
    mk.bindTooltip(c.address.split(',').slice(0, 2).join(','));
    map._markLayer.addLayer(mk);
  }

  // legend
  const kids = [];
  if (br.length) {
    const edges = [null, ...br, null];
    RAMP.forEach((col, i) => {
      const lo = edges[i], hi = edges[i + 1];
      const txt = lo == null ? `under ${nf.format(hi / 1000)}t` : hi == null ? `${nf.format(lo / 1000)}t+` : `${nf.format(lo / 1000)}–${nf.format(hi / 1000)}t`;
      kids.push(el('span', { class: 'sw', style: `background:${col}` }), el('span', {}, txt), el('span', { class: 'gap' }));
    });
    if (view === 'hex') kids.push(el('span', { class: 'sw', style: 'background:#9c9c9c;opacity:.5' }), el('span', {}, 'færre end 3'), el('span', { class: 'gap' }));
  } else {
    kids.push(el('span', {}, opt.src === 'salg'
      ? 'Ingen registrerede salg endnu – kortet fyldes op, efterhånden som solgte boliger bliver tinglyst.'
      : 'Ingen boliger til salg med placering.'));
  }
  if (opt.src !== 'salg') {
    kids.push(el('span', { class: 'ring', style: `border-color:${cNew}` }), el('span', {}, `ny (${nNew})`), el('span', { class: 'gap' }),
      el('span', { class: 'ring', style: `border-color:${cCut}` }), el('span', {}, `prisfald (${nCut})`), el('span', { class: 'gap' }));
  }
  if ((opt.demo || []).length) kids.push(el('span', { class: 'demo-pin small' }, '#'), el('span', {}, 'nedrivningscase (score)'), el('span', { class: 'gap' }));
  if (marks.length) kids.push(el('span', { class: 'sw', style: `background:${ink};border-radius:50%;width:10px` }), el('span', {}, 'dine boliger'), el('span', { class: 'gap' }));
  kids.push(el('span', {}, `· ${items.length} ${word} · kr/m²` + (opt.src !== 'salg' ? ` · ændringer de seneste ${opt.days} ${opt.days === 1 ? 'dag' : 'dage'}` : '')));
  legendBox.replaceChildren(...kids);
}

function itemPopup(s) {
  if (!s.listing) {
    return el('div', {}, el('b', {}, s.address), el('div', {}, `Solgt ${fmtDate(s.date)} for ${kr(s.amount)} · ${krm2(s.kr_m2)}`),
      el('div', {}, areasText(s)), bsLink(s.url));
  }
  return el('div', {},
    el('b', {}, s.address), el('div', {}, `Udbudspris ${kr(s.amount)} · ${krm2(s.kr_m2)}`), el('div', {}, areasText(s)),
    s.isNew ? el('div', {}, `Ny på markedet ${fmtDate(s.date)}`) : null,
    s.cut ? el('div', {}, `Prisfald ${fmtDate(s.cut.date)}: ${kr(s.cut.from)} → ${kr(s.cut.to)} (${fmtPct(pct(s.cut.to, s.cut.from))})`) : null,
    s.c && infoOf(s.c) ? factLines(s.c) : null,
    bsLink(s.url));
}

/* ------------------------------------------------------------------ nedrivningscases */
function topDemolition() {
  const cutoff = iso(new Date(TODAY - 30 * DAY));
  return Object.values(D.cases)
    .filter(c => c.area === 'hvidovre' && c.demo && (c.status === 'aktiv' || (c.removed_at && c.removed_at >= cutoff)))
    .sort((a, b) => (b.status === 'aktiv') - (a.status === 'aktiv') || b.demo.score - a.demo.score);
}

function demoRow(c, since) {
  const [stLabel, stCls] = STATUS[c.status] || [c.status, ''];
  const isNew = c.first_seen > since && (TODAY - parseDate(c.first_seen)) <= 7 * DAY;
  return el('div', { class: 'card' },
    c.image ? el('img', { src: c.image, alt: '', loading: 'lazy' }) : el('div', { class: 'noimg' }),
    el('div', {},
      el('div', { class: 'row' },
        el('span', { class: 'score' }, `Score ${c.demo.score}`),
        el('a', { class: 'addr', href: c.url, target: '_blank', rel: 'noopener' }, c.address.split(',')[0]),
        isNew ? el('span', { class: 'badge k-ny' }, 'Ny') : null,
        c.status !== 'aktiv' ? el('span', { class: `badge ${stCls}` }, stLabel) : null,
        c.sale ? el('span', {}, `Solgt ${kr(c.sale.amount)}`) : null),
      el('div', { class: 'price' }, kr(c.price)),
      el('div', { class: 'facts' }, `${areasText(c)} · byggeret ${c.demo.byggeret} m² (${c.demo.byggeret_kilde || '30% af grunden'}) · ${nf.format(c.demo.kr_grund_m2)} kr/grund-m²`),
      el('div', { class: 'facts' }, c.demo.reasons.join(' · ')),
      infoOf(c) ? factChips(c) : null));
}

const DEMO_BREAKS = [6, 9, 12, 15]; // score classes -> RAMP

function renderNedrivning() {
  const box = document.getElementById('nedrivning-list');
  if (!box) return;
  const since = (D.meta.tracking_since || {}).hvidovre || '';
  const all = topDemolition();
  const st = { min: 0 };
  const ctl = document.getElementById('nedrivning-ctl');
  const count = document.getElementById('nedrivning-count');
  const legend = document.getElementById('nedrivning-legend');
  const fPrice = rangeFilter('Pris', 'mio. kr', () => draw(), 1e6);
  const fM2 = rangeFilter('Hus', 'm²', () => draw());
  const fLot = rangeFilter('Grund', 'm²', () => draw());
  ctl.replaceChildren(el('span', { class: 'muted', style: 'align-self:center' }, 'Minimum score:'),
    seg([[0, 'Alle'], [8, '8+'], [12, '12+']], st.min, v => { st.min = v; draw(); }, 'Minimum score'),
    el('div', { class: 'controls', style: 'width:100%' }, fPrice, fM2, fLot));

  const mapDiv = document.getElementById('nedrivning-map');
  const map = L.map(mapDiv, { scrollWheelZoom: false, zoomSnap: 0.25 }).setView([55.640, 12.470], 13);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  const pts = all.filter(c => c.lat).map(c => [c.lat, c.lon]);
  const fit = () => { map.invalidateSize(); if (pts.length > 1) map.fitBounds(L.latLngBounds(pts).pad(0.05)); };
  fit();
  const layer = L.layerGroup().addTo(map);
  map.on('moveend', () => drawList());
  addEventListener('load', fit);

  function visible() {
    return all.filter(c => c.demo.score >= st.min && fPrice.test(c.price) && fM2.test(c.m2) && fLot.test(c.lot));
  }

  function draw() {
    layer.clearLayers();
    const surface = cssVar('--surface-1');
    for (const c of visible().slice().sort((a, b) => a.demo.score - b.demo.score)) {
      if (!c.lat) continue;
      const active = c.status === 'aktiv';
      const mk = L.circleMarker([c.lat, c.lon], {
        radius: 7, color: surface, weight: 2, fillOpacity: active ? 0.95 : 0.5,
        fillColor: active ? RAMP[classOf(c.demo.score, DEMO_BREAKS)] : '#9c9c9c',
      });
      mk.bindTooltip(`Score ${c.demo.score} · ${c.address.split(',')[0]}`);
      mk.bindPopup(() => el('div', {},
        el('b', {}, `Score ${c.demo.score} · ${c.address.split(',')[0]}`),
        el('div', {}, `${kr(c.price)}` + (active ? '' : ` · ${(STATUS[c.status] || [c.status])[0]}`)),
        el('div', {}, areasText(c)),
        el('div', {}, `Byggeret ${c.demo.byggeret} m² (${c.demo.byggeret_kilde || '30% af grunden'})`),
        el('div', { class: 'muted' }, c.demo.reasons.join(' · ')),
        infoOf(c) ? factLines(c) : null,
        bsLink(c.url)));
      layer.addLayer(mk);
    }
    const kids = [];
    const edges = [null, ...DEMO_BREAKS, null];
    RAMP.forEach((col, i) => {
      const lo = edges[i], hi = edges[i + 1];
      kids.push(el('span', { class: 'sw', style: `background:${col}` }),
        el('span', {}, lo == null ? `under ${hi}` : hi == null ? `${lo}+` : `${lo}–${hi - 1}`), el('span', { class: 'gap' }));
    });
    kids.push(el('span', { class: 'sw', style: 'background:#9c9c9c;opacity:.6' }), el('span', {}, 'fjernet/solgt'), el('span', { class: 'gap' }), el('span', {}, '· point'));
    legend.replaceChildren(...kids);
    drawList();
  }

  function drawList() {
    const b = map.getBounds();
    const vis = visible();
    const list = vis.filter(c => !c.lat || b.contains([c.lat, c.lon]));
    count.textContent = `Viser ${list.length} af ${vis.length} villaer` + (list.length < vis.length ? ' i kortudsnittet – zoom ud for at se alle' : '') + '.';
    if (!list.length) { box.replaceChildren(el('p', { class: 'empty' }, 'Ingen villaer i dette udsnit.')); return; }
    const top = list.slice(0, 10), rest = list.slice(10);
    box.replaceChildren(...top.map(c => demoRow(c, since)),
      rest.length ? el('details', { class: 'more' }, el('summary', {}, `Vis alle (${list.length})`), el('div', { class: 'cards' }, rest.map(c => demoRow(c, since)))) : '');
  }

  if (!all.length) { box.replaceChildren(el('p', { class: 'empty' }, 'Ingen villaer opfylder kravene lige nu.')); return; }
  draw();
}

/* ------------------------------------------------------------------ house facts */
const infoOf = c => c && D.husinfo[c.addressID];
const NORTHISH = ['N', 'NØ', 'NV'];
const SUNNY = ['S', 'SV', 'SØ', 'V'];
const DIR_WORD = { N: 'nord', NØ: 'nordøst', Ø: 'øst', SØ: 'sydøst', S: 'syd', SV: 'sydvest', V: 'vest', NV: 'nordvest' };
const m1 = v => v.toLocaleString('da-DK', { maximumFractionDigits: 1 });

/* one entry per topic: level good | ok | warn | bad, a short chip text and a longer line */
function houseFacts(c) {
  const h = infoOf(c);
  if (!h) return [];
  const out = [];
  const f = h.flood;
  if (f) {
    const where = [f.havvand_nu && 'havvand ved stormflod i dag', !f.havvand_nu && f.havvand_2050 && 'havvand ved stormflod i 2050',
      !f.havvand_nu && !f.havvand_2050 && f.havvand_2050_hoj && 'havvand i 2050 (meget højt scenarie)',
      f.lavning_m > 0 && `lavning op til ${m1(f.lavning_m * 100)} cm ved skybrud`].filter(Boolean);
    const lvl = { ingen: 'good', lav: 'ok', mellem: 'warn', høj: 'bad' }[f.level];
    out.push({ key: 'flood', level: lvl, chip: f.level === 'ingen' ? 'Ingen oversvømmelse' : `Oversvømmelse: ${f.level}`,
      line: f.level === 'ingen' ? 'Oversvømmelse: ingen risiko fundet (havvand og skybrud)' : `Oversvømmelse ${f.level}: ${where.join(', ')}` });
  }
  const n = h.noise;
  if (n) {
    const db = n.lden_facade;
    const band = db == null ? 'under 55 dB' : db >= 75 ? '75+ dB' : `${db}–${db + 4} dB`;
    const lvl = db == null ? 'good' : db < 60 ? 'ok' : db < 65 ? 'warn' : 'bad';
    out.push({ key: 'noise', level: lvl, chip: db == null ? 'Stille' : `Støj ${band}`,
      line: `Vejstøj ved mest udsatte facade: ${band}` + (db != null && db >= 60 ? ' (over grænseværdien 58 dB)' : '') });
  }
  const s = h.sun;
  if (s && s.garden_dir) {
    const d = s.garden_dir;
    const lvl = SUNNY.includes(d) ? 'good' : NORTHISH.includes(d) ? 'warn' : 'ok';
    let line = `Have mod ${DIR_WORD[d]} (${s.garden_deg}°)`;
    if (s.shadow && NORTHISH.includes(d)) line += ` – husets skygge når ca. ${m1(s.shadow.jun)} m ind i haven midt på dagen i juni og ${m1(s.shadow.mar)} m i marts/september`;
    else if (['V', 'SV', 'NV'].includes(d)) line += ' – eftermiddags- og aftensol';
    else if (['Ø', 'SØ', 'NØ'].includes(d)) line += ' – morgen- og formiddagssol';
    if (s.height) line += ` · hus skønnet ${m1(s.height)} m højt`;
    out.push({ key: 'sun', level: lvl, chip: `Have mod ${d}`, line });
  }
  const t = h.traffic, big = s && s.big_road;
  if (t || big) {
    const own = t && t.own;
    const bigAadt = t && t.big && t.big.aadt;
    const near = big && big.dist <= 60 && (!bigAadt || bigAadt >= 5000);
    const lvl = (own && own.aadt >= 5000) || near ? 'warn' : 'good';
    const parts = [own ? `${nf.format(own.aadt)} biler/døgn på vejen (${own.year})` : 'vejen er ikke talt (typisk lille villavej)'];
    if (big) parts.push(`${big.name} ${big.dist} m væk` + (bigAadt ? ` (${nf.format(bigAadt)} biler/døgn)` : ''));
    out.push({ key: 'traffic', level: lvl, chip: own && own.aadt >= 5000 ? 'Trafikeret vej' : near ? `${big.name} ${big.dist} m` : 'Rolig vej',
      line: 'Trafik: ' + parts.join(' · ') });
  }
  if (h.soil) {
    const v2 = h.soil.some(x => x.niveau === 'V2'), v1 = h.soil.some(x => x.niveau === 'V1');
    out.push({ key: 'soil', level: v2 ? 'bad' : v1 ? 'warn' : 'good', chip: v2 ? 'Jord V2' : v1 ? 'Jord V1' : 'Ren jord',
      line: v2 || v1 ? `Jordforurening ${v2 ? 'V2 (konstateret)' : 'V1 (mulig)'}: ${h.soil.map(x => x.navn || x.nr).join(', ')}` : 'Ingen kortlagt jordforurening' });
  }
  if ('plan' in h) {
    const p = h.plan;
    const pctv = p && p.bebygpct ? p.bebygpct : 30;
    const right = c.lot ? ` = ${nf.format(Math.round(c.lot * pctv / 100))} m² byggeret` : '';
    out.push({ key: 'plan', level: 'info', chip: `Bebyggelse ${pctv}%`, link: p && p.link,
      line: p ? `Lokalplan ${p.nr} ${p.navn || ''}` + (p.delomraade ? ` (${p.delomraade})` : '') + ': ' +
        (p.bebygpct ? `bebyggelsesprocent ${p.bebygpct}%${right}` : `ingen bebyggelsesprocent i planen – bygningsreglementets 30%${right}`) +
        (p.maxetager ? `, maks ${m1(p.maxetager)} etager` : '') + (p.maxhoejde ? `, maks ${m1(p.maxhoejde)} m` : '')
        : `Ingen lokalplan – bygningsreglementets 30%${right}` });
  }
  return out;
}

function factChips(c) {
  return el('div', { class: 'row chips' }, ...houseFacts(c).map(x => el('span', { class: `hb hb-${x.level}`, title: x.line }, x.chip)));
}

function factLines(c) {
  return el('div', { class: 'facts-lines' }, ...houseFacts(c).map(x => el('div', { class: `fl hb-${x.level}` },
    x.line, x.link ? el('span', {}, ' · ', el('a', { href: x.link, target: '_blank', rel: 'noopener' }, 'læs')) : null)));
}

/* ------------------------------------------------------------------ compare (2–4 homes, kept in this browser) */
const CMP_KEY = 'bolig-compare';
const cmpGet = () => { try { return JSON.parse(localStorage.getItem(CMP_KEY)) || []; } catch { return []; } };
const cmpSet = ids => { localStorage.setItem(CMP_KEY, JSON.stringify(ids)); renderCompare(); syncCompareToggles(); };

function compareToggle(c) {
  const b = el('button', { type: 'button', class: 'cmp', 'data-case': c.caseID, onclick: () => {
    const ids = cmpGet();
    if (ids.includes(c.caseID)) cmpSet(ids.filter(x => x !== c.caseID));
    else if (ids.length >= 4) alert('Du kan sammenligne op til 4 boliger. Fjern en først.');
    else cmpSet([...ids, c.caseID]);
  } });
  setToggle(b, cmpGet().includes(c.caseID));
  return el('div', { class: 'row' }, b);
}
function setToggle(b, on) {
  b.setAttribute('aria-pressed', String(on));
  b.textContent = on ? '✓ Sammenlignes' : '+ Sammenlign';
}
function syncCompareToggles() {
  const ids = cmpGet();
  document.querySelectorAll('button.cmp').forEach(b => setToggle(b, ids.includes(b.dataset.case)));
}

function renderCompare() {
  const box = document.getElementById('compare');
  if (!box) return;
  const homes = cmpGet().map(id => D.cases[id]).filter(Boolean);
  if (!homes.length) { box.replaceChildren(); return; }
  const fact = (c, k) => { const f = houseFacts(c).find(x => x.key === k); return f ? el('span', { class: `hb-${f.level} fl` }, f.line.replace(/^[^:]*: /, '')) : '–'; };
  const h = c => infoOf(c) || {};
  const rows = [
    ['Pris', c => kr(c.price)],
    ['Kr/m²', c => c.m2 ? krm2(c.price / c.m2) : '–'],
    ['Bolig', c => c.m2 ? `${Math.round(c.m2)} m²` : '–'],
    ['Grund', c => c.lot ? `${nf.format(c.lot)} m²` : '–'],
    ['Kælder', c => c.basement ? `${Math.round(c.basement)} m²` : '–'],
    ['Værelser', c => c.rooms || '–'],
    ['Bygget', c => c.year_built ? `${c.year_built}` + (c.year_renov ? ` (renoveret ${c.year_renov})` : '') : '–'],
    ['Energimærke', c => (c.energy || '–').toUpperCase()],
    ['Dage til salg', c => c.daysOnMarket ?? '–'],
    ['Oversvømmelse', c => fact(c, 'flood')],
    ['Støj', c => fact(c, 'noise')],
    ['Have og sol', c => fact(c, 'sun')],
    ['Trafik', c => fact(c, 'traffic')],
    ['Jord', c => fact(c, 'soil')],
    ['Lokalplan', c => fact(c, 'plan')],
  ];
  const head = el('tr', {}, el('th', {}, ''), ...homes.map(c => el('th', {},
    el('a', { href: c.url, target: '_blank', rel: 'noopener' }, c.address.split(',')[0]), ' ',
    el('button', { type: 'button', class: 'x', 'aria-label': 'Fjern', onclick: () => cmpSet(cmpGet().filter(x => x !== c.caseID)) }, '×'))));
  const body = rows.map(([label, f]) => el('tr', {}, el('th', {}, label), ...homes.map(c => el('td', {}, f(c)))));
  box.replaceChildren(el('div', { class: 'compare' },
    el('div', { class: 'row' }, el('h3', { style: 'margin:0' }, `Sammenligning (${homes.length})`),
      el('button', { type: 'button', class: 'linkbtn', onclick: () => cmpSet([]) }, 'Ryd')),
    homes.length < 2 ? el('p', { class: 'muted' }, 'Vælg mindst én bolig mere med “+ Sammenlign”.') : null,
    el('div', { class: 'cmp-scroll' }, el('table', { class: 'cmp-table' }, el('thead', {}, head), el('tbody', {}, ...body)))));
}

/* ------------------------------------------------------------------ villaer til salg i Hvidovre */
function villaRow(c, since) {
  const isNew = c.first_seen > since && (TODAY - parseDate(c.first_seen)) <= 7 * DAY;
  const hist = c.price_history || [];
  const drop = hist.length > 1 && hist[hist.length - 1][1] < hist[0][1] ? pct(hist[hist.length - 1][1], hist[0][1]) : null;
  return el('div', { class: 'card' },
    c.image ? el('img', { src: c.image, alt: '', loading: 'lazy' }) : el('div', { class: 'noimg' }),
    el('div', {},
      el('div', { class: 'row' },
        el('a', { class: 'addr', href: c.url, target: '_blank', rel: 'noopener' }, c.address.split(',')[0]),
        isNew ? el('span', { class: 'badge k-ny' }, 'Ny') : null,
        drop != null ? el('span', { class: 'delta-down' }, fmtPct(drop)) : null),
      el('div', { class: 'price' }, kr(c.price)),
      el('div', { class: 'facts' }, [areasText(c), c.m2 ? krm2(c.price / c.m2) : null, c.energy ? `energi ${c.energy.toUpperCase()}` : null,
        c.daysOnMarket != null ? `${c.daysOnMarket} dage` : null].filter(Boolean).join(' · ')),
      infoOf(c) ? factChips(c) : el('div', { class: 'facts' }, 'Husdata hentes ved næste kørsel.'),
      el('details', { class: 'more' }, el('summary', {}, 'Detaljer'), infoOf(c) ? factLines(c) : null),
      compareToggle(c)));
}

function renderVillaer() {
  const box = document.getElementById('villa-list');
  if (!box) return;
  const since = (D.meta.tracking_since || {}).hvidovre || '';
  const all = Object.values(D.cases).filter(c => c.area === 'hvidovre' && c.type === 'villa' && c.status === 'aktiv')
    .sort((a, b) => (b.first_seen || '').localeCompare(a.first_seen || '') || a.price - b.price);
  const st = { flood: 'alle', noise: 'alle', garden: 'alle', soil: 'alle' };
  const fPrice = rangeFilter('Pris', 'mio. kr', () => draw(), 1e6);
  const fM2 = rangeFilter('Bolig', 'm²', () => draw());
  const fLot = rangeFilter('Grund', 'm²', () => draw());
  const label = t => el('span', { class: 'muted', style: 'align-self:center' }, t);
  document.getElementById('villa-ctl').replaceChildren(
    el('div', { class: 'controls' }, label('Oversvømmelse'), seg([['alle', 'Alle'], ['ikkehoj', 'Ikke høj'], ['ingen', 'Ingen']], st.flood, v => { st.flood = v; draw(); }, 'Oversvømmelse')),
    el('div', { class: 'controls' }, label('Støj'), seg([['alle', 'Alle'], ['60', 'under 60 dB'], ['55', 'under 55 dB']], st.noise, v => { st.noise = v; draw(); }, 'Støj')),
    el('div', { class: 'controls' }, label('Have'), seg([['alle', 'Alle'], ['sol', 'Syd/vest/sydøst'], ['ikkenord', 'Ikke nord']], st.garden, v => { st.garden = v; draw(); }, 'Have')),
    el('div', { class: 'controls' }, label('Jord'), seg([['alle', 'Alle'], ['ren', 'Ingen forurening']], st.soil, v => { st.soil = v; draw(); }, 'Jord')),
    el('div', { class: 'controls', style: 'width:100%' }, fPrice, fM2, fLot));

  const ok = c => {
    const h = infoOf(c) || {};
    const fl = (h.flood || {}).level, db = h.noise ? (h.noise.lden_facade ?? 50) : null, gd = (h.sun || {}).garden_dir;
    if (st.flood === 'ikkehoj' && !(fl && fl !== 'høj')) return false;
    if (st.flood === 'ingen' && fl !== 'ingen') return false;
    if (st.noise !== 'alle' && !(db != null && db < +st.noise)) return false;
    if (st.garden === 'sol' && !SUNNY.includes(gd)) return false;
    if (st.garden === 'ikkenord' && !(gd && !NORTHISH.includes(gd))) return false;
    if (st.soil === 'ren' && !(h.soil && !h.soil.length)) return false;
    return fPrice.test(c.price) && fM2.test(c.m2) && fLot.test(c.lot);
  };

  const map = L.map(document.getElementById('villa-map'), { scrollWheelZoom: false, zoomSnap: 0.25 }).setView([55.640, 12.470], 13);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  const pts = all.filter(c => c.lat).map(c => [c.lat, c.lon]);
  const fit = () => { map.invalidateSize(); if (pts.length > 1) map.fitBounds(L.latLngBounds(pts).pad(0.05)); };
  fit();
  addEventListener('load', fit);
  const layer = L.layerGroup().addTo(map);
  map.on('moveend', () => drawList());
  const count = document.getElementById('villa-count');
  const legend = document.getElementById('villa-legend');

  function draw() {
    layer.clearLayers();
    const vis = all.filter(ok);
    const br = quantileBreaks(all.filter(c => c.m2).map(c => c.price / c.m2));
    const surface = cssVar('--surface-1');
    for (const c of vis) {
      if (!c.lat) continue;
      const mk = L.circleMarker([c.lat, c.lon], { radius: 7, color: surface, weight: 2, fillOpacity: 0.95,
        fillColor: c.m2 ? RAMP[classOf(c.price / c.m2, br)] : '#9c9c9c' });
      mk.bindTooltip(`${c.address.split(',')[0]} · ${kr(c.price)}`);
      mk.bindPopup(() => el('div', {}, el('b', {}, c.address.split(',')[0]),
        el('div', {}, `${kr(c.price)}` + (c.m2 ? ` · ${krm2(c.price / c.m2)}` : '')), el('div', {}, areasText(c)),
        infoOf(c) ? factLines(c) : el('div', { class: 'muted' }, 'Husdata hentes ved næste kørsel.'), bsLink(c.url)));
      layer.addLayer(mk);
    }
    const kids = [];
    if (br.length) {
      const edges = [null, ...br, null];
      RAMP.forEach((col, i) => {
        const lo = edges[i], hi = edges[i + 1];
        kids.push(el('span', { class: 'sw', style: `background:${col}` }),
          el('span', {}, lo == null ? `under ${nf.format(hi / 1000)}t` : hi == null ? `${nf.format(lo / 1000)}t+` : `${nf.format(lo / 1000)}–${nf.format(hi / 1000)}t`), el('span', { class: 'gap' }));
      });
      kids.push(el('span', {}, '· udbudspris kr/m²'));
    }
    legend.replaceChildren(...kids);
    drawList();
  }

  function drawList() {
    const b = map.getBounds();
    const vis = all.filter(ok);
    const list = vis.filter(c => !c.lat || b.contains([c.lat, c.lon]));
    const missing = all.filter(c => !infoOf(c)).length;
    count.textContent = `Viser ${list.length} af ${vis.length} villaer` + (vis.length < all.length ? ` (${all.length} i alt)` : '')
      + (list.length < vis.length ? ' i kortudsnittet – zoom ud for at se alle' : '') + '.'
      + (missing ? ` ${missing} mangler stadig husdata.` : '');
    if (!list.length) { box.replaceChildren(el('p', { class: 'empty' }, 'Ingen villaer matcher filtrene i dette udsnit.')); return; }
    const top = list.slice(0, 10), rest = list.slice(10);
    box.replaceChildren(...top.map(c => villaRow(c, since)),
      rest.length ? el('details', { class: 'more' }, el('summary', {}, `Vis alle (${list.length})`), el('div', { class: 'cards' }, rest.map(c => villaRow(c, since)))) : '');
  }

  if (!all.length) { box.replaceChildren(el('p', { class: 'empty' }, 'Ingen villaer til salg lige nu.')); return; }
  draw();
}

main();

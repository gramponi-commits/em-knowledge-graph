/* Shared helpers, hash router and small UI pieces. Each view registers itself on EM.views. */
window.EM = (function () {
  'use strict';
  const HEX = ['#c8553d', '#2a6f97', '#588157', '#8a6fb0'];
  const DESIGN_ORDER = ['Randomized trial', 'Systematic/scoping review', 'Prospective observational', 'Retrospective observational',
    'Survey/cross-sectional', 'Qualitative', 'Diagnostic accuracy', 'Guideline/consensus', 'Narrative review', 'Case report', 'Other/unclassified'];
  const DESIGN_COLOR = { 'Randomized trial': '#1d1d1b', 'Systematic/scoping review': '#4a4a46', 'Prospective observational': '#2a6f97',
    'Retrospective observational': '#7fa7c4', 'Survey/cross-sectional': '#b6cfe0', 'Qualitative': '#8a6fb0', 'Diagnostic accuracy': '#588157',
    'Guideline/consensus': '#c8553d', 'Narrative review': '#e0a899', 'Case report': '#d9c9a3', 'Other/unclassified': '#e8e6e0' };
  const SHORT = {
    'Cardiac arrest & resuscitation': 'Cardiac arrest', 'Trauma & injury': 'Trauma', 'Sepsis & infectious disease': 'Sepsis & infection',
    'COVID-19 & respiratory viruses': 'COVID-19', 'Cardiovascular emergencies': 'Cardiovascular', 'ECG & cardiac diagnostics': 'ECG',
    'Stroke & neurology': 'Stroke & neuro', 'Toxicology & substance use': 'Toxicology', 'Abdominal, GI & genitourinary': 'Abdominal & GU',
    'Allergy, endocrine & metabolic': 'Allergy & metabolic', 'Eye, ENT, dental & skin': 'Eye, ENT & skin', 'Hematology & oncology': 'Heme-onc',
    'Obstetric & gynecologic': 'Ob-gyn', 'Mental health & behavioral': 'Mental health', 'Pain, analgesia & sedation': 'Pain & sedation',
    'Airway & critical care': 'Airway & critical care', 'Point-of-care ultrasound': 'POCUS', 'Diagnostic imaging': 'Imaging',
    'Triage & risk prediction': 'Triage & risk', 'AI, digital health & telemedicine': 'AI & digital', 'Pediatric EM': 'Pediatric',
    'Geriatric EM': 'Geriatric', 'Prehospital & EMS': 'Prehospital & EMS', 'Disaster, global & environmental': 'Disaster & global',
    'Violence & safety': 'Violence & safety', 'ED operations, crowding & flow': 'ED operations', 'Education, training & simulation': 'Education',
    'Workforce, wellness & careers': 'Workforce', 'Equity, social needs & policy': 'Equity & policy'
  };
  const fmt = d3.format(',');
  const short = (id) => SHORT[id] || id;

  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'style') n.style.cssText = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat(3)) if (k !== null && k !== undefined && k !== false) n.append(k.nodeType ? k : document.createTextNode(String(k)));
    return n;
  }

  const EM = { HEX, DESIGN_ORDER, DESIGN_COLOR, fmt, short, el, views: {}, data: null, byId: null, years: [], memo: {} };

  /* ---------- tooltip ---------- */
  const tipEl = () => document.getElementById('tip');
  EM.tip = (ev, title, sub) => {
    const t = tipEl(); t.hidden = false;
    t.replaceChildren(el('div', {}, title), sub ? el('small', {}, sub) : null);
    const x = Math.min(window.innerWidth - t.offsetWidth - 8, ev.clientX + 14);
    const y = Math.min(window.innerHeight - t.offsetHeight - 8, ev.clientY + 14);
    t.style.left = Math.max(4, x) + 'px'; t.style.top = Math.max(4, y) + 'px';
  };
  EM.hideTip = () => { tipEl().hidden = true; };

  /* ---------- router: #/tab/a/b?k=v ---------- */
  EM.parse = () => {
    const raw = location.hash;
    if (raw && !raw.startsWith('#/')) {            // links from the first version: #Domain::Subtopic
      const [d, s] = decodeURIComponent(raw.slice(1)).split('::');
      return { tab: 'map', a: d || null, b: s || null, q: {} };
    }
    const [path, qs] = raw.replace(/^#\/?/, '').split('?');
    const parts = path.split('/').filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch (e) { return p; } });
    const q = {};
    new URLSearchParams(qs || '').forEach((v, k) => { q[k] = v; });
    return { tab: parts[0] || 'map', a: parts[1] || null, b: parts[2] || null, q };
  };
  EM.href = (tab, a, b, q) => {
    let h = '#/' + tab;
    if (a) h += '/' + encodeURIComponent(a);
    if (a && b) h += '/' + encodeURIComponent(b);
    const qs = Object.entries(q || {}).filter(([, v]) => v !== null && v !== undefined && v !== '' && v !== false)
      .map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
    return qs ? h + '?' + qs : h;
  };
  EM.go = (tab, a, b, q, replace) => {
    const h = EM.href(tab, a, b, q);
    if (replace) history.replaceState(null, '', h);
    else if (h !== location.hash) { skipNext = true; location.hash = h; }   // render now; the hashchange that follows is skipped
    render();
  };

  let curTab = null, skipNext = false;
  function render() {
    if (!EM.data) return;
    const r = EM.parse();
    if (!EM.views[r.tab]) r.tab = 'map';
    if (curTab && curTab !== r.tab && EM.views[curTab].hide) EM.views[curTab].hide();
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('on', v.id === 'v-' + r.tab));
    document.querySelectorAll('.tabs a').forEach((a) => { if (a.dataset.tab === r.tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    const v = EM.views[r.tab];
    if (!v.ready) { v.init(); v.ready = true; v.dirty = false; }
    else if (v.dirty) { if (v.resize) v.resize(); v.dirty = false; }
    if (curTab !== r.tab) window.scrollTo(0, 0);
    curTab = r.tab;
    v.show(r);
    EM.hideTip();
  }
  EM.render = render;

  /* ---------- small UI pieces ---------- */
  EM.stat = (v, l, cls) => el('div', { class: 'stat' }, el('div', { class: 'v ' + (cls || '') }, v), el('div', { class: 'l' }, l));

  EM.spark = (values, color, opts = {}) => {
    const YEARS = EM.years, W = 320, H = 78, pad = { l: 4, r: 4, t: 12, b: 16 };
    const svg = d3.create('svg').attr('class', 'spark').attr('viewBox', `0 0 ${W} ${H}`).attr('width', '100%').attr('role', 'img').attr('aria-label', opts.label || 'By year');
    const x = d3.scaleBand().domain(YEARS).range([pad.l, W - pad.r]).padding(0.25);
    const y = d3.scaleLinear().domain([0, d3.max(values) || 1]).nice().range([H - pad.b, pad.t]);
    const hi = opts.hi;
    svg.selectAll('rect').data(values).join('rect').attr('x', (v, i) => x(YEARS[i])).attr('width', x.bandwidth())
      .attr('y', (v) => y(v)).attr('height', (v) => H - pad.b - y(v)).attr('rx', 2).attr('fill', color)
      .attr('fill-opacity', (v, i) => hi == null || hi < 0 ? 0.8 : (i === hi ? 1 : 0.3));
    svg.selectAll('text.v').data(values).join('text').attr('class', 'v').attr('x', (v, i) => x(YEARS[i]) + x.bandwidth() / 2)
      .attr('y', (v) => y(v) - 3).attr('text-anchor', 'middle').text((v) => opts.fmt ? opts.fmt(v) : v);
    svg.selectAll('text.yr').data(YEARS).join('text').attr('class', 'yr').attr('x', (yy) => x(yy) + x.bandwidth() / 2)
      .attr('y', H - 3).attr('text-anchor', 'middle').text((yy) => "'" + String(yy).slice(2));
    return el('div', {}, opts.caption ? el('p', { class: 'cap' }, opts.caption) : null, svg.node());
  };

  EM.designBar = (designs) => {
    const tot = d3.sum(Object.values(designs));
    const keys = DESIGN_ORDER.filter((k) => designs[k]);
    const rct = designs['Randomized trial'] || 0, sr = designs['Systematic/scoping review'] || 0;
    return el('div', {},
      el('p', { class: 'cap' }, `How ${fmt(tot)} articles were designed`),
      el('div', { class: 'designbar' }, keys.map((k) => el('i', { style: `width:${100 * designs[k] / tot}%;background:${DESIGN_COLOR[k]}`, title: `${k}: ${designs[k]}` }))),
      el('div', { class: 'designkey' }, keys.filter((k) => designs[k] / tot >= 0.03).map((k) =>
        el('span', {}, el('i', { style: `background:${DESIGN_COLOR[k]}` }), `${k} ${Math.round(100 * designs[k] / tot)}%`))),
      el('p', { class: 'cap', style: 'margin-top:8px' }, `${fmt(rct)} randomized trials and ${fmt(sr)} systematic or scoping reviews.`));
  };

  EM.paperList = (papers) => el('ol', { class: 'papers' }, papers.map((p) => el('li', {},
    el('a', { href: p.u, target: '_blank', rel: 'noopener' }, p.t),
    el('span', { class: 'meta' }, `${p.j} · ${p.y} · ${fmt(p.c)} citations`))));

  /* one chart at a time: a row of small tabs over a single body */
  EM.segmented = (tabs, memoKey) => {
    const nav = el('div', { class: 'seg-nav', role: 'tablist' });
    const body = el('div', { class: 'seg-body' });
    const pick = (k) => {
      EM.memo[memoKey] = k;
      nav.querySelectorAll('button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.k === k)));
      body.replaceChildren(tabs.find((t) => t.key === k).render());
    };
    nav.append(...tabs.map((t) => el('button', { type: 'button', role: 'tab', 'data-k': t.key, onclick: () => pick(t.key) }, t.label)));
    pick(tabs.some((t) => t.key === EM.memo[memoKey]) ? EM.memo[memoKey] : tabs[0].key);
    return el('div', { class: 'seg' }, nav, body);
  };

  EM.setCard = (card, kids, onClose) => {
    if (!kids) { card.hidden = true; card.replaceChildren(); return; }
    card.replaceChildren(...[onClose ? el('button', { class: 'x', type: 'button', 'aria-label': 'Close', onclick: onClose }, '×') : null, ...kids.flat()].filter(Boolean));
    card.hidden = false; card.scrollTop = 0;
  };

  /* year control with a play button; onPick(year|null) */
  EM.timebar = (host, onPick) => {
    const years = EM.years; let cur = null, timer = null;
    const play = el('button', { class: 'play', type: 'button', 'aria-label': 'Play the years' }, '▶');
    const btns = [null, ...years].map((y) => el('button', { type: 'button', class: 'yr', 'data-y': y || '', onclick: () => { stop(); onPick(y); } }, y ? String(y) : 'All'));
    function stop() { if (timer) { clearInterval(timer); timer = null; } play.textContent = '▶'; play.setAttribute('aria-label', 'Play the years'); }
    function start() {
      let i = cur && cur < years[years.length - 1] ? years.indexOf(cur) + 1 : 0;
      play.textContent = '❚❚'; play.setAttribute('aria-label', 'Pause');
      onPick(years[i]);
      timer = setInterval(() => { i += 1; if (i >= years.length) { stop(); onPick(null); return; } onPick(years[i]); }, 1600);
    }
    play.addEventListener('click', () => (timer ? stop() : start()));
    host.replaceChildren(play, ...btns);
    return { set(y) { cur = y; btns.forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.y || '') === (y ? String(y) : '')))); }, stop };
  };

  /* ---------- boot ---------- */
  document.addEventListener('DOMContentLoaded', () => {
    fetch('data.json').then((r) => r.json()).then((data) => {
      EM.data = data; EM.years = data.meta.years; EM.byId = new Map(data.domains.map((d) => [d.id, d]));
      render();
    });
    window.addEventListener('hashchange', () => { if (skipNext) { skipNext = false; return; } render(); });
    let rt = null;
    window.addEventListener('resize', () => {
      clearTimeout(rt);
      rt = setTimeout(() => {
        for (const [name, v] of Object.entries(EM.views)) { if (!v.ready) continue; if (name === curTab) { if (v.resize) v.resize(); v.show(EM.parse()); } else v.dirty = true; }
      }, 180);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName)) return;
      const v = EM.views[curTab]; if (v && v.esc) v.esc();
    });
  });

  return EM;
})();

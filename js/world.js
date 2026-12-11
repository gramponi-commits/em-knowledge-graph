/* World: where the papers come from, and which countries specialise in which domain. */
(function () {
  'use strict';
  const { el, fmt, HEX, short } = EM;
  const ATLAS = 'https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-50m.json';
  const MIN_SPEC = 100;           // a country needs this many papers before its specialisation is shown
  let D, G, byId, host, W, H, features = null, byNum, byCC, cur = { cc: null, d: null }, failed = false;
  const cardEl = () => document.getElementById('wd-card');
  const params = (over) => Object.assign({ d: cur.d }, over || {});

  function init() {
    D = EM.data; G = D.geo; byId = EM.byId; host = document.getElementById('wd-canvas');
    byCC = new Map(G.countries.map((c) => [c.cc, c])); byNum = new Map(G.countries.filter((c) => c.num).map((c) => [c.num, c]));
    const sel = document.getElementById('wd-metric');
    sel.replaceChildren(el('option', { value: '' }, 'Number of papers'),
      el('optgroup', { label: 'Where is this domain over-represented?' }, D.domains.map((d) => el('option', { value: d.id }, d.name))));
    sel.addEventListener('change', () => EM.go('world', cur.cc, null, { d: sel.value || null }, true));
    fetch(ATLAS).then((r) => r.json()).then((topo) => {
      features = topojson.feature(topo, topo.objects.countries).features.filter((f) => f.id !== '010');
      draw();
    }).catch(() => { failed = true; document.getElementById('wd-hint').textContent = 'The world outline could not be loaded; the ranking still works.'; });
  }

  // specialisation index: the country's share of papers in a domain, divided by the share among all papers with a country
  function si(c, di) { return c.dom[di] && c.n ? (c.dom[di] / c.n) / (G.dom[di] / G.n) : 0; }

  function fillFor(c) {
    if (!c) return '#eceae4';
    if (!cur.d) { const t = Math.sqrt(c.n / G.countries[0].n); return d3.interpolateRgb('#e6e9ea', '#1f5f86')(0.12 + 0.88 * t); }
    if (c.n < MIN_SPEC) return '#eceae4';
    const di = G.order.indexOf(cur.d), v = si(c, di), col = HEX[byId.get(cur.d).group];
    return d3.interpolateRgb('#efede8', col)(Math.max(0, Math.min(1, (v - 0.5) / 1.7)));
  }

  function draw() {
    if (!features) return;
    host.replaceChildren();
    W = host.clientWidth; H = host.clientHeight;
    const wide = W > 900, right = wide ? 400 : 12, bottom = wide ? 40 : Math.round(H * 0.5);
    const proj = d3.geoNaturalEarth1().fitExtent([[12, 62], [W - right, H - bottom]], { type: 'FeatureCollection', features });
    const path = d3.geoPath(proj);
    const svg = d3.select(host).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('role', 'img').attr('aria-label', 'World map of emergency medicine research output');
    const root = svg.append('g');
    svg.call(d3.zoom().scaleExtent([1, 8]).on('zoom', (ev) => root.attr('transform', ev.transform))).on('dblclick.zoom', null);
    const hoverText = (c) => {
      if (!cur.d) return `${fmt(c.n)} papers · ${c.intl}% with authors abroad`;
      if (c.n < MIN_SPEC) return `${fmt(c.n)} papers (too few to compare)`;
      const di = G.order.indexOf(cur.d);
      return `${fmt(c.dom[di])} of ${fmt(c.n)} papers · ${si(c, di).toFixed(1)}× the world share`;
    };
    const bind = (s) => s
      .on('mousemove', (ev, f) => { const c = byNum.get(f.id); EM.tip(ev, c ? c.name : (f.properties && f.properties.name) || '', c ? hoverText(c) : 'fewer than 5 papers'); })
      .on('mouseleave', EM.hideTip)
      .on('click', (ev, f) => { ev.stopPropagation(); const c = byNum.get(f.id); if (c) EM.go('world', c.cc, null, params(), true); });
    bind(root.append('g').selectAll('path').data(features).join('path').attr('d', path)
      .attr('fill', (f) => fillFor(byNum.get(f.id))).attr('stroke', (f) => { const c = byNum.get(f.id); return c && c.cc === cur.cc ? '#1d1d1b' : '#faf9f6'; })
      .attr('stroke-width', (f) => { const c = byNum.get(f.id); return c && c.cc === cur.cc ? 1.6 : 0.5; }).style('cursor', (f) => (byNum.get(f.id) ? 'pointer' : 'default')));
    // productive countries too small to see get a dot
    const tiny = features.filter((f) => { const c = byNum.get(f.id); if (!c || c.n < 40) return false; const b = path.bounds(f); return (b[1][0] - b[0][0]) * (b[1][1] - b[0][1]) < 60; });
    bind(root.append('g').selectAll('circle').data(tiny).join('circle').attr('r', 5).attr('cx', (f) => path.centroid(f)[0]).attr('cy', (f) => path.centroid(f)[1])
      .attr('fill', (f) => fillFor(byNum.get(f.id))).attr('stroke', (f) => (byNum.get(f.id).cc === cur.cc ? '#1d1d1b' : '#faf9f6')).attr('stroke-width', 1.4).style('cursor', 'pointer'));
    svg.on('click', () => { if (cur.cc) EM.go('world', null, null, params(), true); });
  }

  function ranking() {
    let rows, title, desc, val, max;
    if (!cur.d) {
      rows = G.countries.slice(0, 14); max = rows[0].n; val = (c) => fmt(c.n);
      title = 'Where the research comes from';
      desc = `${G.countries.length} countries have at least five papers. ${G.intl}% of papers have authors in more than one country. Click a country, or pick a domain above to see who specialises in it.`;
    } else {
      const di = G.order.indexOf(cur.d);
      rows = G.countries.filter((c) => c.n >= MIN_SPEC).map((c) => Object.assign({ v: si(c, di) }, c)).sort((a, b) => b.v - a.v).slice(0, 14);
      max = rows[0].v; val = (c) => c.v.toFixed(1) + '×';
      title = `Who leans towards ${short(cur.d)}?`;
      desc = `1× means a country publishes on this domain exactly as much as the world does; 2× means twice as much of its output. Countries with fewer than ${MIN_SPEC} papers are left grey.`;
    }
    const col = cur.d ? HEX[byId.get(cur.d).group] : '#1f5f86';
    return [el('h2', {}, title), el('p', { class: 'desc' }, desc),
      el('ul', { class: 'sublist rank' }, rows.map((c) => el('li', { tabindex: 0, role: 'button', onclick: () => EM.go('world', c.cc, null, params(), true), onkeydown: (e) => { if (e.key === 'Enter') EM.go('world', c.cc, null, params(), true); } },
        el('span', {}, c.name), el('span', { class: 'meter' }, el('i', { style: `width:${100 * (cur.d ? c.v : c.n) / max}%;background:${col}` })), el('span', { class: 'trend flat' }, val(c)))))];
  }

  function countryCard(c) {
    const spec = G.order.map((id, di) => ({ id, n: c.dom[di], v: si(c, di) })).filter((x) => x.n >= 10).sort((a, b) => b.v - a.v);
    const top = spec.slice(0, 6), low = spec.slice(-3).reverse(), max = top.length ? top[0].v : 1;
    const row = (x) => el('li', { tabindex: 0, role: 'button', title: `${fmt(x.n)} papers. Click to map this domain.`, onclick: () => EM.go('world', c.cc, null, { d: x.id }, true), onkeydown: (e) => { if (e.key === 'Enter') EM.go('world', c.cc, null, { d: x.id }, true); } },
      el('span', {}, el('i', { class: 'dot', style: `background:${HEX[byId.get(x.id).group]}` }), short(x.id)), el('span', { class: 'meter' }, el('i', { style: `width:${Math.min(100, 100 * x.v / max)}%;background:${HEX[byId.get(x.id).group]}` })), el('span', { class: 'trend flat' }, x.v.toFixed(1) + '×'));
    return [
      el('div', { class: 'crumb' }, el('a', { href: EM.href('world', null, null, params()) }, '← All countries')),
      el('h2', {}, c.name),
      el('div', { class: 'stats' }, EM.stat(fmt(c.n), `papers · ${(100 * c.n / G.n).toFixed(1)}% of all`), EM.stat(c.intl.toFixed(0) + '%', 'with co-authors abroad'), EM.stat(fmt(c.lead), 'with a first author here')),
      EM.segmented([
        { key: 'spec', label: 'Leans towards', render: () => (c.n < MIN_SPEC ? el('p', { class: 'plain' }, `Too few papers (${c.n}) for a reliable profile.`) : el('div', {},
          el('p', { class: 'cap' }, 'Topic share compared with the world average'), el('ul', { class: 'sublist rank' }, top.map(row)),
          el('p', { class: 'cap', style: 'margin-top:12px' }, 'Leans away from'), el('ul', { class: 'sublist rank' }, low.map(row)))) },
        { key: 'trend', label: 'By year', render: () => EM.spark(c.by_year, '#1f5f86', { caption: 'Papers per year' }) }
      ], 'world-country')
    ];
  }

  function show(r) {
    cur = { cc: r.a && byCC.has(r.a) ? r.a : null, d: r.q.d && byId.has(r.q.d) ? r.q.d : null };
    document.getElementById('wd-metric').value = cur.d || '';
    draw();
    const c = cur.cc ? byCC.get(cur.cc) : null;
    EM.setCard(cardEl(), c ? countryCard(c) : ranking(), c ? () => EM.go('world', null, null, params(), true) : null);
    if (!failed) document.getElementById('wd-hint').textContent = `Countries of all authors' institutions (OpenAlex), known for ${Math.round(100 * G.n / G.n_all)}% of papers. A paper counts once for each country.`;
  }

  EM.views.world = { init, show, resize() {}, esc() { if (cur.cc) EM.go('world', null, null, params(), true); } };
})();

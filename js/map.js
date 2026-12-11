/* Map: domains as circles; a click opens a domain into its subtopics. Year buttons replay 2021-2026. */
(function () {
  'use strict';
  const { el, fmt, HEX, short } = EM;
  let D, byId, YEARS, host, W, H, svg, zoom, nodes, links, nodeSel, linkSel, subLayer, nid, nb, oS, rYear, tb;
  let cur = { domain: null, sub: null, year: null }, first = true, drawnDomain = null, pendingPaper = null;
  const cardEl = () => document.getElementById('map-card');
  const wide = () => W > 900;
  const q = () => ({ y: cur.year });

  function init() {
    D = EM.data; byId = EM.byId; YEARS = EM.years;
    host = document.getElementById('map-canvas');
    tb = EM.timebar(document.getElementById('map-time'), (y) => EM.go('map', cur.domain, cur.sub, { y }, true));
    buildSearch();
    document.getElementById('map-surprise').addEventListener('click', surprise);
    build();
  }

  function build() {
    host.replaceChildren();
    W = host.clientWidth; H = host.clientHeight;
    const Rmax = Math.max(24, Math.min(50, Math.min(W, H) / 15));
    const rTot = d3.scaleSqrt().domain([0, d3.max(D.domains, (d) => d.n)]).range([4, Rmax]);
    rYear = d3.scaleSqrt().domain([0, d3.max(D.domains, (d) => d3.max(d.by_year))]).range([3, Rmax]);
    nodes = D.domains.map((d) => ({ id: d.id, d, r: rTot(d.n), g: d.group }));
    nid = new Map(nodes.map((n) => [n.id, n]));
    links = D.edges.filter((e) => e.lift >= 1.15 && e.n >= 25).sort((a, b) => b.n - a.n).slice(0, 110)
      .map((e) => ({ source: e.a, target: e.b, n: e.n, lift: e.lift }));
    const centers = [[0.28, 0.33], [0.72, 0.30], [0.29, 0.72], [0.72, 0.72]];
    const sim = d3.forceSimulation(nodes)
      .force('link', d3.forceLink(links).id((d) => d.id).distance((l) => 50 + 110 / Math.max(1, l.lift)).strength((l) => Math.min(0.5, 0.06 * Math.log2(1 + l.lift))))
      .force('charge', d3.forceManyBody().strength((d) => -90 - d.r * 9))
      .force('x', d3.forceX((d) => centers[d.g][0] * W).strength(W > H ? 0.05 : 0.08))
      .force('y', d3.forceY((d) => centers[d.g][1] * H).strength(W > H ? 0.09 : 0.06))
      .force('collide', d3.forceCollide((d) => d.r + 22).iterations(3))
      .stop();
    for (let i = 0; i < 500; i++) sim.tick();
    // stretch the settled layout to fill the stage, keeping clear of the controls
    const padT = 64, padB = 84, padX = 36;
    const x0 = d3.min(nodes, (n) => n.x - n.r), x1 = d3.max(nodes, (n) => n.x + n.r), y0 = d3.min(nodes, (n) => n.y - n.r), y1 = d3.max(nodes, (n) => n.y + n.r + 16);
    const fit = Math.min((W - 2 * padX) / (x1 - x0), (H - padT - padB) / (y1 - y0), 1.45);
    const ox = (W - (x1 - x0) * fit) / 2 - x0 * fit, oy = padT + (H - padT - padB - (y1 - y0) * fit) / 2 - y0 * fit;
    for (const n of nodes) { n.x = ox + n.x * fit; n.y = oy + n.y * fit; }

    svg = d3.select(host).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('role', 'img').attr('aria-label', 'Network of emergency medicine research domains');
    const root = svg.append('g');
    zoom = d3.zoom().scaleExtent([0.4, 5]).on('zoom', (ev) => root.attr('transform', ev.transform));
    svg.call(zoom).on('dblclick.zoom', null);
    svg.on('click', (ev) => { if (ev.target === svg.node() && cur.domain) EM.go('map', null, null, q()); });

    const wS = d3.scaleSqrt().domain([0, d3.max(links, (l) => l.n)]).range([0.6, 8]);
    oS = d3.scaleLinear().domain([1, 4]).range([0.1, 0.5]).clamp(true);
    linkSel = root.append('g').selectAll('line').data(links).join('line')
      .attr('x1', (l) => l.source.x).attr('y1', (l) => l.source.y).attr('x2', (l) => l.target.x).attr('y2', (l) => l.target.y)
      .attr('stroke', '#1d1d1b').attr('stroke-width', (l) => wS(l.n)).attr('stroke-opacity', (l) => oS(l.lift)).attr('stroke-linecap', 'round')
      .on('mousemove', (ev, l) => EM.tip(ev, `${short(l.source.id)} + ${short(l.target.id)}`, `${fmt(l.n)} shared papers · ${l.lift}× more than chance`))
      .on('mouseleave', EM.hideTip);
    nodeSel = root.append('g').selectAll('g').data(nodes).join('g').attr('class', 'node')
      .attr('transform', (n) => `translate(${n.x},${n.y})`).attr('tabindex', 0).attr('role', 'button').attr('aria-label', (n) => `${n.id}, ${fmt(n.d.n)} papers`)
      .on('click', (ev, n) => { ev.stopPropagation(); EM.go('map', n.id, null, q()); })
      .on('keydown', (ev, n) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); EM.go('map', n.id, null, q()); } })
      .on('mousemove', (ev, n) => {
        const yi = cur.year ? YEARS.indexOf(cur.year) : -1;
        EM.tip(ev, n.id, yi >= 0 ? `${fmt(n.d.by_year[yi])} papers in ${cur.year} · ${n.d.share[yi].toFixed(1)}% of the year` : `${fmt(n.d.n)} papers · ${n.d.subtopics.length} subtopics`);
        hover(n.id);
      })
      .on('mouseleave', () => { EM.hideTip(); hover(null); });
    nodeSel.append('circle').attr('r', (n) => n.r).attr('fill', (n) => HEX[n.g]).attr('fill-opacity', 0.88).attr('stroke', '#faf9f6').attr('stroke-width', 1.5);
    nodeSel.append('text').text((n) => short(n.id)).attr('text-anchor', 'middle').attr('y', (n) => n.r + 14);
    subLayer = root.append('g');
    nb = new Map(nodes.map((n) => [n.id, new Set([n.id])]));
    for (const l of links) { nb.get(l.source.id).add(l.target.id); nb.get(l.target.id).add(l.source.id); }
    drawnDomain = null; first = true;
  }

  function hover(id) {
    if (cur.domain) return;
    const s = id ? nb.get(id) : null;
    nodeSel.attr('opacity', (n) => !s || s.has(n.id) ? 1 : 0.22);
    linkSel.attr('stroke-opacity', (l) => !s ? oS(l.lift) : (l.source.id === id || l.target.id === id ? Math.max(0.45, oS(l.lift)) : 0.03));
  }

  function applyYear() {
    const yi = cur.year ? YEARS.indexOf(cur.year) : -1;
    const R = (n) => (yi >= 0 ? rYear(n.d.by_year[yi]) : n.r);
    nodeSel.select('circle').transition('yr').duration(900).attr('r', R);
    nodeSel.select('text').transition('yr').duration(900).attr('y', (n) => R(n) + 14);
    document.getElementById('map-year').textContent = cur.year || '';
  }

  function focus(rezoom) {
    const t = d3.transition().duration(700).ease(d3.easeCubicInOut);
    const id = cur.domain, yi = cur.year ? YEARS.indexOf(cur.year) : -1;
    if (!id) {
      subLayer.selectAll('*').interrupt().remove(); drawnDomain = null;
      nodeSel.style('pointer-events', null).transition(t).attr('opacity', 1);
      nodeSel.select('circle').attr('stroke', '#faf9f6').attr('stroke-width', 1.5);
      linkSel.transition(t).attr('stroke-opacity', (l) => oS(l.lift));
      if (rezoom) svg.transition(t).call(zoom.transform, d3.zoomIdentity);
      return;
    }
    const c = nid.get(id), d = c.d;
    const nbr = new Set([id, ...d.neighbors.slice(0, 6).map((x) => x.id)]);
    nodeSel.style('pointer-events', (n) => (nbr.has(n.id) ? null : 'none'));
    nodeSel.transition(t).attr('opacity', (n) => (n.id === id ? 1 : (nbr.has(n.id) ? 0.22 : 0.07)));
    nodeSel.select('circle').attr('stroke', (n) => (n.id === id ? '#1d1d1b' : '#faf9f6')).attr('stroke-width', (n) => (n.id === id ? 2 : 1.5));
    linkSel.transition(t).attr('stroke-opacity', (l) => ((l.source.id === id || l.target.id === id) ? 0.16 : 0.02));

    const subs = d.subtopics;
    const cnt = (s) => (yi >= 0 ? s.by_year[yi] : s.n);
    const maxS = (yi >= 0 ? d3.max(subs, (s) => d3.max(s.by_year)) : d3.max(subs, (s) => s.n)) || 1;
    const sr = d3.scaleSqrt().domain([0, maxS]).range([2.5, Math.max(10, c.r * 0.62)]);
    const R = c.r + 58 + Math.min(40, subs.length * 3);
    const narrow = W < 600;
    const ext = R + (narrow ? 150 : 175);
    const availW = wide() ? W - 390 : W, availH = narrow ? H * 0.46 : H - 110;
    const scale = Math.max(narrow ? 0.42 : 0.7, Math.min(2.2, Math.min(availW, availH) / (2 * ext)));
    const items = subs.map((s, i) => {
      const a = -Math.PI / 2 + (2 * Math.PI * i) / subs.length;
      return { s, a, x: c.x + R * Math.cos(a), y: c.y + R * Math.sin(a), r: sr(cnt(s)) };
    });
    if (drawnDomain !== id) subLayer.selectAll('*').interrupt().remove();
    drawnDomain = id;
    subLayer.selectAll('line').data(items, (it) => it.s.name)
      .join((enter) => enter.append('line').attr('x1', c.x).attr('y1', c.y).attr('x2', c.x).attr('y2', c.y).attr('stroke', HEX[c.g]).attr('stroke-opacity', 0.35))
      .transition(t).attr('x2', (it) => it.x).attr('y2', (it) => it.y).attr('stroke-width', (it) => 0.6 + 3 * cnt(it.s) / maxS);
    const sg = subLayer.selectAll('g.sub').data(items, (it) => it.s.name).join((enter) => {
      const g = enter.append('g').attr('class', 'node sub').attr('transform', `translate(${c.x},${c.y})`).attr('opacity', 0).attr('tabindex', 0).attr('role', 'button');
      g.append('circle').attr('stroke', HEX[c.g]).attr('r', 3);
      g.append('text');
      return g;
    });
    sg.attr('aria-label', (it) => `${it.s.name}, ${fmt(it.s.n)} papers`)
      .on('click', (ev, it) => { ev.stopPropagation(); EM.go('map', id, it.s.name, q()); })
      .on('keydown', (ev, it) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); EM.go('map', id, it.s.name, q()); } })
      .on('mousemove', (ev, it) => EM.tip(ev, it.s.name, yi >= 0 ? `${fmt(cnt(it.s))} papers in ${cur.year}` : `${fmt(it.s.n)} papers · ${trendWord(it.s.change)}`))
      .on('mouseleave', EM.hideTip);
    sg.transition(t).attr('transform', (it) => `translate(${it.x},${it.y})`).attr('opacity', 1);
    sg.select('circle').attr('stroke-width', (it) => (it.s.name === cur.sub ? 3 : 1.5))
      .attr('fill', (it) => (it.s.name === cur.sub ? d3.interpolateRgb('#ffffff', HEX[c.g])(0.3) : '#ffffff'))
      .transition(t).attr('r', (it) => it.r);
    const side = (it) => (Math.abs(Math.cos(it.a)) < 0.3 ? 0 : Math.sign(Math.cos(it.a)));
    sg.select('text')
      .attr('text-anchor', (it) => (side(it) === 0 ? 'middle' : (side(it) > 0 ? 'start' : 'end')))
      .attr('x', (it) => side(it) * (it.r + 5))
      .attr('y', (it) => (side(it) === 0 ? (Math.sin(it.a) > 0 ? it.r + 13 : -it.r - 6) : 4))
      .style('font-weight', (it) => (it.s.name === cur.sub ? 600 : 400))
      .style('font-size', `${(11 / scale).toFixed(1)}px`)
      .text((it) => (narrow && it.s.name.length > 16 ? it.s.name.slice(0, 14).trimEnd() + '…' : it.s.name));
    if (rezoom) {
      const cx = wide() ? (W - 390) / 2 : W / 2, cy = narrow ? H * 0.27 + 20 : H / 2 - 10;
      svg.transition(t).call(zoom.transform, d3.zoomIdentity.translate(cx - c.x * scale, cy - c.y * scale).scale(scale));
    }
  }

  function trendWord(ch) {
    if (ch > 1) return `rising (+${ch.toFixed(1)} per 1,000)`;
    if (ch < -1) return `fading (${ch.toFixed(1)} per 1,000)`;
    return 'steady';
  }

  /* ---------- card ---------- */
  function impactStat(imp) {
    const base = D.meta.impact.baseline.all;
    if (!imp || imp.all.top10 == null) return EM.stat('—', 'among the most cited');
    const v = imp.all.top10;
    return el('div', { class: 'stat', title: `Share of its 2021–2025 papers in the most-cited tenth of their year. All EM papers: ${base}%.` },
      el('div', { class: 'v ' + (v > base + 1 ? 'up' : v < base - 1 ? 'down' : '') }, v.toFixed(0) + '%'), el('div', { class: 'l' }, `in the year's most-cited tenth (all: ${base.toFixed(0)}%)`));
  }
  function subList(d) {
    const max = d3.max(d.subtopics, (s) => s.n) || 1;
    return el('ul', { class: 'sublist' }, d.subtopics.map((s) => el('li', {
      tabindex: 0, role: 'button', 'aria-current': s.name === cur.sub ? 'true' : null,
      onclick: () => EM.go('map', d.id, s.name, q()), onkeydown: (e) => { if (e.key === 'Enter') EM.go('map', d.id, s.name, q()); }
    }, el('span', {}, s.name), el('span', { class: 'meter', title: `${fmt(s.n)} papers` }, el('i', { style: `width:${100 * s.n / max}%;background:${HEX[d.group]}` })),
      el('span', { class: 'trend ' + (s.change > 1 ? 'up' : s.change < -1 ? 'down' : 'flat'), title: `${s.change > 0 ? '+' : ''}${s.change.toFixed(1)} per 1,000 papers, 2021–22 vs 2025–26` }, s.change > 1 ? '▲' : s.change < -1 ? '▼' : '–'))));
  }
  function papers(o) {
    return el('div', {}, el('p', { class: 'cap' }, 'Most cited'), EM.paperList(o.papers.slice(0, 5)),
      o.recent && o.recent.length ? [el('p', { class: 'cap', style: 'margin-top:14px' }, 'Recent papers gaining citations (2025–26)'), EM.paperList(o.recent.slice(0, 3))] : null);
  }
  function galaxyLink(d) { return el('a', { class: 'more', href: EM.href('galaxy', null, null, { d: d.id }) }, 'See its papers in the Galaxy →'); }

  function card() {
    const c = cardEl();
    if (!cur.domain) { EM.setCard(c, null); return; }
    const d = byId.get(cur.domain), yi = cur.year ? YEARS.indexOf(cur.year) : -1;
    const paper = pendingPaper; pendingPaper = null;
    const lucky = paper ? el('div', { class: 'lucky' }, el('div', { class: 'cap' }, 'A random landmark paper'),
      el('a', { href: paper.u, target: '_blank', rel: 'noopener' }, paper.t), el('div', { class: 'meta' }, `${paper.j} · ${paper.y} · ${fmt(paper.c)} citations`)) : null;
    if (!cur.sub) {
      const ch = d.change_pp;
      EM.setCard(c, [
        el('span', { class: 'chip', style: `background:${HEX[d.group]}` }, D.meta.groups[d.group]),
        el('h2', {}, d.name), el('p', { class: 'desc' }, d.desc),
        el('div', { class: 'stats' }, EM.stat(fmt(d.n), 'papers since 2021'),
          EM.stat((ch > 0 ? '+' : '') + ch.toFixed(1), 'points of share, 2021 → 2026', ch > 0.5 ? 'up' : ch < -0.5 ? 'down' : ''), impactStat(d.impact)),
        EM.segmented([
          { key: 'sub', label: 'Subtopics', render: () => subList(d) },
          { key: 'trend', label: 'Trend', render: () => EM.spark(d.share, HEX[d.group], { fmt: (v) => v.toFixed(1), hi: yi, caption: "Share of each year's papers, %" }) },
          { key: 'design', label: 'Evidence', render: () => EM.designBar(d.designs) },
          { key: 'papers', label: 'Papers', render: () => papers(d) },
          { key: 'links', label: 'Links', render: () => el('div', {}, el('p', { class: 'cap' }, 'Often studied together with'),
            el('div', { class: 'chips' }, d.neighbors.slice(0, 7).map((n) => el('button', { type: 'button', onclick: () => EM.go('map', n.id, null, q()), title: `${fmt(n.n)} shared papers, ${n.lift}× more than chance` }, short(n.id), el('small', {}, fmt(n.n))))),
            el('p', { class: 'cap', style: 'margin-top:14px' }, 'Mostly published in'), el('p', { class: 'plain' }, d.journals.map((j) => `${j.j} (${fmt(j.n)})`).join(' · '))) }
        ], 'map-domain'),
        galaxyLink(d)
      ], () => EM.go('map', null, null, q()));
      return;
    }
    const s = d.subtopics.find((x) => x.name === cur.sub), ch = s.change;
    EM.setCard(c, [
      el('div', { class: 'crumb' }, el('a', { href: EM.href('map', d.id, null, q()) }, '← ' + d.name)),
      lucky,
      el('h2', {}, s.name),
      el('div', { class: 'stats' }, EM.stat(fmt(s.n), `papers · ${Math.round(s.share_in_domain)}% of ${short(d.id)}`),
        EM.stat((ch > 0 ? '+' : '') + ch.toFixed(1), 'per 1,000 EM papers, 2021–22 → 2025–26', ch > 1 ? 'up' : ch < -1 ? 'down' : ''), impactStat(s.impact)),
      EM.segmented([
        { key: 'trend', label: 'Trend', render: () => EM.spark(s.per1000, HEX[d.group], { fmt: (v) => v.toFixed(1), hi: yi, caption: 'Papers per 1,000 EM papers, by year' }) },
        { key: 'design', label: 'Evidence', render: () => EM.designBar(s.designs) },
        { key: 'papers', label: 'Papers', render: () => papers(s) },
        { key: 'sub', label: 'Siblings', render: () => subList(d) }
      ], 'map-sub'),
      galaxyLink(d)
    ], () => EM.go('map', d.id, null, q()));
  }

  function surprise() {
    const pool = [];
    for (const d of D.domains) for (const s of d.subtopics) for (const p of s.papers.slice(0, 3)) if (p.c >= 20) pool.push({ d, s, p });
    const pick = pool[Math.floor(Math.random() * pool.length)];
    pendingPaper = pick.p;
    EM.go('map', pick.d.id, pick.s.name, q());
  }

  function buildSearch() {
    const opts = [];
    for (const d of D.domains) {
      opts.push({ label: d.name, d: d.id, s: null });
      for (const s of d.subtopics) opts.push({ label: `${s.name} — ${short(d.id)}`, d: d.id, s: s.name });
    }
    document.getElementById('map-list').replaceChildren(...opts.map((o) => el('option', { value: o.label })));
    const input = document.getElementById('map-search');
    const go = () => {
      const v = input.value.trim().toLowerCase();
      if (!v) return;
      const hit = opts.find((o) => o.label.toLowerCase() === v) || opts.find((o) => o.label.toLowerCase().includes(v));
      if (hit) { input.value = ''; input.blur(); EM.go('map', hit.d, hit.s, q()); }
    };
    input.addEventListener('change', go);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  }

  function show(r) {
    const domain = r.a && byId.has(r.a) ? r.a : null;
    const sub = domain && r.b && byId.get(domain).subtopics.some((s) => s.name === r.b) ? r.b : null;
    const y = +r.q.y, year = YEARS.includes(y) ? y : null;
    const domChanged = first || domain !== cur.domain, yearChanged = first || year !== cur.year;
    cur = { domain, sub, year };
    tb.set(year);
    if (yearChanged) applyYear();
    focus(domChanged);
    card();
    const hint = document.getElementById('map-hint');
    hint.hidden = !!(domain || year);
    hint.textContent = `${D.domains.length} domains, ${D.meta.n_subtopics} subtopics, ${fmt(D.meta.n)} papers. Click a circle to open it, or press ▶ to watch five years go by.`;
    first = false;
  }

  EM.views.map = {
    init, show, resize: build,
    hide() { tb.stop(); },
    esc() { if (cur.sub) EM.go('map', cur.domain, null, q()); else if (cur.domain) EM.go('map', null, null, q()); }
  };
})();

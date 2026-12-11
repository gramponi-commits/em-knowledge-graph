/* Impact: how often a topic's papers land in the most-cited tenth of their year, against how many papers it has. */
(function () {
  'use strict';
  const { el, fmt, HEX, short } = EM;
  let D, byId, host, W, H, cur = { level: 'domain', set: 'all', sel: null };
  const cardEl = () => document.getElementById('im-card');
  const params = (over) => { const p = Object.assign({ level: cur.level, set: cur.set }, over || {}); return { level: p.level === 'sub' ? 'sub' : null, set: p.set === 'orig' ? 'orig' : null }; };

  function items() {
    const out = [];
    for (const d of D.domains) {
      if (cur.level === 'domain') out.push({ key: d.id, name: d.name, label: short(d.id), group: d.group, imp: d.impact[cur.set], d, o: d });
      else for (const s of d.subtopics) if (s.impact[cur.set].n >= 40) out.push({ key: d.id + '::' + s.name, name: s.name, label: s.name, group: d.group, imp: s.impact[cur.set], d, s, o: s });
    }
    return out.filter((it) => it.imp.top10 != null);
  }

  function draw() {
    host.replaceChildren();
    W = host.clientWidth; H = host.clientHeight;
    const wide = W > 900, m = { l: 48, r: wide ? 400 : 16, t: wide ? 84 : 128, b: wide ? 104 : Math.round(H * 0.42) + 56 };
    const data = items(), base = D.meta.impact.baseline[cur.set];
    const svg = d3.select(host).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('role', 'img')
      .attr('aria-label', 'Scatter of topics: number of papers against share of papers in the most-cited tenth of their year');
    const x = d3.scaleLog().domain([d3.min(data, (d) => d.imp.n) * 0.8, d3.max(data, (d) => d.imp.n) * 1.25]).range([m.l, W - m.r]);
    const y = d3.scaleLinear().domain([0, Math.max(base * 2, d3.max(data, (d) => d.imp.top10) * 1.08)]).range([H - m.b, m.t]);
    svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).ticks(5, '~s').tickSize(0).tickPadding(10)).call((g) => g.select('.domain').remove());
    svg.append('g').attr('class', 'axis').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(6).tickSize(-(W - m.l - m.r)).tickFormat((v) => v + '%'))
      .call((g) => g.select('.domain').remove()).call((g) => g.selectAll('line').attr('stroke', '#ebe9e3'));
    svg.append('text').attr('class', 'axt').attr('x', (m.l + W - m.r) / 2).attr('y', H - m.b + 42).attr('text-anchor', 'middle').text('Number of papers, 2021–2025 (log scale) →');
    svg.append('text').attr('class', 'axt').attr('x', m.l).attr('y', m.t - 16).text("↑ Share of its papers in the year's most-cited tenth");
    svg.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(base)).attr('y2', y(base)).attr('stroke', '#1d1d1b').attr('stroke-dasharray', '3 4').attr('stroke-width', 1);
    svg.append('text').attr('class', 'axt').attr('x', W - m.r).attr('y', y(base) - 6).attr('text-anchor', 'end').style('fill', '#1d1d1b').text(`all EM papers: ${base}%`);

    const r = cur.level === 'domain' ? 8 : 5;
    const g = svg.append('g').selectAll('g').data(data, (d) => d.key).join('g').attr('class', 'node')
      .attr('transform', (d) => `translate(${x(d.imp.n)},${y(d.imp.top10)})`).attr('tabindex', 0).attr('role', 'button').attr('aria-label', (d) => `${d.name}: ${d.imp.top10}%`)
      .on('click', (ev, d) => { ev.stopPropagation(); EM.go('impact', d.key, null, params(), true); })
      .on('keydown', (ev, d) => { if (ev.key === 'Enter') EM.go('impact', d.key, null, params(), true); })
      .on('mousemove', (ev, d) => EM.tip(ev, d.name + (d.s ? ` — ${short(d.d.id)}` : ''), `${d.imp.top10}% in the most-cited tenth · ${fmt(d.imp.n)} papers`))
      .on('mouseleave', EM.hideTip);
    g.append('circle').attr('r', r).attr('fill', (d) => HEX[d.group]).attr('fill-opacity', (d) => (cur.sel && d.key !== cur.sel ? 0.35 : 0.85))
      .attr('stroke', (d) => (d.key === cur.sel ? '#1d1d1b' : '#faf9f6')).attr('stroke-width', (d) => (d.key === cur.sel ? 2 : 1));
    // labels: all domains; for subtopics only the extremes and the selected one
    let lab = data;
    if (cur.level === 'sub' || !wide) {
      const s = [...data].sort((a, b) => b.imp.top10 - a.imp.top10);
      lab = [...new Set([...s.slice(0, 9), ...s.slice(-5), ...[...data].sort((a, b) => b.imp.n - a.imp.n).slice(0, 4), ...data.filter((d) => d.key === cur.sel)])];
    }
    const boxes = [];
    lab.map((d) => ({ d, X: x(d.imp.n), Y: y(d.imp.top10) })).sort((a, b) => (b.d.key === cur.sel) - (a.d.key === cur.sel) || b.d.imp.top10 - a.d.imp.top10).forEach((p) => {
      const w = p.d.label.length * 6.1 + 6;
      const tries = [['start', p.X + r + 4, p.Y], ['end', p.X - r - 4, p.Y], ['middle', p.X, p.Y - r - 9], ['middle', p.X, p.Y + r + 11]];
      for (const [anchor, ax, ay] of tries) {
        const x0 = anchor === 'start' ? ax : anchor === 'end' ? ax - w : ax - w / 2, b = [x0, ay - 8, x0 + w, ay + 8];
        if (b[0] < m.l || b[2] > W - (wide ? m.r - 16 : 4) || b[1] < m.t - 6) continue;
        if (boxes.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1])) continue;
        boxes.push(b);
        svg.append('text').attr('class', 'plab').attr('x', ax).attr('y', ay + 4).attr('text-anchor', anchor)
          .style('font-weight', p.d.key === cur.sel ? 600 : 400).text(p.d.label);
        break;
      }
    });
    svg.on('click', () => { if (cur.sel) EM.go('impact', null, null, params(), true); });
  }

  function card() {
    const c = cardEl();
    const it = cur.sel ? items().find((d) => d.key === cur.sel) : null;
    const base = D.meta.impact.baseline[cur.set];
    if (!it) {
      const s = [...items()].sort((a, b) => b.imp.top10 - a.imp.top10);
      const row = (d) => el('li', { tabindex: 0, role: 'button', onclick: () => EM.go('impact', d.key, null, params(), true), onkeydown: (e) => { if (e.key === 'Enter') EM.go('impact', d.key, null, params(), true); } },
        el('span', {}, el('i', { class: 'dot', style: `background:${HEX[d.group]}` }), d.label), el('span', { class: 'meter' }, el('i', { style: `width:${Math.min(100, 100 * d.imp.top10 / s[0].imp.top10)}%;background:${HEX[d.group]}` })), el('span', { class: 'trend flat' }, d.imp.top10.toFixed(0) + '%'));
      EM.setCard(c, [
        el('h2', {}, 'Big is not the same as influential'),
        el('p', { class: 'desc' }, `A dot above the dashed line means the topic's papers reach the most-cited tenth of their year more often than emergency medicine papers in general (${base}%).`),
        el('p', { class: 'cap' }, 'Most often highly cited'), el('ul', { class: 'sublist' }, s.slice(0, 5).map(row)),
        el('p', { class: 'cap', style: 'margin-top:14px' }, 'Least often'), el('ul', { class: 'sublist' }, s.slice(-5).reverse().map(row)),
        el('p', { class: 'cap', style: 'margin-top:14px' }, cur.set === 'all'
          ? 'Guidelines and reviews gather citations quickly. Switch to "Original research only" to see what remains without them.'
          : 'Counting original research only: no guidelines, reviews or case reports.')
      ]);
      return;
    }
    const v = it.imp.top10, o = it.o;
    EM.setCard(c, [
      it.s ? el('div', { class: 'crumb' }, short(it.d.id)) : el('span', { class: 'chip', style: `background:${HEX[it.group]}` }, D.meta.groups[it.group]),
      el('h2', {}, it.name),
      el('p', { class: 'desc' }, `${v}% of its papers are in the most-cited tenth of their year, ${v > base + 1 ? 'more than' : v < base - 1 ? 'fewer than' : 'about the same as'} emergency medicine papers overall (${base}%).`),
      el('div', { class: 'stats' }, EM.stat(fmt(it.imp.n), 'papers, 2021–2025'), EM.stat(it.imp.mncs.toFixed(2) + '×', 'the average citations of a same-year paper', it.imp.mncs > 1.1 ? 'up' : it.imp.mncs < 0.9 ? 'down' : ''), EM.stat(String(it.imp.median), 'median citations')),
      el('p', { class: 'cap' }, cur.set === 'orig' ? 'Its most-cited original research' : 'Its most-cited papers'), EM.paperList((cur.set === 'orig' ? o.papers_o : o.papers).slice(0, 4)),
      el('a', { class: 'more', href: EM.href('map', it.d.id, it.s ? it.s.name : null) }, 'Open it on the map →')
    ], () => EM.go('impact', null, null, params(), true));
  }

  function toggles() {
    for (const [id, key] of [['im-level', 'level'], ['im-set', 'set']]) {
      document.querySelectorAll(`#${id} button`).forEach((b) => {
        b.setAttribute('aria-pressed', String(b.dataset.v === cur[key]));
        if (!b._on) { b._on = true; b.addEventListener('click', () => EM.go('impact', key === 'level' ? null : cur.sel, null, params({ [key]: b.dataset.v }), true)); }
      });
    }
  }

  EM.views.impact = {
    init() { D = EM.data; byId = EM.byId; host = document.getElementById('im-canvas'); },
    show(r) {
      cur = { level: r.q.level === 'sub' ? 'sub' : 'domain', set: r.q.set === 'orig' ? 'orig' : 'all', sel: r.a || null };
      if (cur.sel && !items().some((d) => d.key === cur.sel)) cur.sel = null;
      toggles(); draw(); card();
      document.getElementById('im-hint').textContent = `Papers from ${D.meta.impact.years[0]}–${D.meta.impact.years[D.meta.impact.years.length - 1]} only; ${fmt(D.meta.impact.n[cur.set])} counted. Citations from OpenAlex.`;
    },
    resize() {},
    esc() { if (cur.sel) EM.go('impact', null, null, params(), true); }
  };
})();

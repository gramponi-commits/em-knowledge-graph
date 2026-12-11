/* Trends: rising and fading subtopics, five-year lines per domain, journal profiles. */
(function () {
  'use strict';
  const { el, fmt, HEX, short } = EM;
  let D, byId, YEARS;

  function movers() {
    const mk = (list, id) => {
      document.getElementById(id).replaceChildren(...list.slice(0, 8).map((m) => {
        const d = byId.get(m.domain);
        const sp = d3.create('svg').attr('viewBox', '0 0 96 26').attr('width', 96).attr('height', 26).attr('aria-hidden', 'true');
        const x = d3.scaleLinear().domain([0, YEARS.length - 1]).range([3, 93]);
        const y = d3.scaleLinear().domain([0, d3.max(m.per1000) || 1]).range([23, 3]);
        sp.append('path').attr('d', d3.line().x((v, i) => x(i)).y((v) => y(v))(m.per1000)).attr('fill', 'none')
          .attr('stroke', HEX[d.group]).attr('stroke-width', 1.8).attr('stroke-linejoin', 'round');
        sp.append('circle').attr('cx', x(YEARS.length - 1)).attr('cy', y(m.per1000[m.per1000.length - 1])).attr('r', 2.5).attr('fill', HEX[d.group]);
        return el('li', {}, el('a', { href: EM.href('map', m.domain, m.name) },
          el('span', {}, el('span', { class: 'nm' }, m.name), el('span', { class: 'dm' }, short(m.domain))),
          sp.node(),
          el('span', { class: 'dv', style: `color:${m.change > 0 ? 'var(--up)' : 'var(--down)'}` }, (m.change > 0 ? '+' : '') + m.change.toFixed(1))));
      }));
    };
    mk(D.movers.up, 'up'); mk(D.movers.down, 'down');
  }

  function slope() {
    const host = document.getElementById('slope'); host.replaceChildren();
    const W = Math.max(320, host.clientWidth), H = 430;
    const m = { l: 40, r: W < 600 ? 110 : 170, t: 14, b: 26 };
    const svg = d3.select(host).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('role', 'img')
      .attr('aria-label', 'Share of papers per domain by year, 2021 to 2026');
    const x = d3.scalePoint().domain(YEARS).range([m.l, W - m.r]);
    const y = d3.scaleLinear().domain([0, d3.max(D.domains, (d) => d3.max(d.share))]).nice().range([H - m.b, m.t]);
    svg.append('g').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).tickSize(0).tickPadding(8)).call((g) => g.select('.domain').remove())
      .selectAll('text').attr('fill', '#6b6a66');
    svg.append('g').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickSize(-(W - m.l - m.r)).tickFormat((v) => v + '%'))
      .call((g) => g.select('.domain').remove()).call((g) => g.selectAll('line').attr('stroke', '#e9e7e1'))
      .selectAll('text').attr('fill', '#6b6a66');
    const highlight = new Set([...D.domains].sort((a, b) => Math.abs(b.change_pp) - Math.abs(a.change_pp)).slice(0, 6).map((d) => d.id));
    const line = d3.line().x((v, i) => x(YEARS[i])).y((v) => y(v));
    const paths = svg.append('g').selectAll('path').data(D.domains).join('path').attr('class', 'ln')
      .attr('d', (d) => line(d.share)).attr('stroke', (d) => (highlight.has(d.id) ? HEX[d.group] : '#cfcdc6'))
      .attr('stroke-width', (d) => (highlight.has(d.id) ? 2.4 : 1.2)).style('cursor', 'pointer')
      .on('mousemove', (ev, d) => { EM.tip(ev, d.name, `${d.share[0].toFixed(1)}% → ${d.share[d.share.length - 1].toFixed(1)}% of papers`); paths.attr('stroke-opacity', (o) => (o === d ? 1 : 0.25)); })
      .on('mouseleave', () => { EM.hideTip(); paths.attr('stroke-opacity', 1); })
      .on('click', (ev, d) => EM.go('map', d.id));
    const labs = D.domains.filter((d) => highlight.has(d.id)).map((d) => ({ d, y: y(d.share[d.share.length - 1]) })).sort((a, b) => a.y - b.y);
    for (let i = 1; i < labs.length; i++) if (labs[i].y - labs[i - 1].y < 14) labs[i].y = labs[i - 1].y + 14;
    svg.append('g').selectAll('text').data(labs).join('text').attr('x', W - m.r + 8).attr('y', (l) => l.y + 4)
      .attr('fill', (l) => HEX[l.d.group]).style('font-weight', 600).style('cursor', 'pointer')
      .text((l) => short(l.d.id)).on('click', (ev, l) => EM.go('map', l.d.id));
  }

  function journals() {
    document.getElementById('jgrid').replaceChildren(...D.journals.map((j) => el('div', { class: 'jcard' },
      el('h4', {}, j.abbr), el('div', { class: 'n' }, `${fmt(j.n)} papers`),
      j.top.slice(0, 3).map((t) => {
        const d = byId.get(t.id);
        return el('a', { class: 'jrow', href: EM.href('map', t.id), title: d.name },
          el('span', {}, short(t.id)), el('span', { class: 'p' }, Math.round(t.share) + '%'),
          el('span', { class: 'meter' }, el('i', { style: `width:${Math.min(100, t.share)}%;background:${HEX[d.group]}` })));
      }))));
  }

  EM.views.trends = {
    init() { D = EM.data; byId = EM.byId; YEARS = EM.years; movers(); slope(); journals(); },
    show() {}, resize: slope
  };

  EM.views.about = {
    init() {
      const D2 = EM.data;
      document.getElementById('ab-n').textContent = fmt(D2.meta.n);
      document.getElementById('ab-j').textContent = D2.meta.journals;
      document.getElementById('ab-gen').textContent = D2.meta.generated;
      document.getElementById('ab-geo').textContent = Math.round(100 * D2.geo.n / D2.geo.n_all) + '%';
    },
    show() {}
  };
})();

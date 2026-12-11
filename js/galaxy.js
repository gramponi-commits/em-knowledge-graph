/* Galaxy: every paper is a dot, placed by the similarity of its words. Canvas + d3-zoom. */
(function () {
  'use strict';
  const { el, fmt, HEX, short } = EM;
  const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, Helvetica, Arial, sans-serif';
  let D, byId, YEARS, G, n = 0, host, canvas, ctx, W = 0, H = 0, dpr = 1, zoom, T = d3.zoomIdentity, tb;
  let bx, by, rad, qt, lower, byCites, buckets, colors, pmidIx, active, activeIdx, filtered = false, loaded = false, raf = 0;
  let cur = { d: null, q: '', y: null, p: null }, hoverI = -1, selI = -1, typing = null, firstShow = true;
  const cardEl = () => document.getElementById('gx-card');
  const wide = () => W > 900;
  const params = (over) => Object.assign({ d: cur.d, q: cur.q, y: cur.y, p: cur.p }, over || {});

  function init() {
    D = EM.data; byId = EM.byId; YEARS = EM.years;
    host = document.getElementById('gx-canvas'); canvas = host.querySelector('canvas'); ctx = canvas.getContext('2d');
    tb = EM.timebar(document.getElementById('gx-time'), (y) => EM.go('galaxy', null, null, params({ y }), true));
    const sel = document.getElementById('gx-domain');
    sel.replaceChildren(el('option', { value: '' }, 'All domains'), ...D.domains.map((d) => el('option', { value: d.id }, d.name)));
    sel.addEventListener('change', () => EM.go('galaxy', null, null, params({ d: sel.value || null }), true));
    const inp = document.getElementById('gx-q');
    inp.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(() => EM.go('galaxy', null, null, params({ q: inp.value.trim() }), true), 140); });
    document.getElementById('gx-surprise').addEventListener('click', surprise);
    zoom = d3.zoom().scaleExtent([0.7, 60]).on('zoom', (ev) => { T = ev.transform; schedule(); });
    d3.select(canvas).call(zoom).on('dblclick.zoom', null);
    canvas.addEventListener('mousemove', onMove);
    canvas.addEventListener('mouseleave', () => { hoverI = -1; EM.hideTip(); schedule(); });
    canvas.addEventListener('click', onClick);
    size();
    fetch('galaxy.json').then((r) => r.json()).then((g) => { G = g; prep(); loaded = true; layout(); show(EM.parse()); })
      .catch(() => { document.getElementById('gx-hint').textContent = 'The paper layout could not be loaded.'; });
  }

  function prep() {
    n = G.x.length;
    lower = G.t.map((t) => t.toLowerCase());
    pmidIx = new Map(G.id.map((id, i) => [String(id), i]));
    // dot size = how cited a paper is among papers of the same year (its rank, ties shared),
    // so that recent years, which have had less time to be cited, do not look thinner
    rad = new Float32Array(n);
    const rel = new Float32Array(n), byYear = new Map();
    for (let i = 0; i < n; i++) { if (!byYear.has(G.yr[i])) byYear.set(G.yr[i], []); byYear.get(G.yr[i]).push(i); }
    for (const arr of byYear.values()) {
      arr.sort((a, b) => G.c[a] - G.c[b]);
      for (let s0 = 0; s0 < arr.length;) {
        let e = s0; while (e + 1 < arr.length && G.c[arr[e + 1]] === G.c[arr[s0]]) e += 1;
        const pct = (s0 + e) / 2 / Math.max(1, arr.length - 1);
        for (let k = s0; k <= e; k++) rel[arr[k]] = pct;
        s0 = e + 1;
      }
    }
    for (let i = 0; i < n; i++) rad[i] = 0.9 + 2.5 * Math.pow(rel[i], 4);
    byCites = d3.range(n).sort((a, b) => rel[b] - rel[a] || G.c[b] - G.c[a]);
    // one colour per family, with a small shift per domain so neighbouring topics can be told apart
    const seen = [0, 0, 0, 0], size = [0, 0, 0, 0];
    G.domains.forEach((id) => { size[byId.get(id).group] += 1; });
    colors = G.domains.map((id) => {
      const g = byId.get(id).group, k = seen[g]++, c = d3.hsl(HEX[g]);
      c.h += (size[g] > 1 ? k / (size[g] - 1) - 0.5 : 0) * 30; c.l = Math.max(0.3, Math.min(0.62, c.l + ((k % 3) - 1) * 0.07));
      return c.formatHex();
    });
    buckets = new Map();
    for (let i = 0; i < n; i++) { const p = G.p[i]; if (!buckets.has(p)) buckets.set(p, []); buckets.get(p).push(i); }
    active = new Uint8Array(n).fill(1); activeIdx = null;
  }

  function size() {
    W = host.clientWidth; H = host.clientHeight; dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
  }
  function layout() {
    const maxY = d3.max(G.y), padT = 64, padB = 80, padX = 28;
    const s = Math.min((W - 2 * padX) / 10000, (H - padT - padB) / maxY);
    const ox = (W - 10000 * s) / 2, oy = padT + (H - padT - padB - maxY * s) / 2;
    bx = new Float32Array(n); by = new Float32Array(n);
    for (let i = 0; i < n; i++) { bx[i] = ox + G.x[i] * s; by[i] = oy + G.y[i] * s; }
    // papers with near-identical text land on one exact spot: fan them out in a small ring so each can be seen and opened
    const piles = new Map();
    for (let i = 0; i < n; i++) { const key = G.x[i] * 10001 + G.y[i]; if (!piles.has(key)) piles.set(key, []); piles.get(key).push(i); }
    for (const arr of piles.values()) {
      if (arr.length < 2) continue;
      const r = (0.35 + 0.12 * arr.length) * s;
      arr.forEach((i, j) => { const a = 6.2832 * j / arr.length; bx[i] += r * Math.cos(a); by[i] += r * Math.sin(a); });
    }
    G.labels.forEach((l) => { l.px = ox + l.x * s; l.py = oy + l.y * s; });
    qt = d3.quadtree().x((i) => bx[i]).y((i) => by[i]).addAll(d3.range(n));
    schedule();
  }

  function apply() {
    const bit = cur.d ? G.domains.indexOf(cur.d) : -1, qq = (cur.q || '').toLowerCase(), yy = cur.y;
    filtered = bit >= 0 || !!qq || !!yy;
    let cnt = 0; activeIdx = filtered ? [] : null;
    for (let i = 0; i < n; i++) {
      const ok = (bit < 0 || ((G.m[i] >>> bit) & 1)) && (!yy || G.yr[i] === yy) && (!qq || lower[i].includes(qq));
      active[i] = ok ? 1 : 0;
      if (ok) { cnt += 1; if (filtered) activeIdx.push(i); }
    }
    const hint = document.getElementById('gx-hint');
    if (filtered) hint.replaceChildren(`${fmt(cnt)} of ${fmt(n)} papers lit; the rest are faded. `,
      el('button', { class: 'link', type: 'button', onclick: () => EM.go('galaxy', null, null, { p: cur.p }, true) }, 'Show all papers'));
    else hint.textContent = `${fmt(n)} papers. Close together = similar words; bigger = more cited for its year. Scroll to zoom, click to open.`;
    document.getElementById('gx-year').textContent = cur.y || '';
    schedule();
  }

  function schedule() { if (!raf) raf = requestAnimationFrame(draw); }
  function draw() {
    raf = 0;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    if (!loaded) return;
    const k = T.k, tx = T.x, ty = T.y, base = Math.max(0.85, Math.min(4.5, 1.1 * Math.sqrt(k)));
    if (filtered) {
      ctx.fillStyle = 'rgba(110,108,100,0.26)'; ctx.beginPath();
      const s = Math.max(1.2, base);
      for (let i = 0; i < n; i++) {
        if (active[i]) continue;
        const X = tx + k * bx[i], Y = ty + k * by[i];
        if (X < -4 || Y < -4 || X > W + 4 || Y > H + 4) continue;
        ctx.rect(X - s / 2, Y - s / 2, s, s);
      }
      ctx.fill();
    }
    ctx.globalAlpha = filtered ? 0.92 : (k < 2 ? 0.62 : 0.8);
    for (const [p, arr] of buckets) {
      ctx.fillStyle = p < 0 ? '#8f8d86' : colors[p]; ctx.beginPath();
      for (let a = 0; a < arr.length; a++) {
        const i = arr[a]; if (!active[i]) continue;
        const X = tx + k * bx[i], Y = ty + k * by[i];
        if (X < -8 || Y < -8 || X > W + 8 || Y > H + 8) continue;
        const r = base * rad[i] * (filtered ? 1.25 : 1);
        ctx.moveTo(X + r, Y); ctx.arc(X, Y, r, 0, 6.2832);
      }
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    for (const i of [hoverI, selI]) {
      if (i < 0) continue;
      const X = tx + k * bx[i], Y = ty + k * by[i];
      ctx.beginPath(); ctx.arc(X, Y, base * rad[i] + 4, 0, 6.2832); ctx.strokeStyle = '#1d1d1b'; ctx.lineWidth = i === selI ? 2 : 1.2; ctx.stroke();
    }
    drawLabels(k, tx, ty);
  }

  function drawLabels(k, tx, ty) {
    const boxes = [];
    const place = (text, X, Y, align) => {
      const w = ctx.measureText(text).width, x0 = align === 'center' ? X - w / 2 : X, b = [x0 - 3, Y - 9, x0 + w + 3, Y + 9];
      if (b[0] < 2 || b[2] > W - 2 || b[1] < 50 || b[3] > H - 60) return false;
      for (const o of boxes) if (b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]) return false;
      boxes.push(b);
      ctx.strokeText(text, x0, Y); ctx.fillText(text, x0, Y);
      return true;
    };
    ctx.textBaseline = 'middle'; ctx.lineJoin = 'round'; ctx.strokeStyle = 'rgba(250,249,246,0.92)'; ctx.lineWidth = 4;
    if (k < 3.4) {                                   // neighbourhood names while zoomed out
      ctx.globalAlpha = (k < 2.2 ? 1 : (3.4 - k) / 1.2) * (filtered ? 0.45 : 1);
      ctx.font = `500 12.5px ${FONT}`; ctx.fillStyle = '#1d1d1b';
      const narrow = W < 600;
      G.labels.slice().sort((a, b) => b.n - a.n).slice(0, narrow ? 16 : 99).forEach((l) => place(l.t, tx + k * l.px, ty + k * l.py, 'center'));
      ctx.globalAlpha = 1;
    }
    if (k >= 2.6) {                                  // paper titles while zoomed in: the most cited in view
      ctx.font = `12px ${FONT}`; ctx.fillStyle = '#2c2b29';
      let shown = 0, seen = 0;
      for (let a = 0; a < n && shown < 14 && seen < 400; a++) {
        const i = byCites[a]; if (!active[i]) continue;
        const X = tx + k * bx[i], Y = ty + k * by[i];
        if (X < 0 || Y < 50 || X > W || Y > H - 60) continue;
        seen += 1;
        const t = G.t[i].length > 58 ? G.t[i].slice(0, 56).trimEnd() + '…' : G.t[i];
        if (place(t, X + 8, Y, 'left')) shown += 1;
      }
    }
  }

  function nearest(mx, my) {
    const k = T.k, px = (mx - T.x) / k, py = (my - T.y) / k, grow = filtered ? 1.25 : 1;
    const base = Math.max(0.85, Math.min(4.5, 1.1 * Math.sqrt(k)));
    const reach = (i) => Math.max(9, base * rad[i] * grow + 3) / k, near = 9 / k, far = Math.max(9, base * 3.4 * grow + 3) / k;
    let best = -1, bd = Infinity, dim = -1, dd = Infinity;
    qt.visit((node, x0, y0, x1, y1) => {
      if (x0 > px + far || x1 < px - far || y0 > py + far || y1 < py - far) return true;
      if (!node.length) {
        let q = node;
        do {
          const i = q.data, dx = bx[i] - px, dy = by[i] - py, d = Math.sqrt(dx * dx + dy * dy);
          if (active[i]) { if (d <= reach(i) && d < bd) { bd = d; best = i; } }
          else if (d <= near && d < dd) { dd = d; dim = i; }
        } while ((q = q.next));
      }
      return false;
    });
    return best >= 0 ? best : dim;
  }
  function onMove(ev) {
    if (!loaded) return;
    const r = canvas.getBoundingClientRect(), i = nearest(ev.clientX - r.left, ev.clientY - r.top);
    canvas.style.cursor = i >= 0 ? 'pointer' : '';
    if (i !== hoverI) { hoverI = i; schedule(); }
    if (i >= 0) EM.tip(ev, G.t[i], `${G.journals[G.j[i]]} · ${G.yr[i]} · ${fmt(G.c[i])} citations`); else EM.hideTip();
  }
  function onClick(ev) {
    if (!loaded) return;
    const r = canvas.getBoundingClientRect(), i = nearest(ev.clientX - r.left, ev.clientY - r.top);
    EM.go('galaxy', null, null, params({ p: i >= 0 ? G.id[i] : null }), true);
  }

  function flyTo(i, k) {
    const kk = Math.max(T.k, k || 9), cx = wide() ? (W - 380) / 2 : W / 2, cy = wide() ? H / 2 : H * 0.3;
    d3.select(canvas).transition().duration(1100).call(zoom.transform, d3.zoomIdentity.translate(cx - bx[i] * kk, cy - by[i] * kk).scale(kk));
  }
  function surprise() {
    if (!loaded) return;
    const pool = byCites.slice(0, 1500).filter((i) => active[i]);
    const src = pool.length ? pool : (activeIdx && activeIdx.length ? activeIdx : byCites.slice(0, 1500));
    const i = src[Math.floor(Math.random() * src.length)];
    EM.go('galaxy', null, null, params({ p: G.id[i] }), true);
    flyTo(i, 10);
  }

  function neighbours(i, m) {
    const best = [];
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      const dx = bx[j] - bx[i], dy = by[j] - by[i], d = dx * dx + dy * dy;
      if (best.length < m || d < best[best.length - 1][0]) { best.push([d, j]); best.sort((a, b) => a[0] - b[0]); if (best.length > m) best.pop(); }
    }
    return best.map((b) => b[1]);
  }

  function card() {
    const c = cardEl();
    if (selI < 0) { EM.setCard(c, null); return; }
    const i = selI, doms = G.domains.filter((id, b) => (G.m[i] >>> b) & 1);
    EM.setCard(c, [
      el('p', { class: 'cap' }, `${G.journals[G.j[i]]} · ${G.yr[i]} · ${G.designs[G.g[i]]}`),
      el('h2', { class: 'paper' }, el('a', { href: `https://pubmed.ncbi.nlm.nih.gov/${G.id[i]}/`, target: '_blank', rel: 'noopener' }, G.t[i])),
      el('div', { class: 'stats two' }, EM.stat(fmt(G.c[i]), 'citations'), EM.stat(String(doms.length), doms.length === 1 ? 'domain' : 'domains')),
      doms.length ? el('div', { class: 'chips' }, doms.map((id) => el('button', { type: 'button', title: 'Light up this domain', onclick: () => EM.go('galaxy', null, null, params({ d: id }), true) },
        el('i', { class: 'dot', style: `background:${HEX[byId.get(id).group]}` }), short(id)))) : el('p', { class: 'plain' }, 'No domain from the keyword rules.'),
      el('p', { class: 'cap', style: 'margin-top:16px' }, 'Its nearest neighbours'),
      el('ol', { class: 'papers' }, neighbours(i, 6).map((j) => el('li', {},
        el('button', { class: 'linkish', type: 'button', onclick: () => { EM.go('galaxy', null, null, params({ p: G.id[j] }), true); flyTo(j); } }, G.t[j]),
        el('span', { class: 'meta' }, `${G.journals[G.j[j]]} · ${G.yr[j]} · ${fmt(G.c[j])} citations`)))),
      el('button', { class: 'more', type: 'button', onclick: () => flyTo(i, 12) }, 'Zoom in on this paper →')
    ], () => EM.go('galaxy', null, null, params({ p: null }), true));
  }

  function show(r) {
    const d = r.q.d && byId.has(r.q.d) ? r.q.d : null, y = YEARS.includes(+r.q.y) ? +r.q.y : null, q = r.q.q || '', p = r.q.p || null;
    cur = { d, q, y, p };
    tb.set(y);
    const sel = document.getElementById('gx-domain'); sel.value = d || '';
    const inp = document.getElementById('gx-q'); if (document.activeElement !== inp) inp.value = q;
    if (!loaded) return;
    selI = p && pmidIx.has(String(p)) ? pmidIx.get(String(p)) : -1;
    apply();
    card();
    if (firstShow && selI >= 0) flyTo(selI, 7);      // a shared link to one paper opens on it
    firstShow = false;
  }

  EM.views.galaxy = {
    init, show,
    resize() { size(); if (loaded) layout(); },
    hide() { tb.stop(); },
    esc() { if (cur.p) EM.go('galaxy', null, null, params({ p: null }), true); else if (filtered) EM.go('galaxy', null, null, {}, true); }
  };
})();

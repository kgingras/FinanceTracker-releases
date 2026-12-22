// The Retirement page's portfolio chart: one clean line with a soft fade under it (green once it's above the target,
// dashed once withdrawals start), a readout that follows the pointer (the page draws it, via on.hover), drag-to-zoom,
// and an overview strip underneath with a window to drag or resize.
//
// projectionChart(box, model, view, on)
//   model  rows: [{ x (ms), total, target | null, parts: { pretax, roth, taxable }, ... }] oldest first
//          bands: [{ key, name, color }] the account types that add up to `total` (for the stacked split)
//          actual: [{ x, y }]   past: [[{ x, y }]] faint lines   lines: [{ name, color, dash, points }]
//          fiX, fiY, fiLabel (where the target is first reached)   retireX, retireLabel
//   view   show: { target, markers, actual, split, past, strip }
//          range: null (everything) | { years: n } | { retire: true } | [from, to] (ms). A drag replaces it with [from, to].
//   on     hover(row | { actual: true, x, y } | null), range([from, to] | null) after a drag or a double-click
/* global d3 */
import { textScale } from './textsize.js';
import { fmt } from './ui.js';

const YEAR = 365.25 * 864e5;
const MIN_SPAN = 2 * YEAR;
const C = { line: 'var(--accent)', good: 'var(--good)', target: 'var(--ink-2)', actual: 'var(--s2)', past: 'var(--ink-2)' };
let uid = 0;

export function projectionChart(box, model, view, on = {}) {
  box.classList.add('chart', 'proj-chart');
  const id = `pc${++uid}`;
  const rows = model.rows || [];
  const show = view.show || {};
  const actual = show.actual ? model.actual || [] : [];
  const past = show.past ? model.past || [] : [];
  const lines = model.lines || [];
  const bands = show.split ? model.bands || [] : [];

  const draw = (W) => {
    box.replaceChildren();
    if (rows.length < 2 || W < 120) return;
    const X0 = Math.min(rows[0].x, actual.length ? actual[0].x : Infinity);
    const X1 = rows[rows.length - 1].x;
    const resolve = (r) => {
      let out = [X0, X1];
      if (Array.isArray(r)) out = [Math.max(X0, Math.min(r[0], X1)), Math.max(X0, Math.min(r[1], X1))];
      else if (r && r.years) out = [X0, Math.min(X1, rows[0].x + r.years * YEAR)];
      else if (r && r.retire && model.retireX != null) out = [X0, Math.min(X1, model.retireX + YEAR)];
      return out[1] - out[0] >= YEAR ? out : [X0, X1];
    };
    let [a, b] = resolve(view.range);

    const mainWrap = document.createElement('div');
    const navWrap = document.createElement('div');
    box.append(mainWrap, navWrap);

    // Left margin: wide enough for the widest y label over the whole plan, so the plot doesn't shift while zooming.
    const allMax = Math.max(1, ...rows.map((r) => Math.max(r.total, show.target && r.target != null ? r.target : 0)));
    const fullTicks = d3.scaleLinear().domain([0, allMax]).nice(4).ticks(4);
    const fullFmt = fmt.axisFor(fullTicks);
    const ts = textScale(); // room for the labels at the chosen text size
    const m = { top: 14 + 12 * ts, right: 14, bottom: 12 + 12 * ts, left: Math.max(40, Math.max(...fullTicks.map((t) => fullFmt(t).length)) * 6.6 * ts + 14) };
    const iw = W - m.left - m.right;
    const colorAt = (x) => (model.fiX != null && x >= model.fiX ? C.good : C.line);

    const drawMain = () => {
      mainWrap.replaceChildren();
      const H = 300, ih = H - m.top - m.bottom;
      const inR = (p) => p.x >= a && p.x <= b;
      const vis = rows.filter(inR);
      const yVals = [1];
      for (const r of vis) { yVals.push(r.total); if (show.target && r.target != null) yVals.push(r.target); }
      for (const pts of [actual, ...past, ...lines.map((l) => l.points)]) for (const p of pts) if (inR(p)) yVals.push(p.y);
      const ys = d3.scaleLinear().domain([0, Math.max(...yVals)]).nice(4).range([ih, 0]);
      const ticks = ys.ticks(4);
      const yFmt = fmt.axisFor(ticks);
      const xs = d3.scaleLinear().domain([a, b]).range([0, iw]);

      const svg = d3.select(mainWrap).append('svg').attr('width', W).attr('height', H).attr('role', 'img')
        .attr('aria-label', 'Projected retirement portfolio over the years, against the target');
      const defs = svg.append('defs');
      defs.append('clipPath').attr('id', `${id}-plot`).append('rect').attr('x', 0).attr('y', -8).attr('width', iw).attr('height', ih + 9);
      for (const [key, color] of [['a', C.line], ['g', C.good]]) {
        const lg = defs.append('linearGradient').attr('id', `${id}-fade-${key}`).attr('x1', 0).attr('y1', 0).attr('x2', 0).attr('y2', 1);
        lg.append('stop').attr('offset', '0%').style('stop-color', color).style('stop-opacity', 0.26);
        lg.append('stop').attr('offset', '100%').style('stop-color', color).style('stop-opacity', 0);
      }
      const g = svg.append('g').attr('transform', `translate(${m.left},${m.top})`);

      // A few faint horizontal lines and quiet labels; no axis lines.
      g.append('g').attr('class', 'grid').selectAll('line').data(ticks).join('line')
        .attr('x1', 0).attr('x2', iw).attr('y1', (d) => Math.round(ys(d)) + 0.5).attr('y2', (d) => Math.round(ys(d)) + 0.5);
      g.append('g').attr('class', 'axis').selectAll('text').data(ticks).join('text')
        .attr('x', -10).attr('y', (d) => ys(d) + 4).attr('text-anchor', 'end').text((d) => yFmt(d));
      // Year labels sit under that year's end, where its point is.
      const y0 = new Date(a).getFullYear(), y1 = new Date(b).getFullYear();
      const step = [1, 2, 5, 10, 20].find((s) => (y1 - y0 + 1) / s <= Math.max(2, Math.floor(iw / (70 * ts)))) || 20;
      const yearTicks = [];
      for (let yr = y0; yr <= y1; yr++) {
        const x = +new Date(`${yr}-12-31T12:00:00`);
        if (yr % step === 0 && x >= a && x <= b) yearTicks.push({ yr, x });
      }
      g.append('g').attr('class', 'axis').selectAll('text').data(yearTicks).join('text')
        .attr('x', (d) => xs(d.x)).attr('y', ih + 6 + 11 * ts).attr('text-anchor', (d) => (xs(d.x) > iw - 16 ? 'end' : xs(d.x) < 16 ? 'start' : 'middle')).text((d) => d.yr);

      const plot = g.append('g').attr('clip-path', `url(#${id}-plot)`);
      const lineOf = (pts) => d3.line().x((p) => xs(p.x)).y((p) => ys(p.y)).curve(d3.curveMonotoneX)(pts);
      const totalPts = rows.map((r) => ({ x: r.x, y: r.total }));

      // The account types as stacked bands that add up to the total.
      if (bands.length) {
        const base = rows.map(() => 0);
        for (const bd of bands) {
          const from = base.slice();
          rows.forEach((r, i) => { base[i] += Number(r.parts[bd.key]) || 0; });
          const top = base.slice();
          plot.append('path').attr('d', d3.area().x((r) => xs(r.x)).y0((r, i) => ys(from[i])).y1((r, i) => ys(top[i])).curve(d3.curveMonotoneX)(rows))
            .style('fill', bd.color).style('opacity', 0.34);
        }
      }
      for (const pts of past) if (pts.length > 1) plot.append('path').attr('d', lineOf(pts)).attr('class', 'proj-past');
      for (const l of lines) {
        if (l.points.length > 1) plot.append('path').attr('d', lineOf(l.points)).style('fill', 'none').style('stroke', l.color).style('stroke-width', 1.5).style('stroke-dasharray', l.dash ? '5 4' : null);
      }
      const targetPts = show.target ? rows.filter((r) => r.target != null).map((r) => ({ x: r.x, y: r.target })) : [];
      if (targetPts.length > 1) plot.append('path').attr('d', lineOf(targetPts)).attr('class', 'proj-target');

      // The main line, in pieces: green from where the target is reached, dashed from retirement on.
      const cuts = [...new Set([model.fiX, model.retireX].filter((v) => v != null))].sort((p, q) => p - q);
      const edges = [-Infinity, ...cuts, Infinity];
      const lineD = lineOf(totalPts);
      const areaD = d3.area().x((p) => xs(p.x)).y0(ys(0)).y1((p) => ys(p.y)).curve(d3.curveMonotoneX)(totalPts);
      edges.slice(0, -1).forEach((from, i) => {
        const to = edges[i + 1];
        const px0 = Math.max(-2, from === -Infinity ? -2 : xs(from)), px1 = Math.min(iw + 2, to === Infinity ? iw + 2 : xs(to));
        if (px1 <= px0) return;
        defs.append('clipPath').attr('id', `${id}-seg${i}`).append('rect').attr('x', px0).attr('y', -8).attr('width', px1 - px0).attr('height', ih + 9);
        const good = model.fiX != null && from >= model.fiX, dashed = model.retireX != null && from >= model.retireX;
        const sg = plot.append('g').attr('clip-path', `url(#${id}-seg${i})`);
        if (!bands.length) sg.append('path').attr('d', areaD).style('fill', `url(#${id}-fade-${good ? 'g' : 'a'})`);
        sg.append('path').attr('d', lineD).style('fill', 'none').style('stroke', good ? C.good : C.line).style('stroke-width', 2.25)
          .style('stroke-linejoin', 'round').style('stroke-linecap', dashed ? 'butt' : 'round').style('stroke-dasharray', dashed ? '6 5' : null);
      });

      if (actual.length) {
        plot.append('g').selectAll('circle').data(actual.filter(inR)).join('circle').attr('cx', (p) => xs(p.x)).attr('cy', (p) => ys(p.y)).attr('r', 3.5)
          .style('fill', C.actual).style('stroke', 'var(--surface)').style('stroke-width', 1.5);
      }

      // Markers: a hairline at retirement, a dot where the target is first reached.
      if (show.markers) {
        if (model.retireX != null && model.retireX >= a && model.retireX <= b) {
          const x = Math.round(xs(model.retireX)) + 0.5;
          g.append('line').attr('class', 'annot-line').attr('x1', x).attr('x2', x).attr('y1', -6).attr('y2', ih);
          g.append('text').attr('class', 'annot-label').attr('x', x > iw - 70 * ts ? x - 5 : x).attr('y', -12).attr('text-anchor', x > iw - 70 * ts ? 'end' : 'middle').text(model.retireLabel || '');
        }
        if (model.fiX != null && model.fiX >= a && model.fiX <= b) {
          const x = xs(model.fiX), y = ys(model.fiY);
          g.append('circle').attr('cx', x).attr('cy', y).attr('r', 4.5).style('fill', C.good).style('stroke', 'var(--surface)').style('stroke-width', 2);
          g.append('text').attr('class', 'proj-mark').attr('x', x < 110 * ts ? x + 9 : x - 9).attr('y', y - 9).attr('text-anchor', x < 110 * ts ? 'start' : 'end').text(model.fiLabel || '');
        }
      }

      // The pointer: a crosshair and one dot. The readout above the chart shows the numbers.
      const stops = [...vis.map((r) => ({ x: r.x, y: r.total, row: r })), ...actual.filter(inR).filter((p) => p.x < rows[0].x).map((p) => ({ x: p.x, y: p.y, row: { actual: true, x: p.x, y: p.y } }))]
        .sort((p, q) => p.x - q.x);
      const stopXs = stops.map((s) => s.x);
      const cross = g.append('line').attr('class', 'crosshair').attr('y1', -6).attr('y2', ih).style('display', 'none');
      const dot = g.append('circle').attr('r', 5).style('stroke', 'var(--surface)').style('stroke-width', 2).style('display', 'none').style('pointer-events', 'none');
      const sel = g.append('rect').attr('class', 'zoom-sel').attr('y', 0).attr('height', ih).style('display', 'none');
      const clampX = (v) => Math.max(0, Math.min(iw, v));
      const quiet = () => { cross.style('display', 'none'); dot.style('display', 'none'); if (on.hover) on.hover(null); };
      let dragFrom = null;
      const overlay = g.append('rect').attr('y', -8).attr('width', iw).attr('height', ih + 8).style('fill', 'transparent').style('cursor', 'crosshair').style('touch-action', 'pan-y')
        .on('pointerdown', (evt) => {
          if (evt.button !== 0) return;
          dragFrom = clampX(d3.pointer(evt)[0]);
          try { overlay.node().setPointerCapture(evt.pointerId); } catch { /* the pointer is already gone */ }
        })
        .on('pointermove', (evt) => {
          const mx = clampX(d3.pointer(evt)[0]);
          if (dragFrom !== null && Math.abs(mx - dragFrom) > 3) {
            sel.style('display', null).attr('x', Math.min(dragFrom, mx)).attr('width', Math.abs(mx - dragFrom));
            cross.style('display', 'none'); dot.style('display', 'none');
            return;
          }
          if (!stops.length) return;
          const s = stops[d3.bisectCenter(stopXs, xs.invert(mx))];
          const x = Math.round(xs(s.x)) + 0.5;
          cross.style('display', null).attr('x1', x).attr('x2', x);
          dot.style('display', null).attr('cx', xs(s.x)).attr('cy', ys(s.y)).style('fill', s.row.actual ? C.actual : colorAt(s.x));
          if (on.hover) on.hover(s.row);
        })
        .on('pointerup pointercancel', (evt) => {
          if (dragFrom === null) return;
          const to = clampX(d3.pointer(evt)[0]);
          const lo = xs.invert(Math.min(dragFrom, to)), hi = xs.invert(Math.max(dragFrom, to));
          const wide = Math.abs(to - dragFrom) > 8;
          dragFrom = null;
          sel.style('display', 'none');
          if (evt.type !== 'pointerup' || !wide) return;
          // A stretch needs at least two of the plan's points to draw a line.
          if (rows.filter((r) => r.x >= lo && r.x <= hi).length < 2) return;
          setRange([lo, hi], true);
        })
        .on('dblclick', () => setRange(null, true))
        .on('pointerleave', () => { if (dragFrom === null) quiet(); });
    };

    // The strip: the whole plan in miniature, with the shown stretch as a window to drag or resize.
    let moveWindow = () => {};
    const drawNav = () => {
      navWrap.replaceChildren();
      if (!show.strip) return;
      const NH = 46, top = 6, nh = NH - top - 2;
      const xn = d3.scaleLinear().domain([X0, X1]).range([0, iw]);
      const yn = d3.scaleLinear().domain([0, Math.max(1, ...rows.map((r) => r.total))]).range([nh, 2]);
      const svg = d3.select(navWrap).append('svg').attr('width', W).attr('height', NH).attr('class', 'proj-nav').attr('aria-hidden', 'true');
      const g = svg.append('g').attr('transform', `translate(${m.left},${top})`);
      g.append('rect').attr('class', 'nav-bg').attr('width', iw).attr('height', nh).attr('rx', 4);
      const pts = rows.map((r) => ({ x: r.x, y: r.total }));
      g.append('path').attr('class', 'nav-area').attr('d', d3.area().x((p) => xn(p.x)).y0(nh).y1((p) => yn(p.y)).curve(d3.curveMonotoneX)(pts));
      g.append('path').attr('class', 'nav-line').attr('d', d3.line().x((p) => xn(p.x)).y((p) => yn(p.y)).curve(d3.curveMonotoneX)(pts));
      const win = g.append('rect').attr('class', 'nav-win').attr('y', 0).attr('height', nh).attr('rx', 4);
      const hl = g.append('rect').attr('class', 'nav-handle').attr('y', nh / 2 - 9).attr('width', 4).attr('height', 18).attr('rx', 2);
      const hr = g.append('rect').attr('class', 'nav-handle').attr('y', nh / 2 - 9).attr('width', 4).attr('height', 18).attr('rx', 2);
      moveWindow = () => {
        const wa = xn(a), wb = xn(b);
        win.attr('x', wa).attr('width', Math.max(2, wb - wa));
        hl.attr('x', wa - 2); hr.attr('x', wb - 2);
      };
      moveWindow();
      const perPx = (X1 - X0) / iw;
      const clampX = (v) => Math.max(0, Math.min(iw, v));
      const modeAt = (px) => (Math.abs(px - xn(a)) <= 7 ? 'l' : Math.abs(px - xn(b)) <= 7 ? 'r' : px > xn(a) && px < xn(b) ? 'move' : 'jump');
      let drag = null;
      const overlay = g.append('rect').attr('y', -top).attr('width', iw).attr('height', NH).style('fill', 'transparent').style('touch-action', 'none')
        .on('pointerdown', (evt) => {
          if (evt.button !== 0) return;
          const px = clampX(d3.pointer(evt)[0]);
          let mode = modeAt(px);
          if (mode === 'jump') { // a click outside the window centers it there, then it drags
            const span = b - a;
            a = Math.max(X0, Math.min(xn.invert(px) - span / 2, X1 - span)); b = a + span;
            mode = 'move';
            view.range = [a, b]; moveWindow(); drawMain();
          }
          drag = { mode, px, a, b };
          try { overlay.node().setPointerCapture(evt.pointerId); } catch { /* the pointer is already gone */ }
          overlay.style('cursor', mode === 'move' ? 'grabbing' : 'ew-resize');
        })
        .on('pointermove', (evt) => {
          const px = clampX(d3.pointer(evt)[0]);
          if (!drag) { const md = modeAt(px); overlay.style('cursor', md === 'move' ? 'grab' : md === 'jump' ? 'pointer' : 'ew-resize'); return; }
          const dx = (px - drag.px) * perPx;
          const minSpan = Math.min(MIN_SPAN, X1 - X0);
          if (drag.mode === 'l') a = Math.max(X0, Math.min(drag.a + dx, b - minSpan));
          else if (drag.mode === 'r') b = Math.min(X1, Math.max(drag.b + dx, a + minSpan));
          else { const span = drag.b - drag.a; a = Math.max(X0, Math.min(drag.a + dx, X1 - span)); b = a + span; }
          view.range = [a, b];
          moveWindow(); drawMain();
        })
        .on('pointerup pointercancel', () => {
          if (!drag) return;
          drag = null;
          overlay.style('cursor', null);
          if (on.range) on.range(view.range);
        });
    };

    function setRange(r, tell) {
      view.range = r;
      [a, b] = resolve(r);
      drawMain(); moveWindow();
      if (on.hover) on.hover(null);
      if (tell && on.range) on.range(r);
    }

    drawMain();
    drawNav();
  };

  let last = 0;
  if (box._ro) box._ro.disconnect(); // a new call on the same box replaces the previous chart's observer
  const ro = new ResizeObserver(() => {
    const w = box.clientWidth;
    if (w && Math.abs(w - last) > 2) { last = w; draw(w); }
  });
  ro.observe(box);
  box._ro = ro;
  box._redraw = () => { if (last) draw(last); }; // the text size changed
}

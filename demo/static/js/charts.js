// Charts built on d3 (bundled locally). Thin marks, hairline grid, crosshair tooltips.
/* global d3 */
import { h, clear, fmt, reduceMotion } from './ui.js';
import { textScale } from './textsize.js';

// Same shape (same number of path commands)? Then one path can morph smoothly into the other.
const sameShape = (a, b) => !!a && !!b && (a.match(/[A-Za-z]/g) || []).length === (b.match(/[A-Za-z]/g) || []).length;

const tip = () => document.getElementById('tooltip');

export function showTip(evt, title, rows) {
  const t = tip();
  clear(t,
    title ? h('div.tt-title', title) : null,
    ...rows.map((r) => h('div.tt-row',
      r.color ? h('span.k', { style: { background: r.color, height: r.dot ? '8px' : '2px', width: r.dot ? '8px' : '12px', borderRadius: r.dot ? '50%' : '1px' } }) : null,
      h('b', r.value), h('span.n', r.name || ''))),
  );
  t.hidden = false;
  const pad = 14, w = t.offsetWidth, hh = t.offsetHeight;
  let x = evt.clientX + pad, y = evt.clientY + pad;
  if (x + w > window.innerWidth - 8) x = evt.clientX - w - pad;
  if (y + hh > window.innerHeight - 8) y = evt.clientY - hh - pad;
  t.style.left = `${Math.max(8, x)}px`;
  t.style.top = `${Math.max(8, y)}px`;
}
export function hideTip() { tip().hidden = true; }
// The same tooltip for keyboard focus: placed at the element's lower right.
export function tipAt(el, title, rows) {
  const r = el.getBoundingClientRect();
  showTip({ clientX: r.right - 8, clientY: r.bottom - 4 }, title, rows);
}
// Hover and keyboard focus both show the tooltip; `rows` may be a function so it's built on demand.
export function withTip(el, title, rows) {
  const get = () => (typeof rows === 'function' ? rows() : rows);
  el.addEventListener('pointermove', (e) => showTip(e, title, get()));
  el.addEventListener('pointerleave', hideTip);
  el.addEventListener('focus', () => tipAt(el, title, get()));
  el.addEventListener('blur', hideTip);
  return el;
}

function observe(container, draw) {
  let last = 0;
  if (container._ro) container._ro.disconnect(); // redraws replace the previous observer
  const ro = new ResizeObserver(() => {
    const w = container.clientWidth;
    if (w && Math.abs(w - last) > 2) { last = w; draw(w); }
  });
  ro.observe(container);
  container._ro = ro;
  container._redraw = () => { if (last) draw(last); }; // the text size changed
  return ro;
}

export function legend(items) {
  return h('div.legend', items.map((it) => h('span.key',
    h(it.kind === 'line' ? 'span.ln' + (it.dash ? '.dash' : '') : it.kind === 'dot' ? 'span.dot' : 'span.sw', { style: { background: it.color, '--key': it.color } }), // --key: a dashed line's own color
    it.name)));
}

// A dashed horizontal reference line with a right-aligned label (an average, a target). Same y-axis as the data.
function refLine(g, ys, iw, r) {
  const y = Math.round(ys(r.value)) + 0.5;
  if (y < 0 || y > ys.range()[0] + 1) return; // off the scale (a small cushion under a big balance)
  g.append('line').attr('class', 'ref-line').attr('x1', 0).attr('x2', iw).attr('y1', y).attr('y2', y);
  if (r.label) g.append('text').attr('class', 'ref-label').attr('x', iw - 2).attr('y', y - 5).attr('text-anchor', 'end').text(r.label);
}
// A vertical marker (retirement year, payoff date, today) with a small label at the top, and an optional dot.
function annotation(g, xs, ys, ih, iw, a) {
  const x = Math.round(xs(a.x)) + 0.5;
  if (!(x >= 0 && x <= iw + 1)) return;
  g.append('line').attr('class', 'annot-line').attr('x1', x).attr('x2', x).attr('y1', -4).attr('y2', ih);
  const anchor = x > iw - 60 ? 'end' : x < 60 ? 'start' : 'middle';
  if (a.label) g.append('text').attr('class', 'annot-label').attr('x', anchor === 'end' ? x - 4 : anchor === 'start' ? x + 4 : x).attr('y', -8).attr('text-anchor', anchor).text(a.label);
  if (a.y !== undefined && a.y !== null) {
    g.append('circle').attr('cx', x).attr('cy', ys(a.y)).attr('r', 4.5).style('fill', a.color || 'var(--ink)').style('stroke', 'var(--surface)').style('stroke-width', 2);
  }
}

function niceDomain(lo, hi, zero) {
  if (zero) { lo = Math.min(0, lo); hi = Math.max(0, hi); }
  if (lo === hi) { hi = lo + 1; }
  return [lo, hi];
}

// ------------------------------------------------------------------ line chart
// Drag-to-zoom (opts.zoomable): drag across the plot to show just that stretch, with the y-axis fitted to it.
// The range lives on the container, so it survives resizes and redraws until Reset, a double-click or clearZoom().
// opts.onZoom([from, to] | null) hears about changes. A series with `delta` adds "vs the point before" to its tooltip.
export function clearZoom(container) { container._zoom = null; }

export function lineChart(container, opts) {
  const {
    series: allSeries, height = 260, valueFormat = fmt.money0, xFormat,
    titleFormat = (x) => fmt.date(x.toISOString().slice(0, 10)), zero: zeroOpt = false, endLabel = null, xType = 'time',
    zoomable = false, onZoom = null, yearly = false,
  } = opts;
  container.classList.add('chart');
  // Motion: the first chart in a container draws its lines in; a new call on the same container (a lever, a
  // range switch) bends the old lines into the new ones. Redraws for a resize don't animate.
  const prevPaths = container._lcPaths || null;
  let motion = opts.animate === false ? null : prevPaths ? 'tween' : 'in';
  const draw = (width) => {
    container.replaceChildren();
    if (!allSeries.some((s) => s.points.length)) return;
    // Zoomed: keep the points inside the range, plus one on each side so lines run to the edges (clipped).
    let zr = zoomable && container._zoom;
    const inRange = (p) => +p.x >= zr[0] && +p.x <= zr[1];
    if (zr && new Set(allSeries.flatMap((s) => s.points).filter(inRange).map((p) => +p.x)).size < 2) zr = null;
    const series = !zr ? allSeries : allSeries.map((s) => ({ ...s, area: false, points: s.points.filter((p, i, a) =>
      inRange(p) || (a[i + 1] && +p.x < zr[0] && +a[i + 1].x >= zr[0]) || (a[i - 1] && +p.x > zr[1] && +a[i - 1].x <= zr[1])) }));
    const zero = zr ? false : zeroOpt; // the y-axis fits the zoomed stretch, so small yearly changes show
    const allPts = zr ? series.flatMap((s) => s.points).filter(inRange) : series.flatMap((s) => s.points);
    const mode = reduceMotion() ? null : motion;
    motion = null;
    const paths = {};
    const ys = d3.scaleLinear().domain(niceDomain(d3.min(allPts, (p) => p.y), d3.max(allPts, (p) => p.y), zero)).nice(5);
    const ts = textScale(); // room for the labels at the chosen text size
    const yFormat = opts.yFormat || fmt.axisFor(ys.ticks(5));
    const yLabelW = Math.max(...ys.ticks(5).map((t) => yFormat(t).length)) * 6.6 * ts + 10;
    const annots = opts.annotations || [], refs = opts.refs || [];
    const m = { top: annots.some((a) => a.label) ? 12 + 12 * ts : 10, right: endLabel ? 14 + 50 * ts : 14, bottom: 14 + 12 * ts, left: Math.max(44, yLabelW) };
    const W = width, H = height, iw = W - m.left - m.right, ih = H - m.top - m.bottom;
    const xs = xType === 'time' ? d3.scaleTime() : d3.scaleLinear();
    xs.domain(zr ? zr.map((v) => (xType === 'time' ? new Date(v) : v)) : d3.extent(allPts, (p) => p.x)).range([0, iw]);
    ys.range([ih, 0]);
    const svg = d3.select(container).append('svg').attr('width', W).attr('height', H).attr('role', 'img')
      .attr('aria-label', opts.ariaLabel || 'Line chart');
    const g = svg.append('g').attr('transform', `translate(${m.left},${m.top})`);
    g.append('g').attr('class', 'grid').selectAll('line').data(ys.ticks(5)).join('line')
      .attr('x1', 0).attr('x2', iw).attr('y1', (d) => Math.round(ys(d)) + 0.5).attr('y2', (d) => Math.round(ys(d)) + 0.5);
    if (ys.domain()[0] < 0 && ys.domain()[1] > 0) {
      g.append('line').attr('class', 'baseline').attr('x1', 0).attr('x2', iw).attr('y1', Math.round(ys(0)) + 0.5).attr('y2', Math.round(ys(0)) + 0.5);
    }
    g.append('g').attr('class', 'axis').call(d3.axisLeft(ys).ticks(5).tickSize(0).tickPadding(8).tickFormat(yFormat));
    const nTicks = Math.max(2, Math.floor(iw / (90 * ts)));
    const xAxis = d3.axisBottom(xs).ticks(nTicks).tickSize(0).tickPadding(8);
    if (yearly && xType === 'time') { // one tick per year at most, so a zoomed stretch doesn't repeat a year
      const yrs = d3.timeYear.range(xs.domain()[0], xs.domain()[1]);
      const step = Math.ceil(yrs.length / nTicks) || 1;
      xAxis.tickValues(yrs.filter((d, i) => i % step === 0));
    }
    if (xFormat) xAxis.tickFormat(xFormat);
    g.append('g').attr('class', 'axis').attr('transform', `translate(0,${ih})`).call(xAxis);

    const plot = zr ? g.append('g').attr('clip-path', `url(#${clipId})`) : g;
    if (zr) svg.append('defs').append('clipPath').attr('id', clipId).append('rect').attr('x', -6).attr('y', -6).attr('width', iw + 12).attr('height', ih + 12);
    for (const s of series) {
      if (!s.points.length) continue;
      // Fill down to the baseline only when the axis starts at 0: an area down to a cut-off axis exaggerates change.
      if (s.area && ys.domain()[0] <= 0) {
        // areaFrom (y values, one per point) makes a band between two lines, for stacked areas.
        const base = s.areaFrom;
        const dA = d3.area().x((p) => xs(p.x)).y0((p, i) => (base ? ys(base[i]) : ys(Math.max(ys.domain()[0], 0)))).y1((p) => ys(p.y)).curve(d3.curveMonotoneX)(s.points);
        const ap = plot.append('path').attr('d', dA).style('fill', s.color).style('opacity', s.areaOpacity ?? 0.10);
        const was = prevPaths && prevPaths[s.name + '|area'];
        if (mode === 'tween' && sameShape(was, dA) && was !== dA) ap.attr('d', was).transition().duration(250).ease(d3.easeCubicOut).attr('d', dA);
        else if (mode === 'in') ap.style('opacity', 0).transition().delay(150).duration(400).style('opacity', s.areaOpacity ?? 0.10);
        paths[s.name + '|area'] = dA;
      }
      if (!s.dotsOnly) {
        const dL = d3.line().x((p) => xs(p.x)).y((p) => ys(p.y)).curve(s.step ? d3.curveStepAfter : d3.curveMonotoneX)(s.points);
        const lp = plot.append('path').attr('d', dL)
          .style('fill', 'none').style('stroke', s.color).style('stroke-width', s.width || 2)
          .style('stroke-linejoin', 'round').style('stroke-linecap', 'round')
          .style('stroke-dasharray', s.dash ? '5 4' : null).style('opacity', s.opacity ?? null);
        const was = prevPaths && prevPaths[s.name];
        if (mode === 'tween' && sameShape(was, dL) && was !== dL) {
          lp.attr('d', was).transition().duration(250).ease(d3.easeCubicOut).attr('d', dL);
        } else if (mode === 'in' && !s.dash && s.points.length > 1) {
          const len = lp.node().getTotalLength();
          if (len > 0) {
            lp.style('stroke-dasharray', `${len} ${len}`).style('stroke-dashoffset', len)
              .transition().duration(450).ease(d3.easeCubicOut).style('stroke-dashoffset', 0)
              .on('end interrupt', () => lp.style('stroke-dasharray', null).style('stroke-dashoffset', null));
          }
        } else if (mode === 'in') lp.style('opacity', 0).transition().delay(200).duration(300).style('opacity', s.opacity ?? 1);
        paths[s.name] = dL;
      }
      if (s.dotsOnly || s.points.length === 1) {
        const dots = plot.append('g').selectAll('circle').data(zr ? s.points.filter(inRange) : s.points).join('circle')
          .attr('cx', (p) => xs(p.x)).attr('cy', (p) => ys(p.y)).attr('r', 4.5)
          .style('fill', s.color).style('stroke', 'var(--surface)').style('stroke-width', 2);
        if (mode === 'in') dots.style('opacity', 0).transition().delay(250).duration(300).style('opacity', 1);
      }
    }
    container._lcPaths = paths;
    for (const r of refs) refLine(g, ys, iw, r);
    for (const a of annots) annotation(g, xs, ys, ih, iw, a);
    if (endLabel) {
      const s = series.find((x) => x.name === endLabel) || series[0];
      const lastP = s.points[s.points.length - 1];
      if (lastP) {
        g.append('circle').attr('cx', xs(lastP.x)).attr('cy', ys(lastP.y)).attr('r', 4).style('fill', s.color).style('stroke', 'var(--surface)').style('stroke-width', 2);
        g.append('text').attr('class', 'end-label').attr('x', xs(lastP.x) + 8).attr('y', ys(lastP.y) + 4).text(fmt.compact(lastP.y));
      }
    }

    // Crosshair + tooltip: snaps to the nearest x that any series has.
    const xsAll = [...new Set(series.filter((s) => !s.noTip).flatMap((s) => (zr ? s.points.filter(inRange) : s.points)).map((p) => +p.x))].sort((a, b) => a - b);
    const cross = g.append('line').attr('class', 'crosshair').attr('y1', 0).attr('y2', ih).style('display', 'none');
    const hover = g.append('g').style('display', 'none');
    const sel = g.append('rect').attr('class', 'zoom-sel').attr('y', 0).attr('height', ih).style('display', 'none');
    let dragFrom = null;
    const setZoom = (r) => { container._zoom = r; hideTip(); draw(width); if (onZoom) onZoom(r && r.map((v) => new Date(v))); };
    const overlay = g.append('rect').attr('width', iw).attr('height', ih).style('fill', 'transparent')
      .style('cursor', zoomable ? 'crosshair' : null).style('touch-action', zoomable ? 'pan-y' : null)
      .on('pointerdown', (evt) => {
        if (!zoomable || evt.button !== 0) return;
        dragFrom = Math.max(0, Math.min(iw, d3.pointer(evt)[0]));
        overlay.node().setPointerCapture(evt.pointerId);
      })
      .on('pointerup pointercancel', (evt) => {
        if (dragFrom === null) return;
        const to = Math.max(0, Math.min(iw, d3.pointer(evt)[0]));
        const [a, b] = [Math.min(dragFrom, to), Math.max(dragFrom, to)];
        dragFrom = null;
        sel.style('display', 'none');
        if (evt.type === 'pointerup' && b - a > 8) {
          // Snap to the data's own x values; a stretch needs at least two of them.
          const xsIn = xsAll.filter((v) => v >= +xs.invert(a) && v <= +xs.invert(b));
          if (xsIn.length >= 2) setZoom([xsIn[0], xsIn[xsIn.length - 1]]);
        }
      })
      .on('dblclick', () => { if (zr) setZoom(null); })
      .on('pointermove', (evt) => {
        const [mx] = d3.pointer(evt);
        if (dragFrom !== null) {
          const to = Math.max(0, Math.min(iw, mx));
          sel.style('display', null).attr('x', Math.min(dragFrom, to)).attr('width', Math.abs(to - dragFrom));
          cross.style('display', 'none'); hover.style('display', 'none'); hideTip();
          return;
        }
        const xv = +xs.invert(mx);
        const i = d3.bisectCenter(xsAll, xv);
        const xx = xsAll[i];
        cross.style('display', null).attr('x1', xs(xx)).attr('x2', xs(xx));
        hover.style('display', null).selectAll('*').remove();
        const rows = [];
        for (const s of series) {
          if (s.noTip) continue; // background lines (e.g. past projections) stay out of the tooltip
          const i = s.points.findIndex((q) => +q.x === xx);
          if (i < 0) continue;
          const p = s.points[i];
          hover.append('circle').attr('cx', xs(p.x)).attr('cy', ys(p.y)).attr('r', 4.5).style('fill', s.color).style('stroke', 'var(--surface)').style('stroke-width', 2);
          rows.push({ name: s.name, value: valueFormat(p.y), color: s.color, dot: s.dotsOnly });
          if (s.delta && i > 0) rows.push({ name: s.deltaLabel || 'change', value: fmt.signed(p.y - s.points[i - 1].y) });
        }
        showTip(evt, titleFormat(new Date(xx)), rows);
      })
      .on('pointerleave', () => { cross.style('display', 'none'); hover.style('display', 'none'); hideTip(); });
    if (zr) {
      const reset = h('button.btn.sm.chart-reset', { type: 'button', title: 'Show the whole range again (or double-click the chart)', on: { click: () => setZoom(null) } }, 'Reset zoom');
      container.appendChild(reset);
    }
  };
  const clipId = `lc-clip-${Math.random().toString(36).slice(2, 9)}`;
  observe(container, draw);
}

// ------------------------------------------------------------------ grouped columns
function colPath(x, y0, y1, w, r) {
  // rounded data-end (away from baseline), square at the baseline
  const up = y1 < y0, hgt = Math.abs(y1 - y0);
  r = Math.min(r, w / 2, hgt);
  if (hgt < 0.5) return '';
  if (up) return `M${x},${y0}V${y1 + r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 + r}V${y0}Z`;
  return `M${x},${y0}V${y1 - r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 - r}V${y0}Z`;
}

// Options: trimLeadingEmpty drops leading categories where every series is 0 (keeping at least 3), so a short
// history doesn't leave half the chart empty. Callbacks still get the index into the original arrays.
export function columnChart(container, opts) {
  const { height = 240, valueFormat = fmt.money0, labelFormat = (c) => c, titleFormat = (c) => c, onClick, trimLeadingEmpty = false } = opts;
  let { categories, series } = opts;
  let offset = 0;
  if (trimLeadingEmpty) {
    const firstUsed = categories.findIndex((_, i) => series.some((s) => s.values[i]));
    offset = firstUsed < 0 ? 0 : Math.max(0, Math.min(firstUsed, categories.length - 3));
    categories = categories.slice(offset);
    series = series.map((s) => ({ ...s, values: s.values.slice(offset) }));
  }
  container.classList.add('chart');
  let grow = opts.animate !== false; // columns grow from the baseline on the first draw only
  const draw = (width) => {
    container.replaceChildren();
    const doGrow = grow && !reduceMotion();
    grow = false;
    // stacked: one column per category with the series on top of each other (values >= 0); lines: [{ name, values,
    // color, dash }] drawn over the columns (e.g. a total without some series).
    const stacked = !!opts.stacked, lines = (opts.lines || []).map((l) => ({ ...l, values: l.values.slice(offset) }));
    const vals = (stacked ? categories.map((_, i) => series.reduce((s, x) => s + (x.values[i] || 0), 0)) : series.flatMap((s) => s.values))
      .concat(lines.flatMap((l) => l.values.filter((v) => v !== null && v !== undefined)));
    if (!vals.length) return;
    const yDom = niceDomain(Math.min(0, d3.min(vals)), Math.max(0, d3.max(vals)), true);
    const ys = d3.scaleLinear().domain(yDom).nice(5);
    const ts = textScale(); // room for the labels at the chosen text size
    const yFormat = opts.yFormat || fmt.axisFor(ys.ticks(5));
    const yLabelW = Math.max(...ys.ticks(5).map((t) => yFormat(t).length)) * 6.6 * ts + 10;
    const m = { top: 10, right: 8 + 30 * (ts - 1), bottom: 14 + 12 * ts, left: Math.max(44, yLabelW) };
    const iw = width - m.left - m.right, ih = height - m.top - m.bottom;
    const x0 = d3.scaleBand().domain(categories.map((_, i) => i)).range([0, iw]).paddingInner(0.25).paddingOuter(0.1);
    ys.range([ih, 0]);
    const n = stacked ? 1 : series.length, gap = 2;
    const barW = Math.min(stacked ? 36 : 24, (x0.bandwidth() - gap * (n - 1)) / n);
    const groupW = barW * n + gap * (n - 1);
    const svg = d3.select(container).append('svg').attr('width', width).attr('height', height).attr('role', 'img').attr('aria-label', opts.ariaLabel || 'Column chart');
    const g = svg.append('g').attr('transform', `translate(${m.left},${m.top})`);
    g.append('g').attr('class', 'grid').selectAll('line').data(ys.ticks(5)).join('line')
      .attr('x1', 0).attr('x2', iw).attr('y1', (d) => Math.round(ys(d)) + 0.5).attr('y2', (d) => Math.round(ys(d)) + 0.5);
    g.append('g').attr('class', 'axis').call(d3.axisLeft(ys).ticks(5).tickSize(0).tickPadding(8).tickFormat(yFormat));
    // Labels are spaced evenly counting back from the latest category, so the newest month always has one
    // and two labels never crowd each other.
    const every = Math.ceil(categories.length / Math.max(2, Math.floor(iw / (56 * ts))));
    const last = categories.length - 1;
    g.append('g').attr('class', 'axis').attr('transform', `translate(0,${ih})`)
      .call(d3.axisBottom(x0).tickSize(0).tickPadding(8).tickFormat((i) => ((last - i) % every === 0 ? labelFormat(categories[i]) : '')));
    const wash = g.append('rect').attr('y', 0).attr('height', ih).style('fill', 'var(--surface-hover)').style('display', 'none');
    wash.lower();
    g.select('.grid').lower();
    const hi = opts.highlight ?? null; // index into the original categories: the others fade back
    categories.forEach((c, i) => {
      const gx = x0(i) + (x0.bandwidth() - groupW) / 2;
      if (stacked) {
        let base = 0;
        const top = series.reduce((k, s, j) => ((s.values[i] || 0) > 0 ? j : k), -1);
        series.forEach((s, j) => {
          const v = Math.max(0, s.values[i] || 0);
          if (!v) return;
          const b0 = base, b1 = base + v, r = j === top ? 4 : 0;
          base = b1;
          const seg = g.append('path').attr('class', 'stack-seg').attr('d', colPath(gx, ys(b0), ys(b1), barW, r)).style('fill', s.color)
            .style('opacity', hi !== null && i + offset !== hi ? 0.35 : null);
          if (doGrow) {
            seg.attr('d', '').transition().delay(i * 15).duration(300).ease(d3.easeCubicOut)
              .attrTween('d', () => (t) => colPath(gx, ys(b0 * t), ys(b1 * t), barW, r));
          }
        });
        return;
      }
      series.forEach((s, j) => {
        const v = s.values[i] || 0;
        const bx = gx + j * (barW + gap);
        const bar = g.append('path').attr('d', colPath(bx, ys(0), ys(v), barW, 4)).style('fill', s.color)
          .style('opacity', hi !== null && i + offset !== hi ? 0.35 : null);
        if (doGrow) {
          bar.attr('d', '').transition().delay(i * 15).duration(300).ease(d3.easeCubicOut)
            .attrTween('d', () => (t) => colPath(bx, ys(0), ys(0) + (ys(v) - ys(0)) * t, barW, 4));
        }
      });
    });
    for (const r of opts.refs || []) refLine(g, ys, iw, r);
    for (const l of lines) {
      const pts = categories.map((_, i) => [x0(i) + x0.bandwidth() / 2, l.values[i]]).filter((d) => d[1] !== null && d[1] !== undefined);
      g.append('path').attr('class', 'col-line' + (l.dash ? ' dash' : '')).attr('d', d3.line().x((d) => d[0]).y((d) => ys(d[1]))(pts))
        .style('stroke', l.color || 'var(--ink-2)');
    }
    g.append('line').attr('class', 'baseline').attr('x1', 0).attr('x2', iw).attr('y1', Math.round(ys(0)) + 0.5).attr('y2', Math.round(ys(0)) + 0.5);
    g.append('g').selectAll('rect').data(categories).join('rect')
      .attr('x', (_, i) => x0(i) - (x0.step() - x0.bandwidth()) / 2).attr('width', x0.step()).attr('y', 0).attr('height', ih)
      .style('fill', 'transparent').style('cursor', onClick ? 'pointer' : null)
      .on('pointermove', (evt, c) => {
        const i = categories.indexOf(c);
        wash.style('display', null).attr('x', x0(i) - 4).attr('width', x0.bandwidth() + 8);
        showTip(evt, titleFormat(c, i + offset), series.map((s) => ({ name: s.name, value: valueFormat(s.values[i] || 0), color: s.color }))
          .concat(lines.filter((l) => l.values[i] !== null && l.values[i] !== undefined).map((l) => ({ name: l.name, value: valueFormat(l.values[i]), color: l.color || 'var(--ink-2)' })))
          .concat(opts.extraRows ? opts.extraRows(i + offset) : []));
      })
      .on('pointerleave', () => { wash.style('display', 'none'); hideTip(); })
      .on('click', (evt, c) => onClick && onClick(c, categories.indexOf(c) + offset));
    // Clickable columns get a hidden button each, so the keyboard can reach them (Tab, then Enter).
    if (onClick) {
      const keys = h('div.chart-keys', categories.map((c, i) => {
        const b = h('button', { type: 'button', 'aria-label': `${titleFormat(c, i + offset)}: ${series.map((s) => `${s.name} ${valueFormat(s.values[i] || 0)}`).join(', ')}` });
        b.addEventListener('click', () => onClick(c, i + offset));
        b.addEventListener('focus', () => {
          wash.style('display', null).attr('x', x0(i) - 4).attr('width', x0.bandwidth() + 8);
          const r = container.getBoundingClientRect();
          showTip({ clientX: r.left + m.left + x0(i) + x0.bandwidth() + 6, clientY: r.top + m.top + 20 }, titleFormat(c, i + offset),
            series.map((s) => ({ name: s.name, value: valueFormat(s.values[i] || 0), color: s.color })));
        });
        b.addEventListener('blur', () => { wash.style('display', 'none'); hideTip(); });
        return b;
      }));
      container.appendChild(keys);
    }
  };
  observe(container, draw);
}

// ------------------------------------------------------------------ sparkline
export function sparkline(values, color = 'var(--s1)', height = 34) {
  const box = h('div.spark');
  if (!values || values.length < 2) return box;
  observe(box, (w) => {
    const xs = d3.scaleLinear().domain([0, values.length - 1]).range([2, w - 4]);
    const ys = d3.scaleLinear().domain(d3.extent(values)).range([height - 4, 4]);
    box.replaceChildren();
    const svg = d3.select(box).append('svg').attr('width', w).attr('height', height).attr('aria-hidden', 'true');
    svg.append('path').datum(values).attr('d', d3.line().x((_, i) => xs(i)).y((v) => ys(v)).curve(d3.curveMonotoneX))
      .style('fill', 'none').style('stroke', 'var(--neutral-fill)').style('stroke-width', 1.5);
    svg.append('circle').attr('cx', xs(values.length - 1)).attr('cy', ys(values[values.length - 1])).attr('r', 3.5).style('fill', color)
      .style('stroke', 'var(--surface)').style('stroke-width', 2);
  });
  return box;
}

// A small line over dates with a tooltip on hover, for a table row: points = [{ date, y, note }] (note = one more line).
export function miniTrend(points, { color = 'var(--s1)', height = 28, label = '', valueFormat = fmt.money0 } = {}) {
  const box = h('div.spark', { role: 'img', 'aria-label': label });
  if (points.length < 2) return box;
  observe(box, (w) => {
    const xs = d3.scaleTime().domain(d3.extent(points, (p) => +new Date(p.date + 'T12:00:00'))).range([4, w - 5]);
    const ys = d3.scaleLinear().domain(d3.extent(points, (p) => p.y)).range([height - 5, 5]);
    const at = (p) => [xs(+new Date(p.date + 'T12:00:00')), ys(p.y)];
    box.replaceChildren();
    const svg = d3.select(box).append('svg').attr('width', w).attr('height', height).attr('aria-hidden', 'true');
    svg.append('path').attr('d', d3.line().curve(d3.curveMonotoneX)(points.map(at)))
      .style('fill', 'none').style('stroke', color).style('stroke-width', 1.5);
    const dot = svg.append('circle').attr('r', 3.5).style('fill', color).style('stroke', 'var(--surface-2)').style('stroke-width', 2);
    const place = (p) => { const [x, y] = at(p); dot.attr('cx', x).attr('cy', y); };
    const last = points[points.length - 1];
    place(last);
    svg.on('pointermove', (evt) => {
      const p = d3.least(points, (q) => Math.abs(at(q)[0] - d3.pointer(evt)[0]));
      place(p);
      showTip(evt, fmt.date(p.date, { month: 'long', year: 'numeric' }), [{ name: label, value: valueFormat(p.y), color }, ...(p.note ? [{ name: p.note, value: '' }] : [])]);
    }).on('pointerleave', () => { place(last); hideTip(); });
  });
  return box;
}

// ------------------------------------------------------------------ timeline (one thin bar per row)
// rows: [{ name, from: Date, to: Date | null (open-ended: runs to the right edge, dashed), tick: Date | null,
//          milestone: Date | null, color, tip: [{ name, value }] }]
export function timelineChart(container, rows, { end, height: rowH = 30, tickLabel = 'Target date', milestoneLabel = 'Milestone' } = {}) {
  container.classList.add('chart');
  const draw = (width) => {
    container.replaceChildren();
    if (!rows.length) return;
    const ts = textScale();
    const labelW = Math.min(170 * ts, Math.max(90, ...rows.map((r) => r.name.length * 6.6 * ts + 12)));
    const m = { top: 6, right: 14, bottom: 14 + 12 * ts, left: labelW };
    const iw = width - m.left - m.right, ih = rows.length * rowH;
    const dates = rows.flatMap((r) => [r.from, r.to, r.tick, r.milestone]).filter(Boolean);
    const lo = d3.min(dates), hi = end || d3.max(dates);
    const xs = d3.scaleTime().domain([lo, hi]).range([0, iw]);
    const ys = d3.scaleBand().domain(rows.map((_, i) => i)).range([0, ih]).paddingInner(0.4);
    const svg = d3.select(container).append('svg').attr('width', width).attr('height', ih + m.top + m.bottom).attr('role', 'img')
      .attr('aria-label', 'Timeline: ' + rows.map((r) => r.name).join(', '));
    const g = svg.append('g').attr('transform', `translate(${m.left},${m.top})`);
    g.append('g').attr('class', 'grid').selectAll('line').data(xs.ticks(Math.max(2, Math.floor(iw / (80 * ts))))).join('line')
      .attr('x1', (d) => Math.round(xs(d)) + 0.5).attr('x2', (d) => Math.round(xs(d)) + 0.5).attr('y1', 0).attr('y2', ih);
    g.append('g').attr('class', 'axis').attr('transform', `translate(0,${ih})`)
      .call(d3.axisBottom(xs).ticks(Math.max(2, Math.floor(iw / (80 * ts)))).tickSize(0).tickPadding(8).tickFormat(d3.timeFormat('%b %Y')));
    rows.forEach((r, i) => {
      const y = ys(i), bh = Math.min(8, ys.bandwidth()), cy = y + ys.bandwidth() / 2;
      g.append('text').attr('x', -10).attr('y', cy + 4).attr('text-anchor', 'end').attr('class', 'row-label').text(r.name.length > 26 ? r.name.slice(0, 25) + '…' : r.name);
      const x0 = xs(r.from), x1 = r.to ? xs(r.to) : iw;
      if (x1 - x0 < 1) {
        g.append('circle').attr('cx', x0).attr('cy', cy).attr('r', 4).style('fill', r.color);
      } else {
        g.append('rect').attr('x', x0).attr('y', cy - bh / 2).attr('width', Math.max(2, x1 - x0)).attr('height', bh).attr('rx', bh / 2)
          .style('fill', r.color).style('opacity', r.to ? null : 0.35);
      }
      if (r.milestone) {
        g.append('circle').attr('cx', xs(r.milestone)).attr('cy', cy).attr('r', 3.5).style('fill', 'var(--surface)').style('stroke', 'var(--ink-2)').style('stroke-width', 1.5);
      }
      if (r.tick) {
        const tx = Math.round(xs(r.tick)) + 0.5;
        g.append('line').attr('x1', tx).attr('x2', tx).attr('y1', cy - 8).attr('y2', cy + 8).style('stroke', 'var(--ink)').style('stroke-width', 2);
      }
      g.append('rect').attr('x', -m.left).attr('y', y - 4).attr('width', width).attr('height', ys.bandwidth() + 8).style('fill', 'transparent')
        .on('pointermove', (evt) => showTip(evt, r.name, r.tip || []))
        .on('pointerleave', hideTip);
    });
  };
  observe(container, draw);
  return legend([{ name: 'Saving toward it', color: 'var(--s1)' }, { name: tickLabel, color: 'var(--ink)', kind: 'line' },
    ...(rows.some((r) => r.milestone) ? [{ name: milestoneLabel, color: 'var(--ink-2)', kind: 'dot' }] : [])]);
}

// ------------------------------------------------------------------ mini columns (HTML)
// A few thin columns in a table cell (e.g. the last 3 months), with an optional hairline at `marker` (a budget).
// `highlight` (an index) draws that one column in `hiColor`, e.g. the month being looked at.
export function miniColumns(values, labels, { marker = null, color = 'var(--s2)', height = 26, valueFormat = fmt.money0, title = null, highlight = null, hiColor = 'var(--s2)', width = null } = {}) {
  const top = Math.max(1, ...values.map((v) => Math.max(v, 0)), marker || 0);
  const box = h('div.mini-cols', { style: { height: height + 'px', width: width ? width + 'px' : null }, role: 'img',
    'aria-label': values.map((v, i) => `${labels[i]}: ${valueFormat(v)}`).join(', ') },
    values.map((v, i) => h('span.mini-col', { style: { height: `${Math.max(v > 0 ? 1 : 0, (Math.max(v, 0) / top) * 100)}%`, background: i === highlight ? hiColor : color } })),
    marker ? h('span.mini-marker', { style: { bottom: `${(marker / top) * 100}%` } }) : null);
  const rows = values.map((v, i) => ({ name: labels[i], value: valueFormat(v), color }));
  if (marker) rows.push({ name: 'budget', value: valueFormat(marker) });
  box.addEventListener('pointermove', (e) => showTip(e, title, rows));
  box.addEventListener('pointerleave', hideTip);
  return box;
}

// ------------------------------------------------------------------ horizontal bars (HTML)
export function hbars(items, { valueFormat = fmt.money0, max, color = 'var(--s1)', onClick } = {}) {
  const top = max || Math.max(1, ...items.map((i) => Math.max(i.value, i.marker || 0)));
  return h('div.bars', items.map((it) => {
    const pct = Math.max(0, Math.min(100, (it.value / top) * 100));
    const over = it.marker && it.value > it.marker;
    // Clickable rows are links for the keyboard too (Tab to reach, Enter or Space to open).
    const row = h('div.bar-row' + (onClick ? '.clickable' : ''), onClick ? {
      tabindex: 0, role: 'link', 'aria-label': `${it.name}: ${valueFormat(it.value)}${it.marker ? ` of ${valueFormat(it.marker)} budget` : ''}`,
      on: { click: () => onClick(it), keydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(it); } } },
    } : null,
      h('div.name' + (it.strong ? '.strong' : ''), it.name),
      h('div.bar-track',
        h('div.bar-fill' + (over ? '.over' : ''), { style: { width: pct + '%', background: over ? null : (it.color || color) } }),
        it.marker ? h('div.bar-marker', { style: { left: `calc(${Math.min(100, (it.marker / top) * 100)}% - 1px)` } }) : null),
      h('div.val', valueFormat(it.value), it.sub ? h('span.muted.small', ' ' + it.sub) : null));
    return withTip(row, it.name, [{ value: valueFormat(it.value), name: it.marker ? `of ${valueFormat(it.marker)} budget` : '', color: over ? 'var(--critical)' : (it.color || color) }]);
  }));
}

// The Trips page's bar chart (ECharts, only the parts it needs). Loaded when Trips first opens, so
// the app starts without it. Colours come from the page's tokens, so it follows Light and Dark.
import * as echarts from 'echarts/core';
import { BarChart } from 'echarts/charts';
import { GridComponent, TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';

echarts.use([BarChart, GridComponent, TooltipComponent, CanvasRenderer]);

let chart = null;

// el: the chart's box. labels: one per bar. values: km. tips: the line shown when a bar is tapped.
// now: the bar that is today / this month (red), or -1. ticks: which labels to show (all if null).
export function drawChart(el, { labels, values, tips, now, ticks }) {
  if (chart?.getDom() !== el) {
    chart?.dispose();
    chart = echarts.init(el, null, { renderer: 'canvas', devicePixelRatio: Math.min(2, devicePixelRatio || 1) });
  }
  const css = getComputedStyle(el), v = (n) => css.getPropertyValue(n).trim();
  const ink3 = v('--ink-3'), small = { color: ink3, fontSize: 12, fontFamily: v('--font') };
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  chart.setOption({
    animation: !still,
    animationDuration: 300,
    animationDurationUpdate: 300,
    grid: { left: 0, right: 36, top: 8, bottom: 24 },
    xAxis: {
      type: 'category',
      data: labels,
      axisTick: { show: false },
      axisLine: { lineStyle: { color: v('--rule') } },
      axisLabel: { ...small, interval: ticks ? (i) => ticks.includes(i) : 0 },
    },
    yAxis: {
      type: 'value',
      position: 'right',
      splitNumber: 3,
      minInterval: 1,
      axisLabel: { ...small, formatter: (n) => (n ? `${n}` : '') },
      splitLine: { lineStyle: { color: v('--line') } },
    },
    tooltip: {
      trigger: 'axis',
      triggerOn: 'click',
      // Above the bars, centred on the tap but kept inside the chart.
      position: (pt, _p, _d, _r, size) => [Math.min(Math.max(0, pt[0] - size.contentSize[0] / 2), size.viewSize[0] - size.contentSize[0]), 0],
      axisPointer: { type: 'shadow', shadowStyle: { color: v('--line'), opacity: 0.6 } },
      backgroundColor: v('--surface-2'),
      borderWidth: 0,
      padding: [8, 12],
      extraCssText: 'box-shadow:none;border-radius:2px;',
      textStyle: { color: v('--ink'), fontSize: 15, fontFamily: v('--font') },
      formatter: ([p]) => tips[p.dataIndex],
    },
    series: [{
      type: 'bar',
      data: values.map((y, i) => ({ value: y, itemStyle: { color: i === now ? v('--accent') : ink3 } })),
      barMaxWidth: 24,
      barCategoryGap: '35%',
      emphasis: { disabled: true },
    }],
  }, true);
  chart.resize();
}

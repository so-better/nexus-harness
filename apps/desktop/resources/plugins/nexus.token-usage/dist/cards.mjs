/**
 * 插件共享卡片与轻量图形：迷你趋势线、环形占比、指标卡、横向排行与上下文卡。
 * 纯 SVG 图形（Sparkline / Ring）避免为小元素额外创建 ECharts 实例。
 */

import { defineComponent, h } from 'nexus/vue';
import { NButton, NCard, NGrid, NGridItem, NProgress } from 'nexus/naive-ui';
import { average, deltaInfo, formatNumber, palette, seriesValues } from './util.mjs';

/**
 * 迷你趋势线：按比例折线 + 渐变面积，宽度自适应容器。
 * values 少于 2 个点时渲染占位块。
 */
export const Sparkline = defineComponent({
  props: {
    values: { type: Array, default: () => [] },
    color: { type: String, default: 'currentColor' },
    height: { type: Number, default: 32 }
  },
  setup(props) {
    const width = 120;
    return () => {
      const values = Array.isArray(props.values) ? props.values : [];
      if (values.length < 2) return h('div', { class: 'nu-spark nu-spark--empty' });
      const max = Math.max(...values);
      const min = Math.min(...values);
      const span = max - min;
      const stepX = width / (values.length - 1);
      const points = values.map((value, index) => {
        // 数值全相等时 span 为 0，按 0.5 归一让折线落在中间，而不是贴底
        const ratio = span > 0 ? (value - min) / span : 0.5;
        const y = props.height - 2 - ratio * (props.height - 6);
        return [index * stepX, y];
      });
      const line = points
        .map(([x, y], index) => `${index ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`)
        .join(' ');
      const area = `${line} L${width} ${props.height} L0 ${props.height} Z`;
      return h(
        'svg',
        {
          class: 'nu-spark',
          viewBox: `0 0 ${width} ${props.height}`,
          preserveAspectRatio: 'none',
          'aria-hidden': 'true'
        },
        [
          h('path', { d: area, fill: props.color, 'fill-opacity': 0.14, stroke: 'none' }),
          h('path', {
            d: line,
            fill: 'none',
            stroke: props.color,
            'stroke-width': 1.5,
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round'
          })
        ]
      );
    };
  }
});

/** 环形进度：用于缓存命中率等单一比率展示 */
export const Ring = defineComponent({
  props: {
    percent: { type: Number, default: 0 },
    tone: { type: String, default: 'currentColor' },
    size: { type: Number, default: 104 },
    thickness: { type: Number, default: 10 },
    label: { type: String, default: '' }
  },
  setup(props) {
    return () => {
      const radius = (props.size - props.thickness) / 2;
      const circumference = 2 * Math.PI * radius;
      const ratio = Math.max(0, Math.min(1, props.percent));
      const center = props.size / 2;
      return h(
        'svg',
        {
          class: 'nu-ring',
          width: props.size,
          height: props.size,
          viewBox: `0 0 ${props.size} ${props.size}`,
          role: 'img',
          'aria-label': props.label
        },
        [
          h('circle', {
            cx: center,
            cy: center,
            r: radius,
            fill: 'none',
            stroke: 'var(--nh-border-subtle)',
            'stroke-width': props.thickness
          }),
          h('circle', {
            cx: center,
            cy: center,
            r: radius,
            fill: 'none',
            stroke: props.tone,
            'stroke-width': props.thickness,
            'stroke-linecap': 'round',
            'stroke-dasharray': `${circumference * ratio} ${circumference}`,
            transform: `rotate(-90 ${center} ${center})`
          }),
          h(
            'text',
            {
              x: '50%',
              y: '50%',
              'text-anchor': 'middle',
              'dominant-baseline': 'central',
              fill: 'var(--nh-color-text-primary)',
              'font-size': props.size * 0.23,
              'font-weight': 700
            },
            `${Math.round(ratio * 100)}%`
          )
        ]
      );
    };
  }
});

/** 环比徽标文案（含方向箭头），无数据时返回 null */
const deltaBadge = (delta) =>
  delta
    ? h(
        'span',
        { class: 'nu-delta', style: `color:${delta.tone}` },
        `${delta.up ? '↑' : '↓'} ${delta.text}`
      )
    : null;

/**
 * 指标卡：标题 + 大号数值（可带后缀与配色），可带迷你趋势线与环比。
 */
export const statCard = (label, value, options = {}) => {
  const { suffix, tone, spark, delta, caption } = options;
  const hasSpark = Array.isArray(spark) && spark.length > 1;
  const footer = delta || caption;
  return h(NCard, { size: 'small', class: 'nu-stat' }, () => [
    h('div', { class: 'nu-stat__top' }, [
      h('span', { class: 'nu-stat__label' }, label),
      hasSpark ? h(Sparkline, { values: spark, color: tone || palette().accent }) : null
    ]),
    h('div', { class: 'nu-stat__value', style: tone ? `color:${tone}` : '' }, [
      String(formatNumber(value)),
      suffix ? h('span', { class: 'nu-stat__suffix' }, suffix) : null
    ]),
    footer
      ? h('div', { class: 'nu-stat__foot' }, [
          deltaBadge(delta),
          caption ? h('span', { class: 'nu-stat__caption' }, caption) : null
        ])
      : null
  ]);
};

/**
 * 通用指标卡数据：总计 / 输入 / 输出 / 调用 / 单次均值，以及有缓存时的命中率 / 缓存读 / 缓存写。
 * 供看板与统计页共用，避免两处逻辑漂移；stats 可在此基础上追加「日均」等卡片。
 */
export const buildMetricCards = (totals, prev, series, p, text) => {
  const t = totals;
  const sv = series ?? [];
  const cards = [
    {
      label: text.total,
      value: t.totalTokens,
      suffix: text.unitTokens,
      tone: p.accent,
      spark: seriesValues(sv, 'totalTokens'),
      delta: deltaInfo(t.totalTokens, prev?.totalTokens, false, p)
    },
    {
      label: text.input,
      value: t.inputTokens,
      suffix: text.unitTokens,
      tone: p.accent,
      spark: seriesValues(sv, 'inputTokens')
    },
    {
      label: text.output,
      value: t.outputTokens,
      suffix: text.unitTokens,
      tone: p.idle,
      spark: seriesValues(sv, 'outputTokens')
    },
    {
      label: text.calls,
      value: t.calls,
      suffix: text.unitCalls,
      spark: seriesValues(sv, 'calls'),
      delta: deltaInfo(t.calls, prev?.calls, false, p)
    },
    {
      label: text.avgPerCall,
      value: Math.round(average(t.totalTokens, t.calls)),
      suffix: text.unitTokens
    }
  ];
  const read = t.cacheReadTokens ?? 0;
  const write = t.cacheWriteTokens ?? 0;
  if (read || write) {
    const rate = t.inputTokens > 0 ? read / t.inputTokens : 0;
    const prevRate =
      prev && prev.inputTokens > 0 ? (prev.cacheReadTokens ?? 0) / prev.inputTokens : null;
    cards.push({
      label: text.cacheHit,
      value: Math.round(rate * 100),
      suffix: '%',
      tone: p.success,
      delta: prevRate != null ? deltaInfo(rate, prevRate, true, p) : null
    });
    cards.push({
      label: text.cacheRead,
      value: read,
      suffix: text.unitTokens,
      tone: p.success,
      spark: seriesValues(sv, 'cacheReadTokens')
    });
    cards.push({
      label: text.cacheWrite,
      value: write,
      suffix: text.unitTokens,
      tone: p.warning,
      spark: seriesValues(sv, 'cacheWriteTokens')
    });
  }
  return cards;
};

/** 顶部英雄区：大号总量（带单位）+ 环比，右侧附若干次级指标 */
export const heroBand = ({ eyebrow, value, sub, unit, delta, stats = [] }) =>
  h('div', { class: 'nu-hero' }, [
    h('div', { class: 'nu-hero__copy' }, [
      h('span', { class: 'nu-hero__eyebrow' }, eyebrow),
      h('div', { class: 'nu-hero__main' }, [
        h('strong', { class: 'nu-hero__value' }, [
          formatNumber(value),
          unit ? h('span', { class: 'nu-unit nu-hero__unit' }, unit) : null
        ]),
        deltaBadge(delta)
      ]),
      h('span', { class: 'nu-hero__sub' }, sub)
    ]),
    stats.length
      ? h(
          'div',
          { class: 'nu-hero__side' },
          stats.map((stat) =>
            h('div', { class: 'nu-hero__stat' }, [
              h('strong', {}, [
                stat.value,
                stat.unit ? h('span', { class: 'nu-unit' }, stat.unit) : null
              ]),
              h('span', {}, stat.label),
              deltaBadge(stat.delta)
            ])
          )
        )
      : null
  ]);

/** 缓存行：色点 + 名称 + 数值（带单位） + 占输入比例 */
const cacheRow = (label, value, tone, input, unit) =>
  h('div', { class: 'nu-cache__row' }, [
    h('span', { class: 'nu-cache__dot', style: `background:${tone}` }),
    h('span', { class: 'nu-cache__k' }, label),
    h('span', { class: 'nu-cache__v' }, [
      formatNumber(value),
      unit ? h('span', { class: 'nu-unit' }, unit) : null
    ]),
    h('span', { class: 'nu-cache__pct' }, input > 0 ? `${Math.round((value / input) * 100)}%` : '')
  ]);

/** 缓存卡：命中率环形 + 读/写/未缓存输入构成；无缓存数据时灰环并提示 */
export const cacheCard = (totals, text) => {
  const p = palette();
  const input = totals.inputTokens ?? 0;
  const read = totals.cacheReadTokens ?? 0;
  const write = totals.cacheWriteTokens ?? 0;
  const fresh = Math.max(0, input - read);
  const rate = input > 0 ? read / input : 0;
  const hasCache = read > 0 || write > 0;
  return h(NCard, { size: 'small', title: text.cacheTitle }, () =>
    h('div', { class: 'nu-cache' }, [
      h('div', { class: 'nu-cache__ring' }, [
        h(Ring, {
          percent: rate,
          tone: hasCache ? p.success : p.textDisabled,
          label: text.cacheHit
        }),
        h('span', { class: 'nu-cache__ringlabel' }, text.cacheHit)
      ]),
      h('div', { class: 'nu-cache__rows' }, [
        cacheRow(text.cacheRead, read, p.success, input, text.unitTokens),
        cacheRow(text.cacheWrite, write, p.warning, input, text.unitTokens),
        cacheRow(text.freshInput, fresh, p.idle, input, text.unitTokens)
      ]),
      h('p', { class: 'nu-cache__note' }, hasCache ? text.cacheNote : text.cacheEmpty)
    ])
  );
};

/**
 * 横向排行：序号 + 名称 + 占比条 + 数值/占比。
 * onSelect 存在时整行可点击（键盘 Enter / Space 亦可触发）。
 */
export const rankList = (rows, options = {}) => {
  const { total, tone, valueKey = 'totalTokens', labelKey = 'label', unit, onSelect } = options;
  if (!rows || !rows.length) return h('div', { class: 'nu-rank nu-rank--empty' }, '—');
  const p = palette();
  const color = tone || p.accent;
  const max = Math.max(...rows.map((row) => row[valueKey] ?? 0), 1);
  const sum = total ?? rows.reduce((acc, row) => acc + (row[valueKey] ?? 0), 0);
  const interactive = typeof onSelect === 'function';
  return h(
    'div',
    { class: 'nu-rank' },
    rows.map((row, index) =>
      h(
        'div',
        {
          class: ['nu-rank__row', interactive ? 'nu-rank__row--clickable' : ''],
          role: interactive ? 'button' : undefined,
          tabindex: interactive ? 0 : undefined,
          onClick: interactive ? () => onSelect(row) : undefined,
          onKeydown: interactive
            ? (event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onSelect(row);
                }
              }
            : undefined
        },
        [
          h('span', { class: 'nu-rank__idx' }, String(index + 1)),
          h('span', { class: 'nu-rank__body' }, [
            h('span', { class: 'nu-rank__head' }, [
              h(
                'span',
                { class: 'nu-rank__label', title: row[labelKey] },
                row[labelKey] ?? row.key ?? '—'
              ),
              h('span', { class: 'nu-rank__value' }, [
                formatNumber(row[valueKey]),
                unit ? h('span', { class: 'nu-unit' }, unit) : null
              ])
            ]),
            h('span', { class: 'nu-rank__bar' }, [
              h('span', {
                class: 'nu-rank__fill',
                style: `width:${(((row[valueKey] ?? 0) / max) * 100).toFixed(1)}%;background:${color}`
              })
            ])
          ]),
          h(
            'span',
            { class: 'nu-rank__share' },
            sum > 0 ? `${Math.round(((row[valueKey] ?? 0) / sum) * 100)}%` : ''
          )
        ]
      )
    )
  );
};

const contextTone = (percent) => {
  const p = palette();
  if (percent >= 90) return p.danger;
  if (percent >= 70) return p.warning;
  return p.success;
};

/** 空状态插画：淡色柱状图与基线，随 currentColor 着色 */
const emptyArt = () =>
  h('svg', { class: 'nu-empty__art', viewBox: '0 0 120 72', fill: 'none', 'aria-hidden': 'true' }, [
    h('rect', { x: 26, y: 42, width: 12, height: 20, rx: 3, fill: 'currentColor', opacity: 0.22 }),
    h('rect', { x: 48, y: 34, width: 12, height: 28, rx: 3, fill: 'currentColor', opacity: 0.22 }),
    h('rect', { x: 70, y: 26, width: 12, height: 36, rx: 3, fill: 'currentColor', opacity: 0.22 }),
    h('path', {
      d: 'M18 62h88',
      stroke: 'currentColor',
      'stroke-width': 2,
      'stroke-linecap': 'round',
      opacity: 0.4
    })
  ]);

/**
 * 统一空状态：插画 + 标题 + 上下文副标题 + 说明 + 可选快捷操作。
 * compact 用于图表内的小空位。
 */
export const emptyState = (options = {}) => {
  const { title, sub, hint, action, compact = false } = options;
  const children = [emptyArt()];
  if (title) children.push(h('div', { class: 'nu-empty__title' }, title));
  if (sub) children.push(h('div', { class: 'nu-empty__sub' }, sub));
  if (hint) children.push(h('p', { class: 'nu-empty__hint' }, hint));
  if (action)
    children.push(
      h(NButton, { size: 'small', secondary: true, onClick: action.onClick }, () => action.label)
    );
  return h('div', { class: ['nu-empty', compact ? 'nu-empty--compact' : ''] }, children);
};

/** 上下文占用卡：醒目百分比 + 彩色进度条 + 已用/窗口/剩余/预留输出 + 构成估算 */
export const contextCard = (context, text) => {
  const used = context.contextTokens ?? 0;
  const windowSize = context.contextWindow ?? 0;
  const reserved = context.maxOutputTokens ?? 0;
  const remaining = Math.max(0, windowSize - used - reserved);
  const percent = windowSize > 0 ? Math.min(100, Math.round((used / windowSize) * 100)) : 0;
  const p = palette();
  const tone = contextTone(percent);
  const rows = [
    [text.contextUsed, used],
    [text.contextWindow, windowSize],
    [text.contextRemaining, remaining],
    [text.reservedOutput, reserved]
  ];
  const breakdown = context.breakdown
    ? [
        [text.breakdownSystem, context.breakdown.systemTokens ?? 0],
        [text.breakdownTools, context.breakdown.toolsTokens ?? 0],
        [text.breakdownHistory, context.breakdown.historyTokens ?? 0]
      ]
    : [];
  const blocks = [
    h('div', { class: 'nu-ctx__head' }, [
      h('div', { class: 'nu-ctx__big', style: `color:${tone}` }, [
        String(percent),
        h('span', { class: 'nu-stat__suffix' }, '%')
      ]),
      h(
        'div',
        { class: 'nu-ctx__meta' },
        `${formatNumber(used)} / ${formatNumber(windowSize)} ${text.unitTokens}`
      )
    ]),
    h(NProgress, {
      type: 'line',
      percentage: percent,
      height: 12,
      borderRadius: 8,
      color: tone,
      railColor: p.border,
      showIndicator: false
    }),
    h(
      NGrid,
      { cols: 4, 'x-gap': 12, 'y-gap': 12, responsive: 'screen', itemResponsive: true },
      () =>
        rows.map(([label, value]) =>
          h(NGridItem, {}, () => statCard(label, value, { suffix: text.unitTokens }))
        )
    )
  ];
  if (breakdown.length) {
    blocks.push(
      h(
        NGrid,
        { cols: 3, 'x-gap': 12, 'y-gap': 12, responsive: 'screen', itemResponsive: true },
        () =>
          breakdown.map(([label, value]) =>
            h(NGridItem, {}, () => statCard(label, value, { suffix: text.unitTokens }))
          )
      )
    );
  }
  return h(NCard, { size: 'small', title: text.context }, () =>
    h('div', { class: 'nu-stack' }, blocks)
  );
};

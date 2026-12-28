<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import {
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  HistogramSeries,
  LineSeries,
  LineStyle,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type MouseEventParams,
  type SeriesMarker,
  type SeriesType,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts'
import type { KlineWithIndicators } from '@/api/kline'
import {
  ACTION_LABELS,
  buyRegimeTag,
  entryType,
  heldExitLines,
  heldOutcomeText,
  isEntry,
  splitReason,
  type BacktestTrade,
  type EntryType,
  type HeldExit,
  type HeldSignal,
  type ReasonCode,
  type RegimeSegment,
} from '@/api/strategy'
import {
  formatCompact,
  formatIndicator,
  formatPercent,
  formatPrice,
  toUtcDate,
} from '@/utils/format'

type MainIndicator = 'MA' | 'BOLL' | 'NONE'
type SubIndicator = 'MACD' | 'KDJ' | 'NONE'
type IndicatorKey = 'ma5' | 'ma10' | 'ma30' | 'ma60' | 'boll_upper' | 'boll_mid' | 'boll_lower'
type SubKey = 'dif' | 'dea' | 'k' | 'd' | 'j'

interface LineDef<K> {
  key: K
  label: string
  color: string
}

const props = defineProps<{
  klines: KlineWithIndicators[]
  /** 回测买卖记录，传入后在K线上标记买卖点 */
  trades?: BacktestTrade[]
  /** 持仓期间新出现的开仓信号，传入后可在图上用灰色圆点标出，按规则的卖点用灰色箭头，与真正成交的箭头区分 */
  heldSignals?: HeldSignal[]
  /** 市场阶段，传入后在开仓标记上标注开仓时所处的阶段 */
  regimes?: RegimeSegment[]
  /** 开仓类型，传入后在开仓标记和图例上标注，如「超跌单」 */
  entryTypes?: Record<ReasonCode, EntryType>
}>()

const UP_COLOR = '#16c784'
const DOWN_COLOR = '#ea3943'
const HELD_COLOR = '#8a93a6'

const MAIN_LINES: Record<Exclude<MainIndicator, 'NONE'>, LineDef<IndicatorKey>[]> = {
  MA: [
    { key: 'ma5', label: 'MA5', color: '#f0b90b' },
    { key: 'ma10', label: 'MA10', color: '#a855f7' },
    { key: 'ma30', label: 'MA30', color: '#3b82f6' },
    { key: 'ma60', label: 'MA60', color: '#ec4899' },
  ],
  BOLL: [
    { key: 'boll_upper', label: 'UP', color: '#a855f7' },
    { key: 'boll_mid', label: 'MID', color: '#f0b90b' },
    { key: 'boll_lower', label: 'LOW', color: '#3b82f6' },
  ],
}

const SUB_LINES: Record<Exclude<SubIndicator, 'NONE'>, LineDef<SubKey>[]> = {
  MACD: [
    { key: 'dif', label: 'DIF', color: '#f0b90b' },
    { key: 'dea', label: 'DEA', color: '#a855f7' },
  ],
  KDJ: [
    { key: 'k', label: 'K', color: '#f0b90b' },
    { key: 'd', label: 'D', color: '#3b82f6' },
    { key: 'j', label: 'J', color: '#a855f7' },
  ],
}

const mainOptions: { value: MainIndicator; label: string }[] = [
  { value: 'MA', label: 'MA' },
  { value: 'BOLL', label: 'BOLL' },
  { value: 'NONE', label: '无' },
]
const subOptions: { value: SubIndicator; label: string }[] = [
  { value: 'MACD', label: 'MACD' },
  { value: 'KDJ', label: 'KDJ' },
  { value: 'NONE', label: '无' },
]

const mainIndicator = ref<MainIndicator>('MA')
const subIndicator = ref<SubIndicator>('MACD')

// 是否显示持仓期间的信号，记在浏览器里，默认显示
const HELD_KEY = 'backtest.showHeld'
const showHeld = ref(localStorage.getItem(HELD_KEY) !== '0')
const heldSignals = computed(() => (showHeld.value ? (props.heldSignals ?? []) : []))

const container = ref<HTMLDivElement>()
const chart = shallowRef<IChartApi>()
const candleSeries = shallowRef<ISeriesApi<'Candlestick'>>()
const volumeSeries = shallowRef<ISeriesApi<'Histogram'>>()
let mainSeries: ISeriesApi<SeriesType>[] = []
let subSeries: ISeriesApi<SeriesType>[] = []
let markers: ISeriesMarkersPluginApi<Time> | undefined
const hovered = ref<KlineWithIndicators>()

const byTime = computed(() => new Map(props.klines.map((k) => [k.start_time / 1000, k])))
// 没有悬停时显示最后一根
const legend = computed(() => hovered.value ?? props.klines[props.klines.length - 1])
// 买卖标记在决定当天（信号日）的K线上；止损日可能同时有卖出和新的买入信号
const tradesByDay = computed(() => {
  const map = new Map<number, BacktestTrade[]>()
  for (const t of props.trades ?? []) {
    map.set(t.signal_time, [...(map.get(t.signal_time) ?? []), t])
  }
  return map
})
const legendTrades = computed(() =>
  legend.value ? (tradesByDay.value.get(legend.value.start_time) ?? []) : [],
)
const legendHeld = computed(() =>
  heldSignals.value.filter((h) => h.signal_time === legend.value?.start_time),
)
const legendHeldExits = computed(() =>
  heldSignals.value.filter((h) => h.exit?.signal_time === legend.value?.start_time),
)
const mainLegend = computed(() =>
  mainIndicator.value === 'NONE' ? [] : MAIN_LINES[mainIndicator.value],
)
const subLegend = computed(() =>
  subIndicator.value === 'NONE' ? [] : SUB_LINES[subIndicator.value],
)

const toTime = (k: KlineWithIndicators) => (k.start_time / 1000) as UTCTimestamp

// null 转为空白点，线在指标未成形的位置断开
function lineData(key: IndicatorKey | SubKey) {
  return props.klines.map((k) => {
    const v = k[key]
    return v === null ? { time: toTime(k) } : { time: toTime(k), value: v }
  })
}

const lineOptions = {
  lineWidth: 1,
  priceLineVisible: false,
  lastValueVisible: false,
  crosshairMarkerVisible: false,
} as const

function buildMain() {
  const c = chart.value
  if (!c) return
  mainSeries.forEach((s) => c.removeSeries(s))
  mainSeries = []
  if (mainIndicator.value === 'NONE') return
  for (const line of MAIN_LINES[mainIndicator.value]) {
    const s = c.addSeries(LineSeries, { ...lineOptions, color: line.color })
    s.setData(lineData(line.key))
    mainSeries.push(s)
  }
}

function buildSub() {
  const c = chart.value
  if (!c) return
  subSeries.forEach((s) => c.removeSeries(s))
  subSeries = []
  while (c.panes().length > 1) c.removePane(1)
  if (subIndicator.value === 'NONE') return

  if (subIndicator.value === 'MACD') {
    const hist = c.addSeries(HistogramSeries, { ...lineOptions }, 1)
    hist.setData(
      props.klines.map((k) =>
        k.macd === null
          ? { time: toTime(k) }
          : { time: toTime(k), value: k.macd, color: k.macd >= 0 ? UP_COLOR : DOWN_COLOR },
      ),
    )
    subSeries.push(hist)
  }
  for (const line of SUB_LINES[subIndicator.value]) {
    const s = c.addSeries(LineSeries, { ...lineOptions, color: line.color }, 1)
    s.setData(lineData(line.key))
    subSeries.push(s)
  }
  if (subIndicator.value === 'KDJ') {
    // 超买超卖参考线
    for (const price of [80, 20]) {
      subSeries[0]?.createPriceLine({
        price,
        color: 'rgba(138,147,166,0.5)',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: false,
      })
    }
  }
  const panes = c.panes()
  panes[0]?.setStretchFactor(3)
  panes[1]?.setStretchFactor(1)
}

// 标记在决定当天（信号日）的K线上，市价单在这根K线收盘时决定、以收盘价附近的次日开盘价成交
// 买入（开多、平空）：K线下方绿色向上箭头；卖出（平多、开空）：K线上方红色向下箭头
// 开仓附带开仓类型（竖排），再往外一行是当时的市场阶段；平仓附带本笔收益率
// 竖排文字，避免和旁边的标记叠在一起。标记文字不支持换行，但同一天的标记会依次向外叠放，
// 所以一个字一个标记；size 为 0 时只画文字，在K线上方时倒着放
function verticalText(base: SeriesMarker<Time>, text: string | string[]): SeriesMarker<Time>[] {
  const chars = [...text]
  if (base.position === 'aboveBar') chars.reverse()
  return chars.map((c) => ({ ...base, size: 0, text: c }))
}

// 持仓期间的信号没有成交，用灰色圆点，位置与该方向的开仓箭头一致
function heldMarkers(h: HeldSignal): SeriesMarker<Time>[] {
  const base = {
    time: (h.signal_time / 1000) as UTCTimestamp,
    position: h.action === 'buy' ? 'belowBar' : 'aboveBar',
    shape: 'circle',
    color: HELD_COLOR,
  } as const
  const label = entryType(props.entryTypes, h)?.label ?? '信号'
  return [{ ...base, size: 0.6 }, ...verticalText(base, label)]
}

// 跟了这些信号后按规则的卖点：灰色箭头，位置与真正的平仓一致。同一天的合成一个，写笔数
function heldExitMarkers(): SeriesMarker<Time>[] {
  const days = new Map<string, HeldExit[]>()
  for (const { exit } of heldSignals.value) {
    if (!exit) continue
    const key = `${exit.signal_time}-${exit.action}`
    days.set(key, [...(days.get(key) ?? []), exit])
  }
  return [...days.values()].flatMap((exits) => {
    const { action, signal_time } = exits[0]!
    const cover = action === 'cover'
    const base = {
      time: (signal_time / 1000) as UTCTimestamp,
      position: cover ? 'belowBar' : 'aboveBar',
      shape: cover ? 'arrowUp' : 'arrowDown',
      color: HELD_COLOR,
    } as const
    return [{ ...base, size: 0.6 }, ...verticalText(base, heldExitLines(exits))]
  })
}

function renderMarkers() {
  const held = [...heldSignals.value.flatMap(heldMarkers), ...heldExitMarkers()]
  const list = [...(props.trades ?? [])].flatMap<SeriesMarker<Time>>((t) => {
    const time = (t.signal_time / 1000) as UTCTimestamp
    const up = t.action === 'buy' || t.action === 'cover'
    const base = {
      time,
      position: up ? 'belowBar' : 'aboveBar',
      shape: up ? 'arrowUp' : 'arrowDown',
      color: up ? UP_COLOR : DOWN_COLOR,
    } as const
    const name = { buy: '买', sell: '卖', short: '空', cover: '平' }[t.action]
    if (!isEntry(t.action)) {
      return {
        ...base,
        text: t.profit_rate === null ? name : `${name} ${formatPercent(t.profit_rate)}`,
      }
    }
    const type = entryType(props.entryTypes, t)
    const entry = [base, ...verticalText(base, name + (type?.label ?? ''))]
    const tag = buyRegimeTag(t, props.regimes ?? [])
    return tag ? [...entry, { ...base, size: 0, text: tag }] : entry
  })
  markers?.setMarkers([...list, ...held].sort((a, b) => (a.time as number) - (b.time as number)))
}

function render() {
  candleSeries.value?.setData(
    props.klines.map((k) => ({
      time: toTime(k),
      open: k.open_price,
      high: k.high_price,
      low: k.low_price,
      close: k.close_price,
    })),
  )
  volumeSeries.value?.setData(
    props.klines.map((k) => ({
      time: toTime(k),
      value: k.base_volume,
      color: k.close_price >= k.open_price ? `${UP_COLOR}80` : `${DOWN_COLOR}80`,
    })),
  )
  renderMarkers()
  buildMain()
  buildSub()
  // autoSize 的尺寸在下一帧才生效，等布局完成后再铺满
  requestAnimationFrame(() => chart.value?.timeScale().fitContent())
}

function onCrosshairMove(param: MouseEventParams) {
  hovered.value = param.time === undefined ? undefined : byTime.value.get(param.time as number)
}

onMounted(() => {
  if (!container.value) return
  const c = createChart(container.value, {
    autoSize: true,
    layout: {
      background: { type: ColorType.Solid, color: 'transparent' },
      textColor: '#8a93a6',
      attributionLogo: false,
      panes: { separatorColor: 'rgba(138,147,166,0.25)' },
    },
    grid: {
      vertLines: { color: 'rgba(138,147,166,0.12)' },
      horzLines: { color: 'rgba(138,147,166,0.12)' },
    },
    rightPriceScale: { borderVisible: false },
    timeScale: { borderVisible: false },
    localization: { dateFormat: 'yyyy-MM-dd' },
  })
  candleSeries.value = c.addSeries(CandlestickSeries, {
    upColor: UP_COLOR,
    downColor: DOWN_COLOR,
    borderVisible: false,
    wickUpColor: UP_COLOR,
    wickDownColor: DOWN_COLOR,
  })
  candleSeries.value.priceScale().applyOptions({ scaleMargins: { top: 0.12, bottom: 0.25 } })
  markers = createSeriesMarkers(candleSeries.value, [], { zOrder: 'top' })

  volumeSeries.value = c.addSeries(HistogramSeries, {
    priceScaleId: 'volume',
    priceFormat: { type: 'volume' },
    lastValueVisible: false,
    priceLineVisible: false,
  })
  c.priceScale('volume').applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } })

  c.subscribeCrosshairMove(onCrosshairMove)
  chart.value = c
  render()
})

onBeforeUnmount(() => {
  chart.value?.unsubscribeCrosshairMove(onCrosshairMove)
  chart.value?.remove()
  chart.value = undefined
})

/** 定位到某一天（毫秒时间戳）：居中显示前后若干根K线并显示该日图例 */
function focusTime(time: number) {
  const c = chart.value
  const idx = props.klines.findIndex((k) => k.start_time === time)
  const k = props.klines[idx]
  if (!c || !k || !candleSeries.value) return
  const half = 30
  c.timeScale().setVisibleLogicalRange({ from: idx - half, to: idx + half })
  hovered.value = k
  // 可见范围在下一帧才生效，提前定位十字线会按旧坐标落到别的K线上
  requestAnimationFrame(() => {
    if (chart.value !== c || !candleSeries.value) return
    c.setCrosshairPosition(k.close_price, toTime(k), candleSeries.value)
    hovered.value = k
  })
}

defineExpose({ focusTime })

watch(() => props.klines, render)
watch([() => props.trades, () => props.regimes, () => props.entryTypes], renderMarkers)
watch(heldSignals, renderMarkers)
watch(showHeld, (v) => localStorage.setItem(HELD_KEY, v ? '1' : '0'))
watch(mainIndicator, buildMain)
watch(subIndicator, buildSub)
</script>

<template>
  <div class="chart-wrap">
    <div class="switches">
      <div class="switch" role="group" aria-label="主图指标">
        <span class="switch-label">主图</span>
        <button
          v-for="o in mainOptions"
          :key="o.value"
          type="button"
          :class="{ active: mainIndicator === o.value }"
          @click="mainIndicator = o.value"
        >
          {{ o.label }}
        </button>
      </div>
      <div class="switch" role="group" aria-label="副图指标">
        <span class="switch-label">副图</span>
        <button
          v-for="o in subOptions"
          :key="o.value"
          type="button"
          :class="{ active: subIndicator === o.value }"
          @click="subIndicator = o.value"
        >
          {{ o.label }}
        </button>
      </div>
      <label
        v-if="props.heldSignals"
        class="switch held-switch"
        title="手里有单子时又新出现的开仓信号，当时没有买卖，不算进收益；连续多天的只标第一天。灰色箭头是假如当时跟了，按规则该卖的那天"
      >
        <input v-model="showHeld" type="checkbox" />
        <span class="dot"></span>持仓时的新信号和卖点（{{ props.heldSignals.length }} 次，不算收益）
      </label>
    </div>

    <div class="chart-body">
      <div v-if="legend" class="legend">
        <div class="legend-row">
          <span class="date">{{ toUtcDate(legend.start_time) }}</span>
          <span
            >开 <b>{{ formatPrice(legend.open_price) }}</b></span
          >
          <span
            >高 <b>{{ formatPrice(legend.high_price) }}</b></span
          >
          <span
            >低 <b>{{ formatPrice(legend.low_price) }}</b></span
          >
          <span>
            收
            <b :class="legend.close_price >= legend.open_price ? 'up' : 'down'">
              {{ formatPrice(legend.close_price) }}
            </b>
          </span>
          <span :class="legend.close_price >= legend.open_price ? 'up' : 'down'">
            {{ formatPercent(legend.close_price / legend.open_price - 1) }}
          </span>
          <span
            >量 <b>{{ formatCompact(legend.base_volume) }}</b></span
          >
        </div>
        <div v-if="mainLegend.length" class="legend-row">
          <span class="name">{{ mainIndicator === 'BOLL' ? 'BOLL(20,2)' : 'MA' }}</span>
          <span v-for="l in mainLegend" :key="l.key" :style="{ color: l.color }">
            {{ l.label }} {{ formatIndicator(legend[l.key]) }}
          </span>
        </div>
        <div v-if="subLegend.length" class="legend-row">
          <span class="name">{{ subIndicator === 'MACD' ? 'MACD(12,26,9)' : 'KDJ(9,3,3)' }}</span>
          <span v-for="l in subLegend" :key="l.key" :style="{ color: l.color }">
            {{ l.label }} {{ formatIndicator(legend[l.key]) }}
          </span>
          <span v-if="subIndicator === 'MACD'" :class="(legend.macd ?? 0) >= 0 ? 'up' : 'down'">
            MACD {{ formatIndicator(legend.macd) }}
          </span>
        </div>
        <div v-if="props.trades" class="details">
          <div
            v-for="t in legendTrades"
            :key="`${t.time}-${t.action}`"
            class="legend-row trade-row"
          >
            <span class="tag" :class="t.action">
              {{ ACTION_LABELS[t.action] }}
            </span>
            <span
              >{{ toUtcDate(t.time) }} 成交 @ <b>{{ formatPrice(t.price) }}</b></span
            >
            <span v-if="t.profit_rate !== null" :class="t.profit_rate >= 0 ? 'up' : 'down'">
              {{ formatPercent(t.profit_rate) }}
            </span>
            <span v-if="entryType(entryTypes, t)" class="reason">
              <b>{{ entryType(entryTypes, t)!.label }}</b
              >：{{ entryType(entryTypes, t)!.why }}
            </span>
            <span class="reason">{{ splitReason(t.reason).text }}</span>
            <span v-if="splitReason(t.reason).tip" class="reason-tip">{{
              splitReason(t.reason).tip
            }}</span>
            <template v-if="t.plan">
              <span v-for="line in t.plan.lines" :key="line" class="reason">{{ line }}</span>
            </template>
          </div>
          <div
            v-for="h in legendHeld"
            :key="`${h.action}-${h.reason_code}`"
            class="legend-row trade-row"
          >
            <span class="tag held">持仓中又出现{{ h.action === 'buy' ? '做多' : '做空' }}信号</span>
            <span>没有成交，不算收益</span>
            <span v-if="h.days > 1">连续 {{ h.days }} 天</span>
            <span v-if="entryType(entryTypes, h)" class="reason">
              <b>{{ entryType(entryTypes, h)!.label }}</b>
            </span>
            <span class="reason">{{ splitReason(h.reason).text }}</span>
            <template v-if="h.plan">
              <span v-for="line in h.plan.lines" :key="line" class="reason">{{ line }}</span>
            </template>
            <span class="reason">{{ heldOutcomeText(h) }}</span>
          </div>
          <div
            v-for="h in legendHeldExits"
            :key="`exit-${h.signal_time}-${h.reason_code}`"
            class="legend-row trade-row"
          >
            <span class="tag held">{{ ACTION_LABELS[h.exit!.action] }}（没有成交）</span>
            <span>
              {{ toUtcDate(h.signal_time) }} 的{{
                entryType(entryTypes, h)?.label ?? '信号'
              }}如果跟了
            </span>
            <span
              v-if="h.exit!.profit_rate !== null"
              :class="h.exit!.profit_rate >= 0 ? 'up' : 'down'"
            >
              {{ formatPercent(h.exit!.profit_rate) }}
            </span>
            <span class="reason">{{ splitReason(h.exit!.reason).text }}</span>
          </div>
          <span v-if="!legendTrades.length && !legendHeld.length && !legendHeldExits.length">
            鼠标移到有标记的那天，这里显示买卖原因
          </span>
        </div>
      </div>
      <div ref="container" class="chart" :class="{ 'with-sub': subIndicator !== 'NONE' }"></div>
    </div>
  </div>
</template>

<style scoped>
.chart-wrap {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.switches {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 20px;
  padding: 2px 4px 0;
}
.switch {
  display: flex;
  align-items: center;
  gap: 2px;
  font-size: 12px;
}
.switch-label {
  margin-right: 6px;
  color: var(--text-muted);
}
.switch button {
  padding: 3px 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  cursor: pointer;
}
.switch button:hover {
  color: var(--text);
}
.switch button.active {
  background: var(--hover);
  color: var(--accent);
  font-weight: 600;
}
.held-switch {
  gap: 6px;
  color: var(--text-muted);
  cursor: pointer;
}
.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #8a93a6;
}
.tag.held {
  color: var(--text-muted);
  background: color-mix(in srgb, var(--text-muted) 16%, transparent);
}
.chart {
  height: 460px;
}
.chart.with-sub {
  height: 600px;
}
.legend {
  padding: 0 4px 6px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 12px;
  color: var(--text-muted);
}
/* 预留够放一笔买卖说明的高度，鼠标移动时图不会上下跳 */
.details {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-height: 116px;
}
.legend-row {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 12px;
  font-variant-numeric: tabular-nums;
}
.legend b {
  color: var(--text);
  font-weight: 500;
}
.legend .date,
.legend .name {
  color: var(--text);
}
.up,
.legend b.up {
  color: var(--up);
}
.down,
.legend b.down {
  color: var(--down);
}
.trade-row {
  align-items: center;
}
.reason-tip {
  font-weight: 600;
  color: color-mix(in srgb, #f59e0b 75%, var(--text));
}
.trade-row .reason {
  color: var(--text);
}
.tag {
  padding: 0 6px;
  border-radius: 3px;
  font-weight: 600;
}
.tag.buy,
.tag.cover {
  color: var(--up);
  background: color-mix(in srgb, var(--up) 16%, transparent);
}
.tag.sell,
.tag.short {
  color: var(--down);
  background: color-mix(in srgb, var(--down) 16%, transparent);
}
@media (max-width: 640px) {
  .chart {
    height: 380px;
  }
  .chart.with-sub {
    height: 500px;
  }
}
</style>

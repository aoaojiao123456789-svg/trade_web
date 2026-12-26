<script setup lang="ts">
import { computed, onMounted, ref, useTemplateRef } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import RangeToolbar from '@/components/RangeToolbar.vue'
import KlineChart from '@/components/KlineChart.vue'
import {
  ACTION_LABELS,
  entryType,
  fetchBacktest,
  fetchStrategies,
  isEntry,
  reasonLabel,
  type BacktestResult,
  type Direction,
  type RegimeFilter,
  REGIME_FILTER_LABELS,
  type StrategyInfo,
} from '@/api/strategy'
import { fetchDailyKlineIndicators, type KlineWithIndicators } from '@/api/kline'
import { buildBacktestReport, exportReportJson } from '@/utils/backtestReport'
import { formatPercent, formatPrice, toUtcDate, utcDateToMs } from '@/utils/format'

const route = useRoute()
const router = useRouter()
const toolbar = useTemplateRef('toolbar')
const chartPanel = useTemplateRef('chartPanel')
const chart = useTemplateRef('chart')
const symbol = ref('BTCUSDT')
const startDate = ref('')
const endDate = ref('')
const capital = ref(10000)
// 单边手续费率（百分比），币安现货普通用户 0.1%，BNB 抵扣后 0.075%
const feePercent = ref(0.1)
// 止损比例（百分比），0 为不止损
const stopPercent = ref(10)
// 做空资金费率（百分比，每 8 小时）：正数空单收钱，负数付钱。空单做永续、多单做现货，所以只算空单
const fundingPercent = ref(0.01)
// 借币年利率（百分比），用现货杠杆借币做空时才有；0 为不计
const shortRatePercent = ref(0)

// 多空筛选（记录在地址栏 ?direction=）。只看一个方向时后端只按该方向重新回测，收益率、胜率都只算这个方向
const DIRECTIONS: { value: Direction; label: string }[] = [
  { value: 'both', label: '多空都看' },
  { value: 'long', label: '只看多单' },
  { value: 'short', label: '只看空单' },
]
const wantedDirection = ref<Direction>(
  DIRECTIONS.find((d) => d.value === route.query.direction)?.value ?? 'both',
)

// 策略列表与当前策略（记录在地址栏 ?strategy=，刷新后保持）
const strategies = ref<StrategyInfo[]>([])
const strategyId = ref('')
const strategyInfo = computed(() => strategies.value.find((s) => s.id === strategyId.value))
// 只支持一个方向的策略（如牛市策略只做多）固定用该方向，切回其他策略时恢复用户的选择
const supportsDirection = (d: Direction) => {
  const supported = strategyInfo.value?.directions ?? []
  return d === 'both' ? supported.length > 1 : supported.includes(d)
}
const direction = computed<Direction>(() =>
  supportsDirection(wantedDirection.value)
    ? wantedDirection.value
    : (strategyInfo.value?.directions[0] ?? 'both'),
)
// 阶段筛选（记录在地址栏 ?regime=）。后端只在该阶段开仓并重新回测；开仓后仍按原规则平仓，可能拿到其他阶段
const REGIMES = Object.entries(REGIME_FILTER_LABELS) as [RegimeFilter, string][]
const wantedRegime = ref<RegimeFilter>(
  REGIMES.find(([value]) => value === route.query.regime)?.[0] ?? 'all',
)
// 牛市阶段只做多、熊市阶段只做空，方向相反时没有交易
const conflicts = (r: RegimeFilter, d: Direction) =>
  (r === 'bull' && d === 'short') || (r === 'bear' && d === 'long')
const supportsRegime = (r: RegimeFilter) =>
  r === 'all' || (strategyInfo.value?.market === 'auto' && !conflicts(r, direction.value))
const regime = computed<RegimeFilter>(() =>
  supportsRegime(wantedRegime.value) ? wantedRegime.value : 'all',
)
// 当前策略各开关的取值
const options = ref<Record<string, boolean>>({})

const result = ref<BacktestResult>()
// 与回测同区间的日K线及指标，用于K线图展示和导出
const klines = ref<KlineWithIndicators[]>([])
const loading = ref(false)
const error = ref('')
let controller: AbortController | undefined

const exporting = ref<'' | 'json' | 'excel'>('')
const exportError = ref('')

const summary = computed(() => result.value?.summary)
const rules = computed(() => result.value?.rules ?? null)
const pendings = computed(() => result.value?.pending_signals ?? [])
const trades = computed(() => result.value?.trades ?? [])
const regimes = computed(() => result.value?.regimes ?? [])
const currentRegime = computed(() => regimes.value[regimes.value.length - 1])
// 各阶段合计天数，数据不足的预热期不统计
const regimeTotals = computed(() => {
  const totals = new Map<string, { regime: string; label: string; days: number }>()
  for (const s of regimes.value) {
    if (s.regime === 'unknown') continue
    const t = totals.get(s.regime) ?? { regime: s.regime, label: s.label, days: 0 }
    t.days += s.days
    totals.set(s.regime, t)
  }
  return [...totals.values()]
})
// 多单、空单各自的平仓笔数和盈利笔数
const sideStats = computed(() =>
  (
    [
      ['多单', 'sell'],
      ['空单', 'cover'],
    ] as const
  )
    .map(([label, action]) => {
      const closed = trades.value.filter((t) => t.action === action)
      return { label, count: closed.length, wins: closed.filter((t) => t.profit! > 0).length }
    })
    .filter((s) => s.count > 0),
)
// 最后一笔是开仓说明区间结束时仍持仓
const openTradeIndex = computed(() => (summary.value?.holding ? trades.value.length - 1 : -1))

const signClass = (v: number | null | undefined) =>
  v === null || v === undefined || v === 0 ? '' : v > 0 ? 'up' : 'down'
const formatMoney = (v: number) => (v > 0 ? '+' : '') + formatPrice(v)

function resetOptions() {
  options.value = Object.fromEntries(
    (strategyInfo.value?.options ?? []).map((o) => [o.key, o.default]),
  )
}

function selectStrategy(id: string) {
  if (id === strategyId.value) return
  strategyId.value = id
  resetOptions()
  router.replace({ query: { ...route.query, strategy: id } })
  load()
}

function selectDirection(d: Direction) {
  if (d === direction.value) return
  wantedDirection.value = d
  router.replace({ query: { ...route.query, direction: d } })
  load()
}

function selectRegime(r: RegimeFilter) {
  if (r === regime.value) return
  wantedRegime.value = r
  router.replace({ query: { ...route.query, regime: r } })
  load()
}

async function load() {
  if (!strategyId.value) return
  if (startDate.value && endDate.value && startDate.value > endDate.value) {
    error.value = '开始日期不能晚于结束日期'
    return
  }
  if (!(capital.value > 0)) {
    error.value = '初始资金必须大于 0'
    return
  }
  if (!(feePercent.value >= 0 && feePercent.value <= 1)) {
    error.value = '手续费率需在 0% 到 1% 之间'
    return
  }
  if (!(Math.abs(fundingPercent.value) <= 1) || (fundingPercent.value as unknown) === '') {
    error.value = '资金费率需在 -1% 到 1% 之间，正数空单收钱，负数付钱'
    return
  }
  if (!(shortRatePercent.value >= 0 && shortRatePercent.value <= 100)) {
    error.value = '借币年利率需在 0% 到 100% 之间，0 为不计利息'
    return
  }
  if (!(stopPercent.value >= 0 && stopPercent.value <= 50)) {
    error.value = '止损需在 0% 到 50% 之间，0 为不止损'
    return
  }
  controller?.abort()
  const current = new AbortController()
  controller = current
  loading.value = true
  error.value = ''
  try {
    const query = {
      symbol: symbol.value.trim().toUpperCase() || 'BTCUSDT',
      startTime: startDate.value ? utcDateToMs(startDate.value) : undefined,
      endTime: endDate.value ? utcDateToMs(endDate.value) : undefined,
    }
    const [r, k] = await Promise.all([
      fetchBacktest(
        {
          ...query,
          capital: capital.value,
          feeRate: feePercent.value / 100,
          stopLoss: stopPercent.value / 100,
          fundingRate: fundingPercent.value / 100,
          shortRate: shortRatePercent.value / 100,
          direction: direction.value,
          regime: regime.value,
          strategyId: strategyId.value,
          options: Object.keys(options.value).filter((k) => options.value[k]),
        },
        current.signal,
      ),
      fetchDailyKlineIndicators(query, current.signal),
    ])
    result.value = r
    klines.value = k
  } catch (e) {
    if ((e as Error).name === 'AbortError') return
    error.value = (e as Error).message || '回测失败'
    result.value = undefined
    klines.value = []
  } finally {
    if (controller === current) loading.value = false
  }
}

// 点击操作记录或市场阶段，K线图定位到那一天；操作记录定位到决定当天（信号日），买卖标记在这根K线上
function focusTrade(time: number) {
  // 先滚动再定位，避免滚动时图表从鼠标下方划过触发悬停覆盖定位结果
  chartPanel.value?.scrollIntoView({ block: 'center' })
  setTimeout(() => chart.value?.focusTime(time), 50)
}

// 导出时附带同区间的日K线指标，便于分析每笔交易前后的指标状态
async function exportReport(format: 'json' | 'excel') {
  const r = result.value
  if (!r || exporting.value) return
  exporting.value = format
  exportError.value = ''
  try {
    const report = buildBacktestReport(r, klines.value)
    if (format === 'json') {
      exportReportJson(report)
    } else {
      const { exportReportExcel } = await import('@/utils/backtestExcel')
      await exportReportExcel(report)
    }
  } catch (e) {
    exportError.value = `导出失败：${(e as Error).message || e}`
  } finally {
    exporting.value = ''
  }
}

onMounted(async () => {
  try {
    strategies.value = await fetchStrategies()
  } catch (e) {
    error.value = `加载策略列表失败：${(e as Error).message || e}`
    return
  }
  const wanted = String(route.query.strategy ?? '')
  strategyId.value = strategies.value.some((s) => s.id === wanted)
    ? wanted
    : (strategies.value[0]?.id ?? '')
  resetOptions()
  toolbar.value?.applyPreset(0)
})
</script>

<template>
  <section class="page">
    <!-- 只有一个策略时不用切换 -->
    <div v-if="strategies.length > 1" class="strategy-tabs" role="tablist" aria-label="切换策略">
      <button
        v-for="st in strategies"
        :key="st.id"
        type="button"
        role="tab"
        class="strategy-tab"
        :class="[st.market, { active: st.id === strategyId }]"
        :aria-selected="st.id === strategyId"
        :title="st.description"
        @click="selectStrategy(st.id)"
      >
        <span class="market">{{ st.market_label }}策略</span>
        <span class="name">{{ st.name }}</span>
      </button>
    </div>

    <RangeToolbar
      ref="toolbar"
      v-model:symbol="symbol"
      v-model:start-date="startDate"
      v-model:end-date="endDate"
      :loading="loading"
      @search="load"
    >
      <div class="field">
        <label for="capital">初始资金 (USDT)</label>
        <input
          id="capital"
          v-model.number="capital"
          class="input capital"
          type="number"
          min="1"
          step="1000"
          @change="load"
        />
      </div>
      <div class="field">
        <label for="fee">手续费率 (%/边)</label>
        <input
          id="fee"
          v-model.number="feePercent"
          class="input fee"
          type="number"
          min="0"
          max="1"
          step="0.025"
          @change="load"
        />
      </div>
      <div class="field">
        <label for="funding-rate">做空资金费率 (%/8小时)</label>
        <input
          id="funding-rate"
          v-model.number="fundingPercent"
          class="input fee"
          type="number"
          min="-1"
          max="1"
          step="0.01"
          title="永续空单每 8 小时结算一次：正数空单收钱，负数空单付钱；0.01 即万分之一"
          :disabled="direction === 'long'"
          @change="load"
        />
      </div>
      <div class="field">
        <label for="short-rate">借币年利率 (%)</label>
        <input
          id="short-rate"
          v-model.number="shortRatePercent"
          class="input fee"
          type="number"
          min="0"
          max="100"
          step="1"
          title="用现货杠杆借币做空才有的利息，做永续填 0；按持仓市值每天计算，平仓时扣除；0 为不计"
          :disabled="direction === 'long'"
          @change="load"
        />
      </div>
      <div class="field">
        <label for="stop">止损 (%)，0 为不止损</label>
        <input
          id="stop"
          v-model.number="stopPercent"
          class="input fee"
          type="number"
          min="0"
          max="50"
          step="1"
          title="多单跌、空单涨超过这个幅度时盘中平仓"
          @change="load"
        />
      </div>
      <div class="field">
        <span class="field-label">多空筛选</span>
        <div class="directions" role="group" aria-label="多空筛选">
          <button
            v-for="d in DIRECTIONS"
            :key="d.value"
            type="button"
            class="btn"
            :class="{ active: d.value === direction }"
            :aria-pressed="d.value === direction"
            :disabled="!supportsDirection(d.value) || conflicts(regime, d.value)"
            :title="
              !supportsDirection(d.value)
                ? '当前策略不支持'
                : conflicts(regime, d.value)
                  ? '牛市阶段只做多，熊市阶段只做空'
                  : '按所选方向重新回测，收益率和胜率只算这个方向'
            "
            @click="selectDirection(d.value)"
          >
            {{ d.label }}
          </button>
        </div>
      </div>
      <div v-if="strategyInfo?.market === 'auto'" class="field">
        <span class="field-label">市场阶段</span>
        <div class="directions" role="group" aria-label="市场阶段">
          <button
            v-for="[value, label] in REGIMES"
            :key="value"
            type="button"
            class="btn"
            :class="{ active: value === regime }"
            :aria-pressed="value === regime"
            :disabled="!supportsRegime(value)"
            :title="
              supportsRegime(value)
                ? '只在该阶段开仓并重新回测，收益率和胜率只算这些单子；平仓规则不变'
                : '牛市阶段只做多，熊市阶段只做空'
            "
            @click="selectRegime(value)"
          >
            {{ label }}
          </button>
        </div>
      </div>
      <div
        v-for="o in strategyInfo?.options ?? []"
        :key="o.key"
        class="field"
        :title="o.description"
      >
        <label :for="`opt-${o.key}`">策略开关</label>
        <label class="check-box">
          <input :id="`opt-${o.key}`" v-model="options[o.key]" type="checkbox" @change="load" />
          {{ o.label }}
        </label>
      </div>
    </RangeToolbar>

    <div v-if="result && rules" class="panel strategy">
      <div class="strategy-head">
        <div class="strategy-name">
          <span class="market-tag" :class="result.market">{{ result.market_label }}</span>
          {{ result.strategy }}
          <span v-if="strategyInfo?.source" class="muted source"
            >来源：{{ strategyInfo.source }}</span
          >
        </div>
        <div class="export">
          <button
            type="button"
            class="btn"
            :disabled="!!exporting"
            title="包含策略规则、汇总、每笔交易的指标快照和每日行情指标，适合交给 AI 分析"
            @click="exportReport('json')"
          >
            {{ exporting === 'json' ? '导出中…' : '导出 JSON' }}
          </button>
          <button
            type="button"
            class="btn"
            :disabled="!!exporting"
            title="包含概要、交易明细、操作记录、每日行情指标四个工作表"
            @click="exportReport('excel')"
          >
            {{ exporting === 'excel' ? '导出中…' : '导出 Excel' }}
          </button>
        </div>
      </div>
      <ul>
        <li><b>指标</b>：{{ rules.indicators }}</li>
        <template v-if="rules.buy && result.direction !== 'short'">
          <li><b>买入</b>：{{ rules.buy }}</li>
          <li><b>卖出</b>：{{ rules.sell }}</li>
        </template>
        <template v-if="rules.short && result.direction !== 'long'">
          <li><b>开空</b>：{{ rules.short }}</li>
          <li><b>平空</b>：{{ rules.cover }}</li>
        </template>
        <li v-if="rules.stop_loss"><b>止损</b>：{{ rules.stop_loss }}</li>
        <li>{{ rules.execution }}</li>
      </ul>
      <details v-if="result.notes.length" class="notes">
        <summary>复刻说明</summary>
        <ul>
          <li v-for="n in result.notes" :key="n">{{ n }}</li>
        </ul>
      </details>
      <p v-if="exportError" class="error-text export-error">{{ exportError }}</p>
    </div>

    <div
      v-for="pending in pendings"
      :key="pending.action"
      class="panel pending"
      :class="pending.action"
    >
      <span class="tag" :class="pending.action"> 待{{ ACTION_LABELS[pending.action] }} </span>
      <span>
        {{ toUtcDate(pending.signal_time) }} 收盘出现「{{
          reasonLabel(result!.reason_labels, pending.reason_code)
        }}」信号，按策略应在下一交易日开盘{{ ACTION_LABELS[pending.action] }}：
      </span>
      <span v-if="entryType(result!.entry_types, pending)">
        <span class="entry-type">{{ entryType(result!.entry_types, pending)!.label }}</span>
        {{ entryType(result!.entry_types, pending)!.why }}
      </span>
      <span class="muted">{{ pending.reason }}</span>
    </div>

    <div v-if="summary" class="stats">
      <div class="stat">
        <span class="label">总收益率（已平仓）</span>
        <span class="value" :class="signClass(summary.total_return_rate)">
          {{ formatPercent(summary.total_return_rate) }}
        </span>
        <span class="sub">收益 {{ formatMoney(summary.total_profit) }}（已扣手续费）</span>
      </div>
      <div class="stat">
        <span class="label">胜率</span>
        <span class="value">
          {{ summary.trade_count ? formatPercent(summary.win_rate).replace('+', '') : '-' }}
        </span>
        <span class="sub">盈利 {{ summary.win_count }} / 平仓 {{ summary.trade_count }} 笔</span>
        <span v-if="sideStats.length > 1" class="sub">
          <template v-for="(s, i) in sideStats" :key="s.label"
            >{{ i ? '，' : '' }}{{ s.label }} {{ s.wins }} / {{ s.count }}</template
          >
        </span>
      </div>
      <div class="stat">
        <span class="label">累计手续费</span>
        <span class="value">{{ formatPrice(summary.total_fee) }}</span>
        <span class="sub">
          费率 {{ (summary.fee_rate * 100).toFixed(3).replace(/\.?0+$/, '') }}% / 边，占初始资金
          {{ formatPercent(summary.total_fee / summary.initial_capital).replace('+', '') }}
        </span>
        <span v-if="summary.total_funding !== 0" class="sub">
          空单{{ summary.total_funding > 0 ? '收到' : '付出' }}资金费
          {{ formatPrice(Math.abs(summary.total_funding)) }}
        </span>
        <span v-if="summary.total_interest > 0" class="sub">
          另付借币利息 {{ formatPrice(summary.total_interest) }}（年利率
          {{ +(summary.short_rate * 100).toFixed(3) }}%）
        </span>
      </div>
      <div class="stat">
        <span class="label">期末权益（含持仓）</span>
        <span class="value">{{ formatPrice(summary.equity) }}</span>
        <span class="sub" :class="signClass(summary.equity_return_rate)">
          {{ formatPercent(summary.equity_return_rate) }}
        </span>
      </div>
      <div class="stat">
        <span class="label">当前持仓</span>
        <span class="value">{{
          !summary.holding
            ? '空仓'
            : trades[openTradeIndex]?.action === 'short'
              ? '持有空单'
              : '持有多单'
        }}</span>
        <span v-if="summary.holding" class="sub" :class="signClass(summary.floating_profit)">
          浮动 {{ formatMoney(summary.floating_profit) }} ({{
            formatPercent(summary.floating_profit_rate)
          }})
        </span>
      </div>
    </div>

    <div v-if="klines.length" ref="chartPanel" class="panel chart-panel">
      <KlineChart
        ref="chart"
        :klines="klines"
        :trades="trades"
        :regimes="regimes"
        :entry-types="result?.entry_types"
      />
    </div>

    <div v-if="currentRegime" class="panel regimes">
      <div class="regime-head">
        <span>
          区间末市场阶段
          <span class="market-tag current" :class="currentRegime.regime">{{
            currentRegime.label
          }}</span>
          <span class="muted">{{ toUtcDate(currentRegime.start_time) }} 起</span>
        </span>
        <span class="regime-totals">
          <span v-for="t in regimeTotals" :key="t.regime">
            <span class="dot" :class="t.regime"></span>{{ t.label }} {{ t.days }} 天
          </span>
        </span>
      </div>
      <div class="regime-strip" role="list" aria-label="市场阶段时间线">
        <button
          v-for="s in regimes"
          :key="s.start_time"
          type="button"
          role="listitem"
          class="regime-segment"
          :class="s.regime"
          :style="{ flexGrow: s.days }"
          :title="`${s.label}：${toUtcDate(s.start_time)} ~ ${toUtcDate(s.end_time)}，${s.days} 天，涨跌 ${formatPercent(s.change_rate)}`"
          @click="focusTrade(s.start_time)"
        ></button>
      </div>
    </div>

    <div class="panel table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th title="收盘时决定买卖的那天，K线图上的买卖标记在这一天">决定日 (UTC)</th>
            <th title="市价单在决定日的次日开盘成交，价格与决定日收盘价几乎相同">成交日</th>
            <th class="center">操作</th>
            <th>成交价</th>
            <th>数量</th>
            <th>金额</th>
            <th>手续费</th>
            <th>收益</th>
            <th>收益率</th>
            <th class="reason">原因</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="(t, i) in trades"
            :key="`${t.time}-${t.action}`"
            class="trade-row"
            :class="{ entry: isEntry(t.action) }"
            title="点击在K线图上定位"
            @click="focusTrade(t.signal_time)"
          >
            <td>{{ toUtcDate(t.signal_time) }}</td>
            <td class="muted">{{ toUtcDate(t.time).slice(5) }}</td>
            <td class="center">
              <span class="tag" :class="t.action">{{ ACTION_LABELS[t.action] }}</span>
            </td>
            <td>{{ formatPrice(t.price) }}</td>
            <td>{{ t.quantity.toFixed(6) }}</td>
            <td>{{ formatPrice(t.amount) }}</td>
            <td class="muted">
              {{ formatPrice(t.fee) }}
              <div v-if="t.funding" class="interest">
                {{ t.funding > 0 ? '收' : '付' }}资金费 {{ formatPrice(Math.abs(t.funding)) }}
              </div>
              <div v-if="t.interest > 0" class="interest">利息 {{ formatPrice(t.interest) }}</div>
            </td>
            <td :class="signClass(t.profit)">
              <template v-if="t.profit !== null">{{ formatMoney(t.profit) }}</template>
              <span v-else-if="i === openTradeIndex" class="muted">持仓中</span>
              <span v-else class="muted">-</span>
            </td>
            <td :class="signClass(t.profit_rate)">
              {{ t.profit_rate !== null ? formatPercent(t.profit_rate) : '' }}
            </td>
            <td class="reason">
              <div v-if="entryType(result?.entry_types, t)" class="why">
                <span class="entry-type">{{ entryType(result?.entry_types, t)!.label }}</span>
                {{ entryType(result?.entry_types, t)!.why }}
              </div>
              {{ t.reason }}
            </td>
          </tr>
          <tr v-if="!loading && !error && trades.length === 0">
            <td colspan="10" class="empty">该时间段内没有触发买卖信号</td>
          </tr>
          <tr v-if="error">
            <td colspan="10" class="empty error-text">{{ error }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
.strategy-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.strategy-tab {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  min-width: 180px;
  padding: 8px 14px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.strategy-tab .market {
  font-size: 12px;
  color: var(--text-muted);
}
.strategy-tab .name {
  font-weight: 600;
}
.strategy-tab:hover {
  border-color: var(--accent);
}
.strategy-tab.active {
  border-color: var(--accent);
  box-shadow: inset 0 0 0 1px var(--accent);
}
.strategy-tab.active .market {
  color: var(--accent);
}
.market-tag {
  display: inline-block;
  margin-right: 6px;
  padding: 0 6px;
  border-radius: 4px;
  font-size: 12px;
  font-weight: 600;
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 14%, transparent);
}
.market-tag.bull {
  color: var(--up);
  background: color-mix(in srgb, var(--up) 14%, transparent);
}
.market-tag.bear {
  color: var(--down);
  background: color-mix(in srgb, var(--down) 14%, transparent);
}
.market-tag.current {
  margin-left: 6px;
}
.regimes {
  padding: 12px 16px;
  font-size: 13px;
}
.regime-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 16px;
  margin-bottom: 10px;
}
.regime-totals {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
  color: var(--text-muted);
}
.dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  margin-right: 5px;
  border-radius: 50%;
}
.regime-strip {
  display: flex;
  gap: 1px;
  height: 18px;
}
.regime-segment {
  flex: 1 1 0;
  min-width: 0;
  padding: 0;
  border: 0;
  cursor: pointer;
}
.regime-segment:hover {
  opacity: 0.7;
}
.bull.dot,
.bull.regime-segment {
  background: var(--up);
}
.bear.dot,
.bear.regime-segment {
  background: var(--down);
}
.range.dot,
.range.regime-segment {
  background: var(--accent);
}
.unknown.regime-segment {
  background: var(--border);
}
.source {
  margin-left: 8px;
  font-size: 12px;
  font-weight: normal;
}
.notes {
  margin-top: 6px;
  color: var(--text-muted);
}
.notes summary {
  cursor: pointer;
}
.chart-panel {
  padding: 8px;
}
.trade-row {
  cursor: pointer;
}
.input.capital {
  width: 140px;
}
.field-label {
  font-size: 12px;
  color: var(--text-muted);
}
.directions {
  display: flex;
  gap: 4px;
}
.directions .btn {
  height: 34px;
}
.directions .btn.active {
  border-color: var(--accent);
  background: var(--accent);
  color: #fff;
}
.input.fee {
  width: 110px;
}
.check-box {
  font-size: 13px;
  color: var(--text);
  display: flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  cursor: pointer;
}
.pending {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  padding: 10px 16px;
  font-size: 13px;
}
.pending.buy,
.pending.cover {
  border-color: color-mix(in srgb, var(--up) 50%, var(--border));
}
.pending.sell,
.pending.short {
  border-color: color-mix(in srgb, var(--down) 50%, var(--border));
}
.strategy {
  padding: 12px 16px;
  font-size: 13px;
}
.strategy-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}
.strategy-name {
  font-weight: 600;
}
.export {
  display: flex;
  gap: 8px;
}
.export-error {
  margin: 8px 0 0;
}
.strategy ul {
  margin: 0;
  padding-left: 18px;
  color: var(--text-muted);
  line-height: 1.8;
}
.strategy b {
  color: var(--text);
  font-weight: 500;
}
.data-table .center {
  text-align: center;
}
.data-table .reason {
  text-align: left;
  white-space: normal;
  min-width: 260px;
  color: var(--text-muted);
}
.interest {
  font-size: 12px;
}
.reason .why {
  margin-bottom: 2px;
  color: var(--text);
}
.entry-type {
  display: inline-block;
  margin-right: 4px;
  padding: 0 6px;
  border-radius: 4px;
  font-size: 12px;
  font-weight: 600;
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 14%, transparent);
}
.tag {
  display: inline-block;
  padding: 1px 8px;
  border-radius: 4px;
  font-size: 12px;
  font-weight: 600;
}
.tag.buy,
.tag.cover {
  color: var(--up);
  background: color-mix(in srgb, var(--up) 14%, transparent);
}
.tag.sell,
.tag.short {
  color: var(--down);
  background: color-mix(in srgb, var(--down) 14%, transparent);
}
.muted {
  color: var(--text-muted);
}
.data-table .empty {
  padding: 32px 12px;
  text-align: center;
  color: var(--text-muted);
}
.data-table .empty.error-text {
  color: var(--down);
}
</style>

<script setup lang="ts">
import { computed, onMounted, ref, useTemplateRef } from 'vue'
import KlineChart from '@/components/KlineChart.vue'
import RangeToolbar from '@/components/RangeToolbar.vue'
import { fetchDailyKlineIndicators, type KlineWithIndicators } from '@/api/kline'
import { formatCompact, formatPercent, formatPrice, toUtcDate, utcDateToMs } from '@/utils/format'
import { buildKlineExport, exportKlineExcel, exportKlineJson } from '@/utils/klineExport'

const toolbar = useTemplateRef('toolbar')
const symbol = ref('BTCUSDT')
const startDate = ref('')
const endDate = ref('')

const klines = ref<KlineWithIndicators[]>([])
const loading = ref(false)
const error = ref('')
let controller: AbortController | undefined
// 导出与当前展示一致：最近一次成功加载的参数和数据
let loadedQuery = { symbol: '', startDate: '', endDate: '' }

const exporting = ref<'' | 'json' | 'excel'>('')
const exportError = ref('')

const summary = computed(() => {
  const list = klines.value
  const first = list[0]
  const last = list[list.length - 1]
  if (!first || !last) return null
  return {
    open: first.open_price,
    close: last.close_price,
    change: last.close_price / first.open_price - 1,
    high: Math.max(...list.map((k) => k.high_price)),
    low: Math.min(...list.map((k) => k.low_price)),
    volume: list.reduce((s, k) => s + k.base_volume, 0),
    quoteVolume: list.reduce((s, k) => s + k.quote_volume, 0),
    days: list.length,
  }
})

// 表格按时间倒序
const rows = computed(() => [...klines.value].reverse())

async function load() {
  if (startDate.value && endDate.value && startDate.value > endDate.value) {
    error.value = '开始日期不能晚于结束日期'
    return
  }
  controller?.abort()
  const current = new AbortController()
  controller = current
  loading.value = true
  error.value = ''
  const query = {
    symbol: symbol.value.trim().toUpperCase() || 'BTCUSDT',
    startDate: startDate.value,
    endDate: endDate.value,
  }
  try {
    klines.value = await fetchDailyKlineIndicators(
      {
        symbol: query.symbol,
        startTime: query.startDate ? utcDateToMs(query.startDate) : undefined,
        endTime: query.endDate ? utcDateToMs(query.endDate) : undefined,
      },
      current.signal,
    )
    loadedQuery = query
  } catch (e) {
    if ((e as Error).name === 'AbortError') return
    error.value = (e as Error).message || '加载失败'
    klines.value = []
  } finally {
    if (controller === current) loading.value = false
  }
}

async function exportKlines(format: 'json' | 'excel') {
  if (!klines.value.length || exporting.value) return
  exporting.value = format
  exportError.value = ''
  try {
    const { symbol: s, startDate: start, endDate: end } = loadedQuery
    const data = buildKlineExport(s, start, end, klines.value)
    if (format === 'json') {
      exportKlineJson(data)
    } else {
      await exportKlineExcel(data)
    }
  } catch (e) {
    exportError.value = `导出失败：${(e as Error).message || e}`
  } finally {
    exporting.value = ''
  }
}

onMounted(() => toolbar.value?.applyPreset(90))
</script>

<template>
  <section class="page">
    <RangeToolbar
      ref="toolbar"
      v-model:symbol="symbol"
      v-model:start-date="startDate"
      v-model:end-date="endDate"
      :loading="loading"
      @search="load"
    />

    <div class="subbar">
      <p class="hint">日期按 UTC 计算，与币安日线切分一致；当天未收盘的日线不展示</p>
      <div class="export">
        <span v-if="exportError" class="error-text">{{ exportError }}</span>
        <button
          type="button"
          class="btn"
          :disabled="!klines.length || !!exporting"
          title="导出当前时间范围的日K线及全部指标，附字段说明，适合交给 AI 分析"
          @click="exportKlines('json')"
        >
          {{ exporting === 'json' ? '导出中…' : '导出 JSON' }}
        </button>
        <button
          type="button"
          class="btn"
          :disabled="!klines.length || !!exporting"
          title="导出当前时间范围的日K线及全部指标"
          @click="exportKlines('excel')"
        >
          {{ exporting === 'excel' ? '导出中…' : '导出 Excel' }}
        </button>
      </div>
    </div>

    <div v-if="summary" class="stats">
      <div class="stat">
        <span class="label">区间涨跌</span>
        <span class="value" :class="summary.change >= 0 ? 'up' : 'down'">
          {{ formatPercent(summary.change) }}
        </span>
      </div>
      <div class="stat">
        <span class="label">区间开盘 → 收盘</span>
        <span class="value"
          >{{ formatPrice(summary.open) }} → {{ formatPrice(summary.close) }}</span
        >
      </div>
      <div class="stat">
        <span class="label">最高 / 最低</span>
        <span class="value">{{ formatPrice(summary.high) }} / {{ formatPrice(summary.low) }}</span>
      </div>
      <div class="stat">
        <span class="label">成交量 / 成交额</span>
        <span class="value">
          {{ formatCompact(summary.volume) }} / {{ formatCompact(summary.quoteVolume) }}
        </span>
      </div>
      <div class="stat">
        <span class="label">天数</span>
        <span class="value">{{ summary.days }}</span>
      </div>
    </div>

    <div class="panel chart-panel">
      <KlineChart :klines="klines" />
      <div v-if="error" class="overlay error">{{ error }}</div>
      <div v-else-if="!loading && klines.length === 0" class="overlay">该时间段暂无数据</div>
    </div>

    <div v-if="rows.length" class="panel table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>日期 (UTC)</th>
            <th>开盘</th>
            <th>最高</th>
            <th>最低</th>
            <th>收盘</th>
            <th>涨跌幅</th>
            <th>成交量</th>
            <th>成交额</th>
            <th>笔数</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="k in rows" :key="k.start_time">
            <td>{{ toUtcDate(k.start_time) }}</td>
            <td>{{ formatPrice(k.open_price) }}</td>
            <td>{{ formatPrice(k.high_price) }}</td>
            <td>{{ formatPrice(k.low_price) }}</td>
            <td :class="k.close_price >= k.open_price ? 'up' : 'down'">
              {{ formatPrice(k.close_price) }}
            </td>
            <td :class="k.close_price >= k.open_price ? 'up' : 'down'">
              {{ formatPercent(k.close_price / k.open_price - 1) }}
            </td>
            <td>{{ formatCompact(k.base_volume) }}</td>
            <td>{{ formatCompact(k.quote_volume) }}</td>
            <td>{{ k.trade_count.toLocaleString('en-US') }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
.subbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: -8px;
}
.subbar .hint {
  margin: 0;
}
.export {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}
.chart-panel {
  padding: 8px;
}
</style>

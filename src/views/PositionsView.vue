<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import {
  changePosition,
  fetchPositions,
  type Position,
  type PositionChanges,
  type PositionSignal,
  type PositionsResult,
} from '@/api/position'
import { SIDE_LABELS, splitReason, type Side } from '@/api/strategy'
import { formatPercent, formatPrice, toUtcDate } from '@/utils/format'
import {
  compareWithRule,
  fromLocalInput,
  positionAlerts,
  toLocalInput,
  toLocalText,
} from '@/utils/positionAlerts'

const SYMBOL = 'BTCUSDT'
const DAY_MS = 24 * 60 * 60 * 1000
const STATUS_LABELS = { pending: '待确认', expired: '已过期', skipped: '不做' }

const data = ref<PositionsResult | null>(null)
const loading = ref(false)
const saving = ref(false)
const error = ref('')

// 正在填写的表单：确认开仓（按信号）或记录平仓（按持仓），同时只开一个
const form = reactive({ key: '', time: '', price: '', quantity: '', note: '', error: '' })

const signalKey = (s: PositionSignal) => `open-${s.side}-${s.signal_time}`
const closeKey = (p: Position) => `close-${p.id}`

const pending = computed(() => data.value?.signals.filter((s) => s.status === 'pending') ?? [])
const past = computed(() => data.value?.signals.filter((s) => s.status !== 'pending') ?? [])
// 多单、空单各算各的，不合计
const stats = computed(() =>
  (['long', 'short'] as Side[]).flatMap((side) => {
    const rows = data.value?.closed.filter((p) => p.side === side) ?? []
    if (!rows.length) return []
    const profit = rows.reduce((sum, p) => sum + p.profit, 0)
    return [{ side, count: rows.length, wins: rows.filter((p) => p.profit > 0).length, profit }]
  }),
)

const typeLabel = (code: string) => data.value?.entry_types[code]?.label ?? code
const signClass = (v: number) => (v > 0 ? 'up' : v < 0 ? 'down' : '')
const signed = (v: number) => (v > 0 ? '+' : '') + formatPrice(v)
const openVerb = (side: Side) => (side === 'long' ? '买入' : '开空')
const closeVerb = (side: Side) => (side === 'long' ? '卖出' : '平空')

async function load() {
  loading.value = true
  error.value = ''
  try {
    data.value = await fetchPositions(SYMBOL)
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    loading.value = false
  }
}

async function submit<K extends keyof PositionChanges>(action: K, body: PositionChanges[K]) {
  if (saving.value) return
  saving.value = true
  form.error = ''
  error.value = ''
  try {
    data.value = await changePosition(action, SYMBOL, body)
    form.key = ''
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    if (form.key) form.error = msg
    else error.value = msg
  } finally {
    saving.value = false
  }
}

function openForm(key: string, time: number) {
  Object.assign(form, {
    key,
    time: toLocalInput(time),
    price: '',
    quantity: '',
    note: '',
    error: '',
  })
}

/** 当天的信号默认填现在；补录默认填次日开盘 */
function startOpen(s: PositionSignal) {
  openForm(signalKey(s), s.status === 'pending' ? Date.now() : s.signal_time + DAY_MS)
}

function confirmOpen(s: PositionSignal) {
  void submit('open', {
    side: s.side,
    signal_time: s.signal_time,
    time: fromLocalInput(form.time),
    price: Number(form.price),
    quantity: Number(form.quantity),
  })
}

function confirmClose(p: Position) {
  void submit('close', {
    id: p.id,
    time: fromLocalInput(form.time),
    price: Number(form.price),
    note: form.note,
  })
}

function run<K extends 'skip' | 'reopen'>(action: K, body: PositionChanges[K]) {
  form.key = ''
  void submit(action, body)
}

function removeRecord(id: number, ask: boolean) {
  if (ask && !window.confirm('删除这条记录？删除后不能恢复，信号还在最近 30 天内时可以重新补录。'))
    return
  form.key = ''
  void submit('delete', { id })
}

onMounted(load)
</script>

<template>
  <section class="page">
    <div class="panel head">
      <div>
        <h1>我的持仓</h1>
        <p class="muted">
          这里只记录你自己确认过的买卖，与策略回测互不影响，也不会替你下单。
          <template v-if="data?.as_of">
            数据截至 {{ toUtcDate(data.as_of) }} 收盘（{{ formatPrice(data.close) }}），每天北京时间
            8 点后更新；盈亏已按单边 {{ (data.fee_rate * 100).toFixed(1) }}%
            扣手续费，空单加上估算的资金费。
          </template>
        </p>
      </div>
      <button class="btn" :disabled="loading || saving" @click="load">
        {{ loading ? '刷新中…' : '刷新' }}
      </button>
    </div>

    <p v-if="error" class="panel error-text pad">{{ error }}</p>
    <p v-if="data && !data.as_of" class="panel pad muted">还没有日线数据，等后台同步后再刷新。</p>

    <template v-if="data?.as_of">
      <h2>持仓中</h2>
      <p v-if="!data.holding.length" class="panel pad muted">
        现在没有持仓。买入后在下面的信号里点「我买了」，才会算作持仓。
      </p>
      <article v-for="p in data.holding" :key="p.id" class="panel card">
        <div class="row">
          <span class="tag" :class="p.side">{{ SIDE_LABELS[p.side] }}</span>
          <strong>{{ typeLabel(p.code) }}</strong>
          <span class="muted">
            {{ toLocalText(p.open_time) }} 以 {{ formatPrice(p.open_price) }} {{ openVerb(p.side) }}
            {{ p.quantity }} BTC
          </span>
          <span class="profit" :class="signClass(p.profit)">
            浮动盈亏 {{ signed(p.profit) }}（{{ formatPercent(p.profit_rate) }}）
          </span>
        </div>
        <div
          v-for="a in positionAlerts(p, data.reason_labels)"
          :key="a.kind"
          class="alert"
          :class="a.kind"
        >
          ⚠ {{ a.text }}
        </div>
        <ul v-if="p.levels" class="levels">
          <li>
            {{ p.side === 'long' ? '压力位' : '支撑位' }}：{{ p.levels.target_name }}
            <template v-if="p.levels.target !== null && p.levels.room !== null">
              <b>{{ formatPrice(p.levels.target) }}</b
              >，{{
                p.levels.room > 0
                  ? `还差 ${(p.levels.room * 100).toFixed(1)}%`
                  : `已越过 ${(-p.levels.room * 100).toFixed(1)}%`
              }}{{ p.levels.fixed ? '，收盘到了就平仓' : '（参考，不是卖点）' }}
            </template>
          </li>
          <li>认错位：{{ p.levels.fail }}</li>
          <li>
            止损价：<b>{{ formatPrice(p.levels.stop_price) }}</b
            >，离现在 {{ (p.levels.stop_room * 100).toFixed(1) }}%
          </li>
        </ul>
        <p v-else class="muted">找不到这笔对应的日线，暂时不能判断压力位和平仓信号。</p>

        <form v-if="form.key === closeKey(p)" class="form" @submit.prevent="confirmClose(p)">
          <label>
            {{ closeVerb(p.side) }}时间（本地）
            <input v-model="form.time" class="input" type="datetime-local" required />
          </label>
          <label>
            {{ closeVerb(p.side) }}价
            <input
              v-model="form.price"
              class="input"
              type="number"
              step="any"
              min="0"
              :placeholder="p.price.toFixed(2)"
              required
            />
          </label>
          <label class="wide">
            为什么平（选填）
            <input
              v-model="form.note"
              class="input"
              maxlength="200"
              placeholder="例如：离上轨只差一点"
            />
          </label>
          <button class="btn primary" :disabled="saving">确认已{{ closeVerb(p.side) }}</button>
          <button class="btn" type="button" @click="form.key = ''">取消</button>
          <span v-if="form.error" class="error-text">{{ form.error }}</span>
        </form>
        <div v-else class="actions">
          <button class="btn primary" :disabled="saving" @click="openForm(closeKey(p), Date.now())">
            我{{ closeVerb(p.side) }}了
          </button>
          <button class="btn" :disabled="saving" @click="removeRecord(p.id, true)">
            记错了，删除
          </button>
        </div>
      </article>

      <h2>今天的信号</h2>
      <p v-if="!pending.length" class="panel pad muted">
        {{ toUtcDate(data.as_of) }} 收盘没有新的开仓信号。
      </p>
      <template v-for="group in [pending, past]" :key="group === pending ? 'pending' : 'past'">
        <component :is="group === pending ? 'div' : 'details'" v-if="group.length" class="signals">
          <summary v-if="group === past">
            最近 30 天没有确认的信号（{{ past.length }}），可以补录
          </summary>
          <article v-for="s in group" :key="signalKey(s)" class="panel card">
            <div class="row">
              <span class="tag" :class="s.side">{{ SIDE_LABELS[s.side] }}</span>
              <strong>{{ typeLabel(s.code) }}</strong>
              <span class="muted">{{ toUtcDate(s.signal_time) }} 收盘出现</span>
              <span class="status" :class="s.status">{{ STATUS_LABELS[s.status] }}</span>
            </div>
            <p class="muted">{{ splitReason(s.reason).text }}</p>
            <div v-if="splitReason(s.reason).tip" class="alert touch">
              {{ splitReason(s.reason).tip }}
            </div>
            <div v-if="s.tip" class="alert touch">⚠ {{ s.tip }}</div>
            <ul v-if="s.plan" class="levels">
              <li v-for="line in s.plan.lines" :key="line">{{ line }}</li>
            </ul>

            <form v-if="form.key === signalKey(s)" class="form" @submit.prevent="confirmOpen(s)">
              <label>
                {{ openVerb(s.side) }}时间（本地）
                <input v-model="form.time" class="input" type="datetime-local" required />
              </label>
              <label>
                {{ openVerb(s.side) }}价
                <input
                  v-model="form.price"
                  class="input"
                  type="number"
                  step="any"
                  min="0"
                  :placeholder="(s.next_open ?? data.close).toFixed(2)"
                  required
                />
              </label>
              <label>
                数量（BTC）
                <input
                  v-model="form.quantity"
                  class="input"
                  type="number"
                  step="any"
                  min="0"
                  required
                />
              </label>
              <button class="btn primary" :disabled="saving">确认已{{ openVerb(s.side) }}</button>
              <button class="btn" type="button" @click="form.key = ''">取消</button>
              <span v-if="form.error" class="error-text">{{ form.error }}</span>
            </form>
            <div v-else class="actions">
              <span v-if="s.holding" class="muted">
                手里已有{{ SIDE_LABELS[s.side] }}，先记录平仓才能再{{ openVerb(s.side) }}
              </span>
              <button v-else class="btn primary" :disabled="saving" @click="startOpen(s)">
                {{ s.status === 'pending' ? '' : '补录：' }}我{{
                  s.side === 'long' ? '买' : '开空'
                }}了
              </button>
              <button
                v-if="s.status === 'pending'"
                class="btn"
                :disabled="saving"
                @click="run('skip', { side: s.side, signal_time: s.signal_time })"
              >
                不做
              </button>
              <button
                v-if="s.skip_id"
                class="btn"
                :disabled="saving"
                @click="removeRecord(s.skip_id, false)"
              >
                撤销不做
              </button>
            </div>
          </article>
        </component>
      </template>

      <h2>已平仓</h2>
      <p v-if="!data.closed.length" class="panel pad muted">还没有平仓记录。</p>
      <template v-else>
        <p class="muted stats">
          <span v-for="s in stats" :key="s.side">
            {{ SIDE_LABELS[s.side] }}：{{ s.count }} 笔，赚 {{ s.wins }} 笔，合计
            <b :class="signClass(s.profit)">{{ signed(s.profit) }}</b>
          </span>
        </p>
        <div class="panel table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>单子</th>
                <th>开仓</th>
                <th>平仓</th>
                <th>盈亏</th>
                <th>按系统规则</th>
                <th>备注</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="p in data.closed" :key="p.id">
                <td>
                  <span class="tag" :class="p.side">{{ SIDE_LABELS[p.side] }}</span>
                  {{ typeLabel(p.code) }}
                </td>
                <td>
                  {{ formatPrice(p.open_price) }}
                  <div class="muted">{{ toLocalText(p.open_time) }}</div>
                </td>
                <td>
                  {{ formatPrice(p.close_price) }}
                  <div class="muted">{{ toLocalText(p.close_time) }}</div>
                </td>
                <td :class="signClass(p.profit)">
                  {{ formatPercent(p.profit_rate) }}
                  <div>{{ signed(p.profit) }}</div>
                </td>
                <td class="text">
                  {{ compareWithRule(p).text }}
                  <div
                    v-if="compareWithRule(p).diff !== null"
                    :class="signClass(compareWithRule(p).diff!)"
                  >
                    你比规则{{ compareWithRule(p).diff! >= 0 ? '多赚' : '少赚' }}
                    {{ Math.abs(compareWithRule(p).diff! * 100).toFixed(2) }} 个百分点
                  </div>
                </td>
                <td class="text">{{ p.note || '-' }}</td>
                <td>
                  <button class="btn small" :disabled="saving" @click="run('reopen', { id: p.id })">
                    撤销平仓
                  </button>
                  <button class="btn small" :disabled="saving" @click="removeRecord(p.id, true)">
                    删除
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
    </template>
  </section>
</template>

<style scoped>
h1,
h2,
p {
  margin: 0;
}
h1 {
  font-size: 18px;
}
h2 {
  margin-top: 8px;
  font-size: 15px;
}
.muted {
  color: var(--text-muted);
}
.up {
  color: var(--up);
}
.down {
  color: var(--down);
}
.pad {
  padding: 12px 16px;
}
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 16px;
  line-height: 1.7;
}
.head .btn {
  flex-shrink: 0;
}
.card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 14px 16px;
  line-height: 1.6;
}
.row,
.actions,
.form {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 10px;
}
.profit {
  margin-left: auto;
  font-weight: 600;
}
.tag {
  display: inline-block;
  padding: 0 8px;
  border-radius: 4px;
  font-size: 12px;
  font-weight: 600;
}
.tag.long {
  color: var(--up);
  background: color-mix(in srgb, var(--up) 14%, transparent);
}
.tag.short {
  color: var(--down);
  background: color-mix(in srgb, var(--down) 14%, transparent);
}
.status {
  font-size: 12px;
  color: var(--text-muted);
}
.status.pending {
  color: var(--accent);
  font-weight: 600;
}
.alert {
  padding: 6px 10px;
  border-radius: 6px;
}
.alert.touch {
  color: color-mix(in srgb, #f59e0b 75%, var(--text));
  background: color-mix(in srgb, #f59e0b 10%, transparent);
}
.alert.exit {
  color: var(--down);
  background: color-mix(in srgb, var(--down) 10%, transparent);
  font-weight: 600;
}
.levels {
  margin: 0;
  padding-left: 18px;
}
.form {
  align-items: flex-end;
}
.form label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--text-muted);
}
.form .wide {
  flex: 1 1 220px;
}
.input {
  height: 34px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--text);
  font: inherit;
  color-scheme: light dark;
}
.btn.primary,
.btn.primary:hover:not(:disabled) {
  border-color: var(--accent);
  background: var(--accent);
  color: #fff;
}
.btn.small {
  height: 26px;
  margin-left: 6px;
  padding: 0 8px;
  font-size: 12px;
}
.signals {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.signals summary {
  color: var(--text-muted);
  cursor: pointer;
}
.signals .card + .card,
.signals summary + .card {
  margin-top: 8px;
}
.stats {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 20px;
}
.data-table .text {
  min-width: 200px;
  text-align: left;
  white-space: normal;
}
</style>

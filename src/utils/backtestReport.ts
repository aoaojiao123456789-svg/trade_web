import type { KlineWithIndicators } from '@/api/kline'
import {
  reasonLabel,
  regimeAt,
  type BacktestResult,
  type IndicatorLabel,
  type BacktestTrade,
  type EntryType,
  type PendingSignal,
  type ReasonCode,
  type RegimeSegment,
  type StrategyIndicators,
  type StrategyRules,
} from '@/api/strategy'
import { toUtcDate } from './format'
import { compactDate, downloadJson } from './download'
import {
  KLINE_FIELD_NOTES,
  round,
  snapshot,
  toKlineRows,
  type IndicatorSnapshot,
  type KlineRow,
} from './klineRows'

const DAY_MS = 24 * 60 * 60 * 1000

interface TradeLeg {
  /** 成交日 */
  date: string
  /** 信号日（产生信号的K线，市价单为成交前一天） */
  signal_date: string
  price: number
  reason_code: ReasonCode
  reason: string
  /** 信号日的策略指标（MA20/MA60/动态布林/ATR/RSI/MACD 等，TradingView 口径） */
  strategy_indicators: StrategyIndicators
  /** 信号日的通用指标快照（MA5~60、MACD、KDJ、BOLL(20,2)，见 daily） */
  indicators: IndicatorSnapshot | null
}

/** 一次完整的买入→卖出（未卖出时 exit 为 null） */
export interface RoundTrip {
  no: number
  status: 'closed' | 'open'
  entry: TradeLeg
  exit: TradeLeg | null
  quantity: number
  /** 买入花费资金（含买入手续费） */
  cost: number
  /** 本笔双边手续费合计；持仓中为买入手续费 + 按最后收盘价估算的卖出手续费 */
  fee: number
  /** 持有天数（自然日） */
  holding_days: number
  /** 扣除手续费后的净收益：已平仓为实现收益；持仓中为按区间最后收盘价卖出估算的浮动收益 */
  profit: number
  profit_rate: number
  /** 持仓期间（买入成交日起至卖出前）最高价及相对买入价的最大浮盈 */
  max_high: number | null
  max_favorable_rate: number | null
  /** 持仓期间最低价及相对买入价的最大浮亏 */
  min_low: number | null
  max_adverse_rate: number | null
}

export interface DailyRow extends KlineRow {
  /** 当天的市场阶段 */
  regime: RegimeSegment['regime'] | null
  /** 当天收盘后的仓位 */
  position: 'long' | 'flat'
  /** 当天收盘时的操作 */
  action: 'buy' | 'sell' | ''
  /** 当天收盘后的账户权益 */
  equity: number
  /** 权益相对历史最高点的回撤 */
  drawdown: number
}

export interface BacktestReport {
  meta: {
    exported_at: string
    symbol: string
    start_date: string
    end_date: string
    initial_capital: number
    notes: string[]
  }
  strategy: {
    id: string
    name: string
    market: string
    market_label: string
    rules: StrategyRules
    /** 本次回测的手续费率与策略开关 */
    params: { fee_rate: number; options: Record<string, boolean> }
    /** 复刻说明、与原脚本的差异 */
    notes: string[]
    /** 买卖原因代码 → 中文 */
    reason_labels: Record<ReasonCode, string>
    /** 买入原因代码 → 买入类型（为什么买、打算怎么卖） */
    entry_types: Record<ReasonCode, EntryType>
    /** strategy_indicators 中的字段说明 */
    indicator_labels: IndicatorLabel[]
  }
  summary: BacktestResult['summary'] & {
    avg_profit_rate: number | null
    avg_win_rate: number | null
    avg_loss_rate: number | null
    /** 盈亏比 = 盈利总额 / 亏损总额绝对值 */
    profit_factor: number | null
    max_consecutive_losses: number
    avg_holding_days: number | null
    /** 区间首日收盘买入持有到最后一天的收益率，用于对比 */
    buy_and_hold_return_rate: number | null
    /** 策略权益曲线的最大回撤 */
    max_drawdown: number
    /** 按卖出原因统计 */
    exit_reason_stats: {
      reason_code: ReasonCode
      label: string
      count: number
      wins: number
      total_profit: number
    }[]
  }
  round_trips: RoundTrip[]
  operations: BacktestTrade[]
  /** 区间最后一天收盘产生、尚未成交的信号 */
  pending_signal: PendingSignal | null
  /** 区间内的市场阶段，按时间升序 */
  regimes: RegimeSegment[]
  daily: DailyRow[]
  field_notes: Record<string, string>
}

function leg(t: BacktestTrade, byTime: Map<number, KlineWithIndicators>): TradeLeg {
  return {
    date: toUtcDate(t.time),
    signal_date: toUtcDate(t.signal_time),
    price: t.price,
    reason_code: t.reason_code,
    reason: t.reason,
    strategy_indicators: t.indicators,
    indicators: snapshot(byTime.get(t.signal_time)),
  }
}

function buildRoundTrips(result: BacktestResult, klines: KlineWithIndicators[]) {
  const byTime = new Map(klines.map((k) => [k.start_time, k]))
  const last = klines[klines.length - 1]
  const feeRate = result.summary.fee_rate
  const trips: RoundTrip[] = []
  const ops = result.trades
  for (let i = 0; i < ops.length; i++) {
    const buy = ops[i]!
    if (buy.action !== 'buy') continue
    const sell = ops[i + 1]?.action === 'sell' ? ops[i + 1]! : null
    const endTime = sell?.time ?? last?.start_time ?? buy.time
    const endPrice = sell?.price ?? last?.close_price ?? buy.price
    // 买入在成交日开盘成交，持仓期间从成交日算起；市价卖出在开盘成交，卖出当天不计入，
    // 止损卖出发生在盘中，卖出当天计入；未平仓计到区间最后一天
    const sellIntraday =
      !sell || sell.reason_code === 'breakeven_stop' || sell.reason_code === 'hard_stop'
    const held = klines.filter(
      (k) =>
        k.start_time >= buy.time &&
        (sellIntraday ? k.start_time <= endTime : k.start_time < endTime),
    )
    const maxHigh = held.length ? Math.max(...held.map((k) => k.high_price)) : null
    const minLow = held.length ? Math.min(...held.map((k) => k.low_price)) : null
    // 未平仓按最后收盘价卖出估算，扣除卖出手续费
    const exitFee = sell?.fee ?? buy.quantity * endPrice * feeRate
    const proceeds = sell?.amount ?? buy.quantity * endPrice - exitFee
    trips.push({
      no: trips.length + 1,
      status: sell ? 'closed' : 'open',
      entry: leg(buy, byTime),
      exit: sell ? leg(sell, byTime) : null,
      quantity: buy.quantity,
      cost: round(buy.amount, 2)!,
      fee: round(buy.fee + exitFee, 4)!,
      holding_days: Math.round((endTime - buy.time) / DAY_MS),
      profit: round(proceeds - buy.amount, 2)!,
      profit_rate: round(proceeds / buy.amount - 1)!,
      max_high: maxHigh,
      max_favorable_rate: maxHigh === null ? null : round(maxHigh / buy.price - 1),
      min_low: minLow,
      max_adverse_rate: minLow === null ? null : round(minLow / buy.price - 1),
    })
    if (sell) i++
  }
  return trips
}

function buildDaily(result: BacktestResult, klines: KlineWithIndicators[]) {
  const feeRate = result.summary.fee_rate
  const opsByTime = new Map(result.trades.map((t) => [t.time, t]))
  let cash = result.summary.initial_capital
  let qty = 0
  let peak = cash
  const rows = toKlineRows(klines)
  return klines.map<DailyRow>((k, i) => {
    const op = opsByTime.get(k.start_time)
    if (op?.action === 'buy') {
      qty = op.quantity
      cash = 0
    } else if (op?.action === 'sell') {
      cash = op.amount
      qty = 0
    }
    // 持仓时按当天收盘价卖出（扣卖出手续费）计算权益
    const equity = qty > 0 ? qty * k.close_price * (1 - feeRate) : cash
    peak = Math.max(peak, equity)
    const regime = regimeAt(result.regimes, k.start_time)
    return {
      ...rows[i]!,
      regime: regime?.regime ?? null,
      position: qty > 0 ? 'long' : 'flat',
      action: op?.action ?? '',
      equity: round(equity, 2)!,
      drawdown: round(equity / peak - 1)!,
    }
  })
}

function buildSummary(
  result: BacktestResult,
  trips: RoundTrip[],
  daily: DailyRow[],
  klines: KlineWithIndicators[],
): BacktestReport['summary'] {
  const closed = trips.filter((t) => t.status === 'closed')
  const wins = closed.filter((t) => t.profit > 0)
  const losses = closed.filter((t) => t.profit <= 0)
  const avg = (list: RoundTrip[], f: (t: RoundTrip) => number) =>
    list.length ? round(list.reduce((s, t) => s + f(t), 0) / list.length) : null
  const grossWin = wins.reduce((s, t) => s + t.profit, 0)
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.profit, 0))

  let streak = 0
  let maxStreak = 0
  for (const t of closed) {
    streak = t.profit <= 0 ? streak + 1 : 0
    maxStreak = Math.max(maxStreak, streak)
  }

  const reasonStats = new Map<ReasonCode, { count: number; wins: number; total_profit: number }>()
  for (const t of closed) {
    const code = t.exit!.reason_code
    const s = reasonStats.get(code) ?? { count: 0, wins: 0, total_profit: 0 }
    s.count++
    if (t.profit > 0) s.wins++
    s.total_profit += t.profit
    reasonStats.set(code, s)
  }

  const first = klines[0]
  const last = klines[klines.length - 1]
  return {
    ...result.summary,
    avg_profit_rate: avg(closed, (t) => t.profit_rate),
    avg_win_rate: avg(wins, (t) => t.profit_rate),
    avg_loss_rate: avg(losses, (t) => t.profit_rate),
    profit_factor: grossLoss > 0 ? round(grossWin / grossLoss, 4) : null,
    max_consecutive_losses: maxStreak,
    avg_holding_days: avg(closed, (t) => t.holding_days),
    buy_and_hold_return_rate:
      first && last ? round(last.close_price / first.close_price - 1) : null,
    max_drawdown: daily.length ? Math.min(...daily.map((d) => d.drawdown)) : 0,
    exit_reason_stats: [...reasonStats].map(([code, s]) => ({
      reason_code: code,
      label: reasonLabel(result.reason_labels, code),
      ...s,
      total_profit: round(s.total_profit, 2)!,
    })),
  }
}

/** 由回测结果和同区间的日K线指标生成导出报告 */
export function buildBacktestReport(
  result: BacktestResult,
  klines: KlineWithIndicators[],
): BacktestReport {
  const roundTrips = buildRoundTrips(result, klines)
  const daily = buildDaily(result, klines)
  return {
    meta: {
      exported_at: new Date().toISOString(),
      symbol: result.symbol,
      start_date: toUtcDate(result.start_time),
      end_date: toUtcDate(result.end_time),
      initial_capital: result.summary.initial_capital,
      notes: [
        '数据源为币安现货日K线，日期按 UTC 切分',
        `策略：${result.market_label}策略「${result.strategy}」，规则见 strategy.rules，复刻说明见 strategy.notes`,
        '所有比率字段均为小数，例如 0.05 表示 5%',
        `信号在K线收盘时产生，市价单在次日开盘价成交（与 TradingView 一致）；买卖各收 ${result.summary.fee_rate} 手续费，所有收益/权益均为扣费后净值；未计滑点`,
        'strategy_indicators 为策略自身使用的 TradingView 口径指标（字段见 strategy.indicator_labels），MACD 柱 delta = MACD - signal',
        'daily 及 indicators 为通用指标：MACD 柱为国内口径 2*(DIF-DEA)，BOLL(20,2) 为固定 2 倍标准差',
        'round_trips 为配对后的完整交易，status=open 表示区间结束时仍持仓，profit 为浮动收益',
      ],
    },
    strategy: {
      id: result.strategy_id,
      name: result.strategy,
      market: result.market,
      market_label: result.market_label,
      rules: result.rules,
      params: { fee_rate: result.summary.fee_rate, options: result.options },
      notes: result.notes,
      reason_labels: result.reason_labels,
      entry_types: result.entry_types ?? {},
      indicator_labels: result.indicator_labels,
    },
    summary: buildSummary(result, roundTrips, daily, klines),
    round_trips: roundTrips,
    operations: result.trades,
    pending_signal: result.pending_signal,
    regimes: result.regimes,
    daily,
    field_notes: {
      'summary.total_return_rate': '已平仓交易的总收益率（复利，满仓滚动）',
      'summary.equity_return_rate': '含未平仓浮动盈亏的总收益率',
      'summary.win_rate': '盈利笔数 / 已平仓笔数（按扣费后净收益判断盈亏）',
      'summary.total_fee': '累计支付的手续费',
      'summary.max_drawdown': '每日收盘权益相对历史最高点的最大回撤（负数）',
      'round_trips.max_favorable_rate': '持仓期间最高价相对买入价的最大浮盈，可判断是否卖得太晚',
      'round_trips.max_adverse_rate': '持仓期间最低价相对买入价的最大浮亏，可判断止损是否合适',
      'round_trips.*.signal_date': '产生信号的日期；市价单在次日开盘成交，止损单在当日盘中成交',
      ...Object.fromEntries(
        result.indicator_labels.map((l) => [`strategy_indicators.${l.key}`, l.label]),
      ),
      ...Object.fromEntries(Object.entries(KLINE_FIELD_NOTES).map(([k, v]) => [`daily.${k}`, v])),
      'regimes.change_rate': '该阶段首根开盘到末根收盘的涨跌幅',
      'daily.regime': '当天的市场阶段：bull=牛市，bear=熊市，range=震荡市，unknown=数据不足',
      'daily.equity': '当天收盘后的账户权益（持仓时按收盘价卖出并扣手续费估算）',
      'daily.drawdown': '权益相对历史最高点的回撤',
      reason_code: Object.entries(result.reason_labels)
        .map(([k, v]) => `${k}=${v}`)
        .join('; '),
      'strategy.entry_types':
        '买入原因代码对应的买入类型：label 为类型名，why 说明为什么买、打算怎么卖',
    },
  }
}

export function reportFileName(report: BacktestReport, ext: string) {
  const { symbol, start_date, end_date } = report.meta
  return `backtest_${symbol}_${compactDate(start_date)}_${compactDate(end_date)}.${ext}`
}

export function exportReportJson(report: BacktestReport) {
  downloadJson(report, reportFileName(report, 'json'))
}

import { setupLabel } from './strategyRules'
import type { KlineWithIndicators } from '@/api/kline'
import {
  isEntry,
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
  sideOf,
  type BacktestSummary,
  type Direction,
  type BookSide,
  type CapitalMode,
  type Side,
  type RegimeFilter,
  REGIME_FILTER_LABELS,
  type TradeAction,
  type TradePlan,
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
  /** 开仓时的压力位、认错位、盈亏比，平仓为 null */
  plan: TradePlan | null
  /** 信号日的通用指标快照（MA5~60、MACD、KDJ、BOLL(20,2)，见 daily） */
  indicators: IndicatorSnapshot | null
}

/** 一次完整的开仓→平仓（未平仓时 exit 为 null） */
export interface RoundTrip {
  no: number
  /** long 多单（买入→卖出），short 空单（开空→平空） */
  side: 'long' | 'short'
  status: 'closed' | 'open'
  entry: TradeLeg
  exit: TradeLeg | null
  quantity: number
  /** 开仓投入资金（含手续费） */
  cost: number
  /** 本笔双边手续费合计；持仓中为开仓手续费 + 按最后收盘价估算的平仓手续费 */
  fee: number
  /** 空单的借币利息，持仓中为截至区间最后一天的累计；多单为 0 */
  interest: number
  /** 空单的资金费，正数为收到、负数为付出，持仓中为截至区间最后一天的累计；多单为 0 */
  funding: number
  /** 持有天数（自然日） */
  holding_days: number
  /** 扣除手续费后的净收益：已平仓为实现收益；持仓中为按区间最后收盘价平仓估算的浮动收益 */
  profit: number
  profit_rate: number
  /** 持仓期间（开仓成交日起至平仓前）的最高价、最低价，以及相对开仓价的最大浮盈、最大浮亏（空单方向相反） */
  max_high: number | null
  max_favorable_rate: number | null
  min_low: number | null
  max_adverse_rate: number | null
}

export interface DailyRow extends KlineRow {
  /** 当天的市场阶段 */
  regime: RegimeSegment['regime'] | null
  /** 当天收盘后的仓位 */
  position: 'long' | 'short' | 'both' | 'flat'
  /** 当天成交的操作，按顺序；多空可能都有 */
  actions: TradeAction[]
  /** 多单账(long)、空单账(short)或共用资金(both)当天收盘后的权益，以及相对各自历史最高点的回撤；没做的方向没有该项 */
  books: Partial<Record<BookSide, { equity: number; drawdown: number }>>
}

/** 一本账（多单或空单）的完整汇总 */
export interface ReportSummary extends BacktestSummary {
  avg_profit_rate: number | null
  avg_win_rate: number | null
  avg_loss_rate: number | null
  /** 盈亏比 = 盈利总额 / 亏损总额绝对值 */
  profit_factor: number | null
  max_consecutive_losses: number
  avg_holding_days: number | null
  /** 区间首日收盘买入持有到最后一天的收益率，用于对比 */
  buy_and_hold_return_rate: number | null
  /** 这本账权益曲线的最大回撤 */
  max_drawdown: number
  /** 按平仓原因统计 */
  exit_reason_stats: {
    reason_code: ReasonCode
    label: string
    count: number
    wins: number
    total_profit: number
  }[]
}

export interface BacktestReport {
  meta: {
    exported_at: string
    symbol: string
    start_date: string
    end_date: string
    notes: string[]
  }
  strategy: {
    id: string
    name: string
    market: string
    market_label: string
    rules: StrategyRules
    /** 本次回测的手续费率与策略开关 */
    params: {
      fee_rate: number
      stop_loss: number
      direction: Direction
      capital_mode: CapitalMode
      regime: RegimeFilter
      /** 只开这几类单子，空为不限 */
      setups: ReasonCode[]
      options: Record<string, boolean>
    }
    /** 复刻说明、与原脚本的差异 */
    notes: string[]
    /** 买卖原因代码 → 中文 */
    reason_labels: Record<ReasonCode, string>
    /** 开仓原因代码 → 开仓类型（为什么开、打算怎么平） */
    entry_types: Record<ReasonCode, EntryType>
    /** strategy_indicators 中的字段说明 */
    indicator_labels: IndicatorLabel[]
  }
  /** 多单、空单各算各的汇总，不合计 */
  books: { side: BookSide; summary: ReportSummary }[]
  round_trips: RoundTrip[]
  operations: BacktestTrade[]
  /** 区间最后一天收盘产生、尚未成交的信号 */
  pending_signals: PendingSignal[]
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
    plan: t.plan ?? null,
    indicators: snapshot(byTime.get(t.signal_time)),
  }
}

/** 空单一天的借币利息，按当天收盘市值计算（与后端一致）；多单为 0 */
function dailyInterest(entry: BacktestTrade, price: number, shortRate: number) {
  return entry.action === 'short' ? (entry.quantity * price * shortRate) / 365 : 0
}

/** 空单一天收到的资金费（每 8 小时结算一次，共 3 次），负数为付出；多单为 0 */
function dailyFunding(entry: BacktestTrade, price: number, fundingRate: number) {
  return entry.action === 'short' ? entry.quantity * price * fundingRate * 3 : 0
}

/** 按 price 平掉该仓位、扣除手续费后到手的资金；空单为 保证金 + 开平价差 + holding（资金费 - 利息） */
function closeValue(entry: BacktestTrade, price: number, feeRate: number, holding: number) {
  const fee = entry.quantity * price * feeRate
  return entry.action === 'short'
    ? Math.max(0, entry.quantity * (2 * entry.price - price) - fee + holding)
    : entry.quantity * price - fee
}

function buildRoundTrips(result: BacktestResult, klines: KlineWithIndicators[]) {
  const byTime = new Map(klines.map((k) => [k.start_time, k]))
  const last = klines[klines.length - 1]
  const { fee_rate: feeRate, short_rate: shortRate, funding_rate: fundingRate } = result.summary
  const trips: RoundTrip[] = []
  const ops = result.trades
  for (let i = 0; i < ops.length; i++) {
    const buy = ops[i]!
    if (!isEntry(buy.action)) continue
    // 多空两本账的操作交错排列，平仓是同一本账里的下一个操作
    const next = ops.slice(i + 1).find((t) => sideOf(t.action) === sideOf(buy.action))
    const sell = next && !isEntry(next.action) ? next : null
    const short = buy.action === 'short'
    const endTime = sell?.time ?? last?.start_time ?? buy.time
    const endPrice = sell?.price ?? last?.close_price ?? buy.price
    // 开仓在成交日开盘成交，持仓期间从成交日算起；市价平仓在开盘成交，平仓当天不计入，
    // 止损发生在盘中（信号日即成交日），当天计入；未平仓计到区间最后一天
    const sellIntraday = !sell || sell.signal_time === sell.time
    const held = klines.filter(
      (k) =>
        k.start_time >= buy.time &&
        (sellIntraday ? k.start_time <= endTime : k.start_time < endTime),
    )
    const maxHigh = held.length ? Math.max(...held.map((k) => k.high_price)) : null
    const minLow = held.length ? Math.min(...held.map((k) => k.low_price)) : null
    // 未平仓按最后收盘价平仓估算，扣除平仓手续费
    const favorable = short ? minLow : maxHigh
    const adverse = short ? maxHigh : minLow
    const moveRate = (p: number) => round((short ? -1 : 1) * (p / buy.price - 1))!
    const interest =
      sell?.interest ??
      held.reduce((sum, k) => sum + dailyInterest(buy, k.close_price, shortRate), 0)
    const funding =
      sell?.funding ??
      held.reduce((sum, k) => sum + dailyFunding(buy, k.close_price, fundingRate), 0)
    const exitFee = sell?.fee ?? buy.quantity * endPrice * feeRate
    const proceeds = sell?.amount ?? closeValue(buy, endPrice, feeRate, funding - interest)
    trips.push({
      no: trips.length + 1,
      side: short ? 'short' : 'long',
      status: sell ? 'closed' : 'open',
      entry: leg(buy, byTime),
      exit: sell ? leg(sell, byTime) : null,
      quantity: buy.quantity,
      cost: round(buy.amount, 2)!,
      fee: round(buy.fee + exitFee, 4)!,
      interest: round(interest, 4)!,
      funding: round(funding, 4)!,
      holding_days: Math.round((endTime - buy.time) / DAY_MS),
      profit: round(proceeds - buy.amount, 2)!,
      profit_rate: round(proceeds / buy.amount - 1)!,
      max_high: maxHigh,
      max_favorable_rate: favorable === null ? null : moveRate(favorable),
      min_low: minLow,
      max_adverse_rate: adverse === null ? null : moveRate(adverse),
    })
  }
  return trips
}

function buildDaily(result: BacktestResult, klines: KlineWithIndicators[]) {
  const { fee_rate: feeRate, short_rate: shortRate, funding_rate: fundingRate } = result.summary
  // 多空都有操作、当天止损时同一天有多个操作
  const opsByTime = new Map<number, BacktestTrade[]>()
  for (const t of result.trades) {
    opsByTime.set(t.time, [...(opsByTime.get(t.time) ?? []), t])
  }
  // 每本账各自的资金和持仓；holding 为当前空单累计的 资金费 - 利息
  const books = new Map(
    result.books.map((b) => [
      b.side,
      {
        cash: b.summary.initial_capital,
        position: undefined as BacktestTrade | undefined,
        holding: 0,
        peak: b.summary.initial_capital,
      },
    ]),
  )
  const rows = toKlineRows(klines)
  return klines.map<DailyRow>((k, i) => {
    const ops = opsByTime.get(k.start_time) ?? []
    for (const op of ops) {
      const book = books.get('both') ?? books.get(sideOf(op.action))
      if (!book) continue
      book.position = isEntry(op.action) ? op : undefined
      book.cash = op.amount
      book.holding = 0
    }
    const equities: DailyRow['books'] = {}
    const held: Side[] = []
    for (const [side, book] of books) {
      const { position } = book
      let equity = book.cash
      if (position) {
        held.push(sideOf(position.action))
        book.holding +=
          dailyFunding(position, k.close_price, fundingRate) -
          dailyInterest(position, k.close_price, shortRate)
        // 持仓时按当天收盘价平仓（扣平仓手续费）计算权益
        equity = closeValue(position, k.close_price, feeRate, book.holding)
      }
      book.peak = Math.max(book.peak, equity)
      equities[side] = { equity: round(equity, 2)!, drawdown: round(equity / book.peak - 1)! }
    }
    const regime = regimeAt(result.regimes, k.start_time)
    return {
      ...rows[i]!,
      regime: regime?.regime ?? null,
      position: held.length > 1 ? 'both' : (held[0] ?? 'flat'),
      actions: ops.map((op) => op.action),
      books: equities,
    }
  })
}

function buildSummary(
  { side, summary }: BacktestResult['books'][number],
  result: BacktestResult,
  trips: RoundTrip[],
  daily: DailyRow[],
  klines: KlineWithIndicators[],
): ReportSummary {
  const closed = trips.filter((t) => (side === 'both' || t.side === side) && t.status === 'closed')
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
    ...summary,
    avg_profit_rate: avg(closed, (t) => t.profit_rate),
    avg_win_rate: avg(wins, (t) => t.profit_rate),
    avg_loss_rate: avg(losses, (t) => t.profit_rate),
    profit_factor: grossLoss > 0 ? round(grossWin / grossLoss, 4) : null,
    max_consecutive_losses: maxStreak,
    avg_holding_days: avg(closed, (t) => t.holding_days),
    buy_and_hold_return_rate:
      first && last ? round(last.close_price / first.close_price - 1) : null,
    max_drawdown: Math.min(0, ...daily.map((d) => d.books[side]?.drawdown ?? 0)),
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
      notes: [
        '数据源为币安现货日K线，日期按 UTC 切分',
        `策略：${result.market_label}策略「${result.strategy}」，规则见 strategy.rules，复刻说明见 strategy.notes`,
        '所有比率字段均为小数，例如 0.05 表示 5%',
        `信号在K线收盘时产生，市价单在次日开盘价成交（与 TradingView 一致）；开平各收 ${result.summary.fee_rate} 手续费，所有收益/权益均为扣费后净值；未计滑点`,
        'strategy_indicators 为策略自身使用的 TradingView 口径指标（字段见 strategy.indicator_labels），MACD 柱 delta = MACD - signal',
        'daily 及 indicators 为通用指标：MACD 柱为国内口径 2*(DIF-DEA)，BOLL(20,2) 为固定 2 倍标准差',
        `交易方向：${{ both: '多空都做', long: '只做多', short: '只做空' }[result.direction]}；市场阶段：${REGIME_FILTER_LABELS[result.regime]}${result.regime === 'all' ? '' : '（只在该阶段开仓，平仓规则不变，可能在其他阶段平仓）'}；单子类型：${setupLabel(result.setups, result.entry_types)}；止损：${result.stop_loss ? `${+(result.stop_loss * 100).toFixed(3)}%` : '无'}；空单按 1 倍、不加杠杆计算，资金费率每 8 小时 ${+(result.summary.funding_rate * 100).toFixed(4)}%（固定值，正数空单收钱、负数付钱），${result.summary.short_rate ? `借币年利率 ${+(result.summary.short_rate * 100).toFixed(3)}%，每天计息、平仓时扣除` : '未计借币利息'}`,
        result.capital_mode === 'shared'
          ? '多单和空单共用一笔资金轮流用，同时只持有一笔，盈利一起复利；汇总见 books 和 daily.books'
          : '多单和空单是两本独立的账，各用自己的初始资金，互不影响：收益率、胜率、回撤都各算各的（见 books 和 daily.books），不合计',
        'round_trips 为配对后的完整交易，status=open 表示区间结束时仍持仓，profit 为浮动收益',
      ],
    },
    strategy: {
      id: result.strategy_id,
      name: result.strategy,
      market: result.market,
      market_label: result.market_label,
      rules: result.rules,
      params: {
        fee_rate: result.summary.fee_rate,
        stop_loss: result.stop_loss,
        direction: result.direction,
        capital_mode: result.capital_mode,
        regime: result.regime,
        setups: result.setups ?? [],
        options: result.options,
      },
      notes: result.notes,
      reason_labels: result.reason_labels,
      entry_types: result.entry_types ?? {},
      indicator_labels: result.indicator_labels,
    },
    books: result.books.map((b) => ({
      side: b.side,
      summary: buildSummary(b, result, roundTrips, daily, klines),
    })),
    round_trips: roundTrips,
    operations: result.trades,
    pending_signals: result.pending_signals,
    regimes: result.regimes,
    daily,
    field_notes: {
      'books.summary.total_return_rate': '这本账已平仓交易的总收益率（复利，满仓滚动）',
      'books.summary.equity_return_rate': '含未平仓浮动盈亏的总收益率',
      'books.summary.win_rate': '盈利笔数 / 已平仓笔数（按扣费后净收益判断盈亏）',
      'books.summary.total_fee': '累计支付的手续费',
      'books.summary.funding_rate': '做空资金费率（每 8 小时），正数空单收钱、负数付钱',
      'books.summary.total_funding': '累计收到的资金费，负数为付出，含未平仓部分',
      'books.summary.short_rate': '借币年利率，按持仓市值每天计息',
      'books.summary.total_interest': '累计借币利息，含未平仓部分',
      'books.summary.max_drawdown': '每日收盘权益相对历史最高点的最大回撤（负数）',
      'round_trips.max_favorable_rate': '持仓期间相对开仓价的最大浮盈，可判断是否平得太晚',
      'round_trips.max_adverse_rate': '持仓期间相对开仓价的最大浮亏，可判断止损是否合适',
      'round_trips.entry.plan':
        '开仓时的压力位（空单为支撑位）、认错位、盈亏比，按信号当天收盘价估算，仅供参考；ratio 为盈亏比，算不出时为 null',
      'round_trips.*.signal_date': '产生信号的日期；市价单在次日开盘成交，止损单在当日盘中成交',
      ...Object.fromEntries(
        result.indicator_labels.map((l) => [`strategy_indicators.${l.key}`, l.label]),
      ),
      ...Object.fromEntries(Object.entries(KLINE_FIELD_NOTES).map(([k, v]) => [`daily.${k}`, v])),
      'regimes.change_rate': '该阶段首根开盘到末根收盘的涨跌幅',
      'daily.regime': '当天的市场阶段：bull=牛市，bear=熊市，range=震荡市，unknown=数据不足',
      'daily.books.*.equity':
        '多单账(long)、空单账(short)，或共用资金(both)当天收盘后各自的权益（持仓时按收盘价平仓并扣手续费估算）',
      'daily.books.*.drawdown': '该账权益相对自己历史最高点的回撤',
      reason_code: Object.entries(result.reason_labels)
        .map(([k, v]) => `${k}=${v}`)
        .join('; '),
      'strategy.entry_types':
        '开仓原因代码对应的开仓类型：label 为类型名，why 说明为什么开、打算怎么平',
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

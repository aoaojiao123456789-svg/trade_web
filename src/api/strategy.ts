import { request, type DailyKlineQuery } from './kline'

/** 买卖原因代码，由各策略定义，中文标签见 reason_labels */
export type ReasonCode = string

export type Market = 'bull' | 'range' | (string & {})

export interface StrategyOption {
  key: string
  label: string
  description: string
  default: boolean
}

export interface IndicatorLabel {
  key: string
  label: string
}

/** 买入类型：这笔为什么买、打算怎么卖，如「超跌单」 */
export interface EntryType {
  label: string
  why: string
}

/** 策略元信息（GET /v1/strategies） */
export interface StrategyInfo {
  id: string
  name: string
  market: Market
  market_label: string
  /** 原始脚本文件 */
  source: string
  description: string
  /** 复刻说明、与原脚本的差异 */
  notes: string[]
  options: StrategyOption[]
  reason_labels: Record<ReasonCode, string>
  /** 买入原因代码 → 买入类型 */
  entry_types: Record<ReasonCode, EntryType>
  /** 信号快照中的指标字段 */
  indicators: IndicatorLabel[]
  warmup_bars: number
}

export interface StrategyRules {
  indicators: string
  buy: string
  sell: string
  execution: string
}

/** 信号K线的价格与策略指标（数据不足的指标缺省），字段见 indicator_labels */
export type StrategyIndicators = Record<string, number>

export interface BacktestTrade {
  action: 'buy' | 'sell'
  /** 成交日（开盘时间，毫秒） */
  time: number
  /** 信号日：市价单为成交前一天收盘，止损单为成交当天 */
  signal_time: number
  /** 成交价：市价单为成交日开盘价，止损单为止损价（跳空时为开盘价） */
  price: number
  /** 买入为扣费后到手数量 */
  quantity: number
  /** 资金变动：买入为花费资金（含手续费），卖出为扣费后到手资金 */
  amount: number
  /** 本次手续费 */
  fee: number
  reason_code: ReasonCode
  reason: string
  indicators: StrategyIndicators
  /** 本笔净收益（已扣双边手续费），仅卖出有值 */
  profit: number | null
  /** 本笔净收益率，仅卖出有值 */
  profit_rate: number | null
}

export interface BacktestSummary {
  initial_capital: number
  /** 单边手续费率 */
  fee_rate: number
  /** 累计手续费 */
  total_fee: number
  /** 已平仓后的资金（不含未平仓浮动盈亏） */
  final_capital: number
  total_profit: number
  total_return_rate: number
  trade_count: number
  win_count: number
  win_rate: number
  holding: boolean
  floating_profit: number
  floating_profit_rate: number
  /** 期末权益（含浮动盈亏） */
  equity: number
  equity_return_rate: number
}

/** 区间最后一天收盘产生、将在下一天开盘执行的信号 */
export interface PendingSignal {
  action: 'buy' | 'sell'
  reason_code: ReasonCode
  reason: string
  signal_time: number
  indicators: StrategyIndicators
}

/** 区间内一段连续处于同一市场阶段的K线 */
export interface RegimeSegment {
  regime: 'bull' | 'bear' | 'range' | 'unknown'
  label: string
  /** 首根K线开盘时间（毫秒） */
  start_time: number
  /** 末根K线开盘时间（毫秒） */
  end_time: number
  days: number
  /** 首根开盘到末根收盘的涨跌幅 */
  change_rate: number
}

export interface BacktestResult {
  strategy_id: string
  strategy: string
  market: Market
  market_label: string
  notes: string[]
  rules: StrategyRules
  /** 本次回测各开关的取值 */
  options: Record<string, boolean>
  reason_labels: Record<ReasonCode, string>
  /** 买入原因代码 → 买入类型 */
  entry_types: Record<ReasonCode, EntryType>
  indicator_labels: IndicatorLabel[]
  symbol: string
  start_time: number
  end_time: number
  trades: BacktestTrade[]
  summary: BacktestSummary
  pending_signal: PendingSignal | null
  /** 区间内的市场阶段，按时间升序 */
  regimes: RegimeSegment[]
}

export interface BacktestQuery extends DailyKlineQuery {
  strategyId: string
  /** 初始资金，默认 10000 */
  capital?: number
  /** 单边手续费率，默认 0.001 */
  feeRate?: number
  /** 开启的策略开关 */
  options?: string[]
}

export async function fetchStrategies(signal?: AbortSignal) {
  return (await request<StrategyInfo[] | null>('/v1/strategies', null, signal)) ?? []
}

export function fetchBacktest(query: BacktestQuery, signal?: AbortSignal) {
  const extra: Record<string, string> = { strategy: query.strategyId }
  if (query.capital !== undefined) extra.capital = String(query.capital)
  if (query.feeRate !== undefined) extra.fee_rate = String(query.feeRate)
  if (query.options?.length) extra.options = query.options.join(',')
  return request<BacktestResult>('/v1/strategy/backtest', query, signal, extra)
}

/** 某根K线（开盘时间，毫秒）所处的市场阶段 */
export function regimeAt(regimes: RegimeSegment[], time: number) {
  return regimes.find((s) => time >= s.start_time && time <= s.end_time)
}

const REGIME_TAGS: Partial<Record<RegimeSegment['regime'], string>> = {
  bull: '牛',
  bear: '熊',
  range: '震',
}

/** K线图上买入标记下方的阶段文字，取信号日（决定买入的那天）所处的市场阶段，如「【震】」；数据不足时为空 */
export function buyRegimeTag(trade: BacktestTrade, regimes: RegimeSegment[]) {
  const regime = regimeAt(regimes, trade.signal_time)
  const tag = regime && REGIME_TAGS[regime.regime]
  return tag ? `【${tag}】` : ''
}

/** 买入操作或待买入信号的买入类型；卖出、未知代码返回 undefined */
export function entryType(
  types: Record<ReasonCode, EntryType> | undefined,
  signal: Pick<BacktestTrade, 'action' | 'reason_code'>,
) {
  return signal.action === 'buy' ? types?.[signal.reason_code] : undefined
}

/** 原因代码的中文标签，未知代码原样返回 */
export function reasonLabel(labels: Record<ReasonCode, string>, code: ReasonCode) {
  return labels[code] ?? code
}

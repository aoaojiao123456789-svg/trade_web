import { request, type DailyKlineQuery } from './kline'
import { formatPercent, formatPrice, toUtcDate } from '@/utils/format'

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

/** 交易方向：both 多空都做，long 只做多，short 只做空 */
export type Direction = 'both' | 'long' | 'short'

/** 阶段筛选：只在该市场阶段开仓，all 为不限 */
export type RegimeFilter = 'all' | 'bull' | 'range' | 'bear'

export const REGIME_FILTER_LABELS: Record<RegimeFilter, string> = {
  all: '全部阶段',
  bull: '只看牛市',
  range: '只看震荡市',
  bear: '只看熊市',
}

/** buy 开多，sell 平多，short 开空，cover 平空 */
export type TradeAction = 'buy' | 'sell' | 'short' | 'cover'

export const ACTION_LABELS: Record<TradeAction, string> = {
  buy: '买入',
  sell: '卖出',
  short: '开空',
  cover: '平空',
}

export const isEntry = (action: TradeAction) => action === 'buy' || action === 'short'

/** 开仓类型：这笔为什么开、打算怎么平，如「超跌单」 */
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
  /** 开仓原因代码 → 开仓类型 */
  entry_types: Record<ReasonCode, EntryType>
  /** 信号快照中的指标字段 */
  indicators: IndicatorLabel[]
  warmup_bars: number
  /** 支持的方向 */
  directions: Direction[]
  /** 可以单独筛选回测的各类单子，按阶段分组；不支持筛选的策略为空 */
  setups: RuleGroup[] | null
}

/** 一类单子的开仓、平仓规则 */
export interface Setup {
  /** 对应的开仓原因代码 */
  code: ReasonCode
  side: 'long' | 'short'
  label: string
  /** 开仓条件，须同时满足 */
  entry: string[]
  /** 平仓条件，满足任一条即可 */
  exit: string[]
}

/** 一个市场阶段下的各类单子 */
export interface RuleGroup {
  market: Market
  label: string
  /** 怎么判断处于该阶段 */
  when: string
  setups: Setup[]
}

/** 对多类单子都适用的规则，side 为只与该方向有关 */
export interface CommonRule {
  side: Direction
  text: string
}

export interface StrategyRules {
  groups: RuleGroup[]
  common: CommonRule[]
  /** 用到的指标及参数 */
  indicators: string
  /** 不止损时为空 */
  stop_loss: string
  execution: string
}

/** 信号K线的价格与策略指标（数据不足的指标缺省），字段见 indicator_labels */
export type StrategyIndicators = Record<string, number>

/** 开仓时的压力位（空单为支撑位）、认错位、盈亏比，按信号当天收盘价估算，仅供参考 */
export interface TradePlan {
  /** 依次为压力位、认错位、盈亏比的说明 */
  lines: string[]
  /** 盈亏比，算不出时为 null */
  ratio: number | null
}

export interface BacktestTrade {
  action: TradeAction
  /** 成交日（开盘时间，毫秒） */
  time: number
  /** 信号日：市价单为成交前一天收盘，止损单为成交当天 */
  signal_time: number
  /** 成交价：市价单为成交日开盘价，止损单为止损价（跳空时为开盘价） */
  price: number
  /** 开仓为扣费后的数量 */
  quantity: number
  /** 资金变动：开仓为投入资金（含手续费，空单为保证金），平仓为扣费后到手资金 */
  amount: number
  /** 本次手续费 */
  fee: number
  /** 空单平仓时扣除的借币利息，其余为 0 */
  interest: number
  /** 空单平仓时结算的资金费，正数为收到、负数为付出，其余为 0 */
  funding: number
  reason_code: ReasonCode
  reason: string
  indicators: StrategyIndicators
  /** 本笔净收益（已计双边手续费、资金费和借币利息），仅平仓有值 */
  profit: number | null
  /** 本笔净收益率，仅平仓有值 */
  profit_rate: number | null
  /** 仅开仓有值 */
  plan?: TradePlan | null
}

/** 多单账或空单账 */
export type Side = 'long' | 'short'

/** 一本账的方向；多空共用一笔资金时为 both */
export type BookSide = Side | 'both'

export const SIDE_LABELS: Record<BookSide, string> = {
  long: '多单',
  short: '空单',
  both: '共用资金',
}

/** 资金方式：多空各自独立，或共用一笔钱轮流用 */
export type CapitalMode = 'separate' | 'shared'

export const sideOf = (action: TradeAction): Side =>
  action === 'buy' || action === 'sell' ? 'long' : 'short'

/** 一本账：各自独立时只做一个方向，共用资金时多空都在这本账里 */
export interface BacktestBook {
  side: BookSide
  summary: BacktestSummary
}

export interface BacktestSummary {
  initial_capital: number
  /** 单边手续费率 */
  fee_rate: number
  /** 累计手续费 */
  total_fee: number
  /** 借币年利率 */
  short_rate: number
  /** 累计借币利息，含未平仓部分 */
  total_interest: number
  /** 做空资金费率（每 8 小时） */
  funding_rate: number
  /** 累计收到的资金费，负数为付出，含未平仓部分 */
  total_funding: number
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
  action: TradeAction
  reason_code: ReasonCode
  reason: string
  signal_time: number
  /** 仅开仓有值 */
  plan?: TradePlan | null
  indicators: StrategyIndicators
}

/** 持仓期间新出现的开仓信号：没有成交，不计入交易和收益，只供展示 */
export interface HeldSignal {
  action: TradeAction
  reason_code: ReasonCode
  reason: string
  signal_time: number
  /** 持仓期间连续出现的天数 */
  days: number
  plan?: TradePlan | null
  /** 如果当时跟了，按规则的卖点；还没到卖点时为空 */
  exit?: HeldExit | null
  /** 跟了且还没卖出时，到最后收盘的收益率（扣费后）；还没成交时为空 */
  hold_rate?: number | null
}

/** 跟了持仓期间的信号后，按规则平仓的那一天；下一天开盘才成交时 time、price、profit_rate 为空 */
export interface HeldExit {
  action: TradeAction
  reason_code: ReasonCode
  reason: string
  signal_time: number
  time: number | null
  price: number | null
  profit_rate: number | null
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
  /** 开仓原因代码 → 开仓类型 */
  entry_types: Record<ReasonCode, EntryType>
  indicator_labels: IndicatorLabel[]
  symbol: string
  start_time: number
  end_time: number
  /** 多空两本账合在一起，按成交时间排列 */
  trades: BacktestTrade[]
  /** 各本账合计 */
  summary: BacktestSummary
  /** 多单、空单各自的汇总，互相独立；只含本次回测的方向；共用资金时只有一本 */
  books: BacktestBook[]
  capital_mode: CapitalMode
  /** 待执行信号；多单、空单可能各有一个 */
  pending_signals: PendingSignal[]
  /** 持仓期间新出现的开仓信号，按时间升序 */
  held_signals: HeldSignal[]
  direction: Direction
  /** 本次回测只在该市场阶段开仓，all 为不限 */
  regime: RegimeFilter
  /** 本次回测只开这几类单子（开仓原因代码），空为不限 */
  setups: ReasonCode[]
  /** 止损比例，0 表示不止损 */
  stop_loss: number
  /** 区间内的市场阶段，按时间升序 */
  regimes: RegimeSegment[]
}

export interface BacktestQuery extends DailyKlineQuery {
  strategyId: string
  /** 多单的初始资金，默认 10000 */
  longCapital?: number
  /** 空单的初始资金，与多单互相独立，默认 10000 */
  shortCapital?: number
  /** 资金方式，默认 separate */
  capitalMode?: CapitalMode
  /** 共用资金时的初始资金，默认 20000 */
  capital?: number
  /** 单边手续费率，默认 0.001 */
  feeRate?: number
  /** 交易方向，默认 both */
  direction?: Direction
  /** 只在该市场阶段开仓，默认不限 */
  regime?: RegimeFilter
  /** 只开这几类单子，空为不限 */
  setups?: ReasonCode[]
  /** 止损比例，0 为不止损，默认由后端决定 */
  stopLoss?: number
  /** 做空资金费率（每 8 小时），正数空单收钱、负数付钱，默认由后端决定 */
  fundingRate?: number
  /** 借币年利率，0 为不计利息，默认由后端决定 */
  shortRate?: number
  /** 开启的策略开关 */
  options?: string[]
}

export async function fetchStrategies(signal?: AbortSignal) {
  return (await request<StrategyInfo[] | null>('/v1/strategies', null, signal)) ?? []
}

export function fetchBacktest(query: BacktestQuery, signal?: AbortSignal) {
  const extra: Record<string, string> = { strategy: query.strategyId }
  if (query.longCapital !== undefined) extra.long_capital = String(query.longCapital)
  if (query.shortCapital !== undefined) extra.short_capital = String(query.shortCapital)
  if (query.capitalMode) extra.capital_mode = query.capitalMode
  if (query.capital !== undefined) extra.capital = String(query.capital)
  if (query.feeRate !== undefined) extra.fee_rate = String(query.feeRate)
  if (query.direction) extra.direction = query.direction
  if (query.regime) extra.regime = query.regime
  if (query.setups?.length) extra.setup = query.setups.join(',')
  if (query.stopLoss !== undefined) extra.stop_loss = String(query.stopLoss)
  if (query.fundingRate !== undefined) extra.funding_rate = String(query.fundingRate)
  if (query.shortRate !== undefined) extra.short_rate = String(query.shortRate)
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

/** K线图上开仓标记旁的阶段文字，取信号日（决定开仓的那天）所处的市场阶段，如「【震】」；数据不足时为空 */
export function buyRegimeTag(trade: BacktestTrade, regimes: RegimeSegment[]) {
  const regime = regimeAt(regimes, trade.signal_time)
  const tag = regime && REGIME_TAGS[regime.regime]
  return tag ? `【${tag}】` : ''
}

/** 开仓操作或待开仓信号的类型；平仓、未知代码返回 undefined */
export function entryType(
  types: Record<ReasonCode, EntryType> | undefined,
  signal: Pick<BacktestTrade, 'action' | 'reason_code'>,
) {
  return isEntry(signal.action) ? types?.[signal.reason_code] : undefined
}

/** 原因代码的中文标签，未知代码原样返回 */
export function reasonLabel(labels: Record<ReasonCode, string>, code: ReasonCode) {
  return labels[code] ?? code
}

/** 把原因文字末尾的「⚠ 提醒」拆出来，便于单独一行醒目显示；没有提醒时 tip 为空 */
export function splitReason(reason: string) {
  const at = reason.indexOf('⚠')
  if (at < 0) return { text: reason, tip: '' }
  return { text: reason.slice(0, at).replace(/。\s*$/, ''), tip: reason.slice(at) }
}

/**
 * 图上同一天的几个灰色卖点合成的文字，从上到下每项一行，如「卖」「+5%」或「卖」「3笔」。
 * 只写整数，免得和旁边的标记叠在一起，准确数字在图例里；还没成交时只写卖或平
 */
export function heldExitLines(exits: HeldExit[]) {
  const name = exits[0]?.action === 'cover' ? '平' : '卖'
  if (exits.length > 1) return [name, `${exits.length}笔`]
  const rate = exits[0]?.profit_rate ?? null
  if (rate === null) return [name]
  const percent = Math.round(rate * 100) || 0 // 去掉 -0
  return [name, `${percent > 0 ? '+' : ''}${percent}%`]
}

/** 持仓期间的信号如果当时跟了，结果怎样 */
export function heldOutcomeText(h: HeldSignal) {
  const verb = h.action === 'short' ? '平空' : '卖出'
  const now = h.hold_rate == null ? '' : `到最后一天收盘 ${formatPercent(h.hold_rate)}`
  if (h.exit?.time && h.exit.price !== null && h.exit.profit_rate !== null) {
    return `如果跟了：${toUtcDate(h.exit.time)} 以 ${formatPrice(h.exit.price)} ${verb}，${formatPercent(h.exit.profit_rate)}`
  }
  if (h.exit) return `如果跟了：下一个交易日开盘${verb}，${now}`
  return now ? `如果跟了：还没到${verb}的时候，${now}` : '如果跟了：还没成交'
}

import { request } from './kline'
import type { EntryType, ReasonCode, Side, TradePlan } from './strategy'

/** 最近的开仓信号；确认买入后不再出现在这里 */
export interface PositionSignal {
  side: Side
  code: ReasonCode
  reason: string
  /** 信号日线的开盘时间，毫秒 */
  signal_time: number
  plan: TradePlan | null
  /** pending 待确认，expired 已过期（仍可补录），skipped 不做 */
  status: 'pending' | 'expired' | 'skipped'
  /** 「不做」的记录，用于撤销 */
  skip_id: number
  /** 次日开盘价，补录时参考；次日还没收盘时为 null */
  next_open: number | null
  /** 该方向已有持仓，再做就是加仓 */
  adding: boolean
  /** 加仓时的历史表现，仅 adding 时有 */
  add_note: string
  /** 同一类信号连续出现的第几天，从 1 开始 */
  streak: number
  tip: string
}

export interface PositionLevels {
  /** 当天的压力位，空单为支撑位 */
  target: number | null
  target_name: string
  /** 到了就平仓；false 表示仅供参考 */
  fixed: boolean
  /** 离压力位还差多少，负数为已越过 */
  room: number | null
  fail: string
  stop_price: number
  stop_room: number
}

/** 按规则第一次该平仓的时间；fill_time、price、profit_rate 在还没成交时为 null */
export interface PositionAdvice {
  time: number
  code: ReasonCode
  reason: string
  fill_time: number | null
  price: number | null
  profit_rate: number | null
}

export interface Position {
  id: number
  side: Side
  status: 'holding' | 'closed'
  code: ReasonCode
  reason: string
  signal_time: number
  open_time: number
  open_price: number
  quantity: number
  close_time: number
  close_price: number
  note: string
  /** 持仓中为最近收盘价，已平仓为平仓价 */
  price: number
  /** 扣双边手续费，空单含估算的资金费 */
  profit: number
  profit_rate: number
  funding: number
  levels: PositionLevels | null
  /** 最近一次盘中碰到压力位但收盘没站住 */
  touch: { time: number; extreme: number; level: number } | null
  advice: PositionAdvice | null
  /** 已平仓但按规则还拿着时，到最近收盘的收益率 */
  hold_rate: number | null
}

/** 同方向各笔持仓的合计 */
export interface PositionTotal {
  side: Side
  count: number
  quantity: number
  avg_price: number
  cost: number
  profit: number
  profit_rate: number
  /** 全部按各自止损价平仓的盈亏，通常为负 */
  stop_profit: number
}

export interface PositionsResult {
  symbol: string
  /** 最近一根已收盘日线的开盘时间，0 为没有数据 */
  as_of: number
  close: number
  stop_loss: number
  fee_rate: number
  /** 新的在前 */
  signals: PositionSignal[]
  /** 同方向可以有多笔，各自跟踪 */
  holding: Position[]
  /** 多单、空单分开合计 */
  totals: PositionTotal[]
  /** 新的在前 */
  closed: Position[]
  entry_types: Record<ReasonCode, EntryType>
  reason_labels: Record<ReasonCode, string>
}

export interface PositionChanges {
  open: { side: Side; signal_time: number; time: number; price: number; quantity: number }
  close: { id: number; time: number; price: number; note: string }
  skip: { side: Side; signal_time: number }
  /** 撤销平仓 */
  reopen: { id: number }
  /** 删除记录，也用于撤销「不做」 */
  delete: { id: number }
}

export function fetchPositions(symbol: string, signal?: AbortSignal) {
  return request<PositionsResult>('/v1/positions', null, signal, { symbol })
}

/** 保存一次操作，返回最新的持仓页内容 */
export function changePosition<K extends keyof PositionChanges>(
  action: K,
  symbol: string,
  body: PositionChanges[K],
) {
  return request<PositionsResult>(`/v1/positions/${action}`, null, undefined, undefined, {
    symbol,
    ...body,
  })
}

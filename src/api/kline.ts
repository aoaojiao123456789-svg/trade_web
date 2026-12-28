export interface Kline {
  id: number
  start_time: number
  close_time: number
  symbol: string
  interval: string
  open_price: number
  close_price: number
  high_price: number
  low_price: number
  base_volume: number
  quote_volume: number
  taker_base_volume: number
  taker_quote_volume: number
  trade_count: number
}

/** 日K线 + 技术指标，指标未成形时为 null */
export interface KlineWithIndicators extends Kline {
  ma5: number | null
  ma10: number | null
  ma30: number | null
  ma60: number | null
  boll_upper: number | null
  boll_mid: number | null
  boll_lower: number | null
  dif: number | null
  dea: number | null
  /** MACD 柱，国内口径 2*(DIF-DEA) */
  macd: number | null
  k: number | null
  d: number | null
  j: number | null
}

export interface DailyKlineQuery {
  symbol: string
  /** 开盘时间下限，毫秒时间戳（含） */
  startTime?: number
  /** 开盘时间上限，毫秒时间戳（含） */
  endTime?: number
}

const API_BASE = import.meta.env.VITE_API_BASE ?? '/api'

export async function request<T>(
  path: string,
  query: DailyKlineQuery | null,
  signal?: AbortSignal,
  extra?: Record<string, string>,
  /** 有值时用 POST 以 JSON 提交 */
  json?: object,
): Promise<T> {
  const params = new URLSearchParams(extra)
  if (query) {
    params.set('symbol', query.symbol)
    if (query.startTime !== undefined) params.set('start_time', String(query.startTime))
    if (query.endTime !== undefined) params.set('end_time', String(query.endTime))
  }

  const resp = await fetch(`${API_BASE}${path}?${params}`, {
    signal,
    ...(json && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(json),
    }),
  })
  const body = await resp.json().catch(() => null)
  if (!resp.ok) {
    throw new Error(body?.msg || `请求失败: HTTP ${resp.status}`)
  }
  return body as T
}

export async function fetchDailyKlines(query: DailyKlineQuery, signal?: AbortSignal) {
  return (await request<Kline[] | null>('/v1/kline/1d', query, signal)) ?? []
}

/** 日K线及 MA(5/10/30/60)、BOLL(20,2)、MACD(12,26,9)、KDJ(9,3,3) */
export async function fetchDailyKlineIndicators(query: DailyKlineQuery, signal?: AbortSignal) {
  return (
    (await request<KlineWithIndicators[] | null>('/v1/kline/1d/indicators', query, signal)) ?? []
  )
}

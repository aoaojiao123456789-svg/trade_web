import type { KlineWithIndicators } from '@/api/kline'
import { toUtcDate } from './format'

export const round = (v: number | null | undefined, digits = 6) =>
  v === null || v === undefined || !Number.isFinite(v) ? null : Number(v.toFixed(digits))

/** 某一天的指标快照 */
export interface IndicatorSnapshot {
  close: number
  ma5: number | null
  ma10: number | null
  ma30: number | null
  ma60: number | null
  dif: number | null
  dea: number | null
  macd: number | null
  k: number | null
  d: number | null
  j: number | null
  boll_upper: number | null
  boll_mid: number | null
  boll_lower: number | null
  /** 收盘价相对 MA30 的偏离 = close/MA30 - 1 */
  close_vs_ma30: number | null
}

/** 导出用的一根日K线（含指标） */
export interface KlineRow extends IndicatorSnapshot {
  date: string
  open: number
  high: number
  low: number
  /** 当日涨跌幅 = 收盘 / 前一日收盘 - 1，首日为 null */
  change_rate: number | null
  /** 当日振幅 = (最高 - 最低) / 前一日收盘，首日为 null */
  amplitude: number | null
  /** 成交量（基础币） */
  volume: number
  /** 成交额（计价币） */
  quote_volume: number
  trade_count: number
}

export function snapshot(k: KlineWithIndicators | undefined): IndicatorSnapshot | null {
  if (!k) return null
  return {
    close: k.close_price,
    ma5: round(k.ma5, 2),
    ma10: round(k.ma10, 2),
    ma30: round(k.ma30, 2),
    ma60: round(k.ma60, 2),
    dif: round(k.dif, 2),
    dea: round(k.dea, 2),
    macd: round(k.macd, 2),
    k: round(k.k, 2),
    d: round(k.d, 2),
    j: round(k.j, 2),
    boll_upper: round(k.boll_upper, 2),
    boll_mid: round(k.boll_mid, 2),
    boll_lower: round(k.boll_lower, 2),
    close_vs_ma30: k.ma30 ? round(k.close_price / k.ma30 - 1) : null,
  }
}

/** 日K线（按时间升序）转为导出行 */
export function toKlineRows(klines: KlineWithIndicators[]): KlineRow[] {
  return klines.map((k, i) => {
    const prevClose = klines[i - 1]?.close_price
    return {
      date: toUtcDate(k.start_time),
      open: k.open_price,
      high: k.high_price,
      low: k.low_price,
      change_rate: prevClose ? round(k.close_price / prevClose - 1) : null,
      amplitude: prevClose ? round((k.high_price - k.low_price) / prevClose) : null,
      volume: round(k.base_volume, 4)!,
      quote_volume: round(k.quote_volume, 2)!,
      trade_count: k.trade_count,
      ...snapshot(k)!,
    }
  })
}

/** K线/指标字段说明，供导出文件附带给 AI 阅读 */
export const KLINE_FIELD_NOTES: Record<string, string> = {
  date: '日期（UTC），一根日线覆盖 UTC 当天 00:00~23:59，即北京时间当天 08:00 至次日 07:59',
  'open/high/low/close': '开盘/最高/最低/收盘价（USDT）',
  change_rate: '当日涨跌幅 = 收盘 / 前一日收盘 - 1',
  amplitude: '当日振幅 = (最高 - 最低) / 前一日收盘',
  'volume/quote_volume': '成交量（基础币）/ 成交额（USDT）',
  'ma5/ma10/ma30/ma60': '收盘价简单移动平均',
  close_vs_ma30: '收盘价相对 MA30 的偏离，正数表示在 MA30 之上',
  'dif/dea/macd': 'MACD(12,26,9)，macd 柱为国内口径 2*(DIF-DEA)',
  'k/d/j': 'KDJ(9,3,3)',
  'boll_upper/boll_mid/boll_lower': 'BOLL(20,2)，标准差为总体标准差',
  null: '指标数据不足尚未成形时为 null',
}

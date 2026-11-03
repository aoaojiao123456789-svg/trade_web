const DAY_MS = 24 * 60 * 60 * 1000

/** 后端日线数据起始日期（与 trade_server 的 klineSyncStartTime 一致） */
export const MIN_DATE = '2017-08-17'

/** 毫秒时间戳 -> UTC 日期 yyyy-MM-dd（币安日线按 UTC 0 点切分） */
export function toUtcDate(ms: number) {
  return new Date(ms).toISOString().slice(0, 10)
}

/** UTC 日期 yyyy-MM-dd -> 当天 0 点毫秒时间戳 */
export function utcDateToMs(date: string) {
  return Date.parse(`${date}T00:00:00Z`)
}

/** 今天往前 n 天的 UTC 日期 */
export function utcDaysAgo(days: number) {
  return toUtcDate(Date.now() - days * DAY_MS)
}

export function formatPrice(v: number) {
  return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export function formatCompact(v: number) {
  return v.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 2 })
}

export function formatPercent(v: number) {
  const sign = v > 0 ? '+' : ''
  return `${sign}${(v * 100).toFixed(2)}%`
}

/** 指标值，null 显示为 - */
export function formatIndicator(v: number | null | undefined, digits = 2) {
  return v === null || v === undefined ? '-' : v.toFixed(digits)
}

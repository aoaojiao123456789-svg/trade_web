import { describe, it, expect } from 'vitest'
import type { KlineWithIndicators } from '@/api/kline'
import { buildKlineExport } from '@/utils/klineExport'

const DAY = 86400000
const T0 = Date.UTC(2026, 0, 1)

function kline(i: number, open: number, high: number, low: number, close: number) {
  return {
    id: i,
    start_time: T0 + i * DAY,
    close_time: T0 + (i + 1) * DAY - 1,
    symbol: 'BTCUSDT',
    interval: '1d',
    open_price: open,
    high_price: high,
    low_price: low,
    close_price: close,
    base_volume: 1.23456789,
    quote_volume: 100,
    taker_base_volume: 0,
    taker_quote_volume: 0,
    trade_count: 10,
    ma5: null,
    ma10: null,
    ma30: i === 2 ? 100 : null,
    ma60: null,
    boll_upper: null,
    boll_mid: null,
    boll_lower: null,
    dif: 1.23456,
    dea: null,
    macd: null,
    k: null,
    d: null,
    j: null,
  } satisfies KlineWithIndicators
}

describe('buildKlineExport', () => {
  // 收盘 100 → 120 → 90：涨 20%、跌 25%，最大回撤 -25%
  const data = buildKlineExport('BTCUSDT', '2026-01-01', '2026-01-03', [
    kline(0, 95, 105, 90, 100),
    kline(1, 100, 125, 98, 120),
    kline(2, 120, 121, 88, 90),
  ])

  it('逐日计算涨跌幅、振幅并保留指标', () => {
    const [d0, d1, d2] = data.klines
    expect(d0).toMatchObject({ date: '2026-01-01', change_rate: null, amplitude: null })
    expect(d1!.change_rate).toBeCloseTo(0.2)
    expect(d1!.amplitude).toBeCloseTo(0.27)
    expect(d2!.change_rate).toBeCloseTo(-0.25)
    expect(d2!.close_vs_ma30).toBeCloseTo(-0.1)
    expect(d0!.dif).toBe(1.23)
    expect(d0!.volume).toBe(1.2346)
  })

  it('区间概况', () => {
    expect(data.meta).toMatchObject({
      symbol: 'BTCUSDT',
      start_date: '2026-01-01',
      end_date: '2026-01-03',
      count: 3,
    })
    expect(data.summary).toMatchObject({ open: 95, close: 90, high: 125, low: 88 })
    expect(data.summary.change_rate).toBeCloseTo(90 / 95 - 1, 6)
    expect(data.summary.max_drawdown).toBeCloseTo(-0.25)
    expect(data.summary.up_days).toBe(1)
    expect(data.summary.down_days).toBe(1)
    expect(Object.keys(data.field_notes)).toContain('change_rate')
  })

  it('空数据', () => {
    const empty = buildKlineExport('BTCUSDT', '2026-01-01', '2026-01-03', [])
    expect(empty.meta.count).toBe(0)
    expect(empty.summary.max_drawdown).toBeNull()
    expect(empty.meta.start_date).toBe('2026-01-01')
  })
})

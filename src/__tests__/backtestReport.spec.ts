import { describe, it, expect } from 'vitest'
import type { KlineWithIndicators } from '@/api/kline'
import type { BacktestResult } from '@/api/strategy'
import { buildBacktestReport } from '@/utils/backtestReport'

const DAY = 86400000
const T0 = Date.UTC(2026, 0, 1)

function kline(i: number, close: number, high = close, low = close): KlineWithIndicators {
  return {
    id: i,
    start_time: T0 + i * DAY,
    close_time: T0 + (i + 1) * DAY - 1,
    symbol: 'BTCUSDT',
    interval: '1d',
    open_price: close,
    close_price: close,
    high_price: high,
    low_price: low,
    base_volume: 1,
    quote_volume: close,
    taker_base_volume: 0,
    taker_quote_volume: 0,
    trade_count: 1,
    ma5: null,
    ma10: null,
    ma30: 100,
    ma60: null,
    boll_upper: null,
    boll_mid: null,
    boll_lower: null,
    dif: 1,
    dea: 0.5,
    macd: 1,
    k: 50,
    d: 50,
    j: 50,
  }
}

// 第1天100买入，持有期间最高130最低90，第3天120卖出；第4天110买入，区间结束仍持仓（最后收盘99）
const klines = [
  kline(0, 95),
  kline(1, 100),
  kline(2, 105, 130, 90),
  kline(3, 120),
  kline(4, 110),
  kline(5, 99),
]

const baseResult: Omit<BacktestResult, 'books'> = {
  strategy_id: 'bull_24x',
  strategy: 'test',
  market: 'bull',
  market_label: '牛市',
  notes: ['复刻说明'],
  rules: {
    indicators: 'i',
    groups: [
      {
        market: 'bull',
        label: '牛市',
        when: '均线多头排列',
        setups: [
          { code: 'bull_momentum', side: 'long', label: '追涨单', entry: ['上涨'], exit: ['下跌'] },
        ],
      },
    ],
    common: [],
    stop_loss: '',
    execution: '次日开盘价成交',
  },
  options: { protective_stops: false },
  reason_labels: { bull_momentum: '顺势追涨', bull_upper_tp: '牛市上轨止盈' },
  entry_types: { bull_momentum: { label: '追涨单', why: '顺势追涨' } },
  indicator_labels: [
    { key: 'close', label: '收盘' },
    { key: 'ma60', label: 'MA60' },
  ],
  symbol: 'BTCUSDT',
  start_time: T0,
  end_time: T0 + 5 * DAY,
  pending_signals: [],
  held_signals: [],
  close_points: [],
  direction: 'both',
  regime: 'all',
  setups: [],
  stop_loss: 0,
  regimes: [
    {
      regime: 'range',
      label: '震荡市',
      start_time: T0,
      end_time: T0 + 2 * DAY,
      days: 3,
      change_rate: 0.1,
    },
    {
      regime: 'bull',
      label: '牛市',
      start_time: T0 + 3 * DAY,
      end_time: T0 + 5 * DAY,
      days: 3,
      change_rate: -0.1,
    },
  ],
  capital_mode: 'separate',
  trades: [
    {
      action: 'buy',
      time: T0 + DAY,
      signal_time: T0 + DAY - DAY,
      indicators: { close: 100, ma60: 90 },
      price: 100,
      quantity: 10,
      amount: 1000,
      fee: 0,
      interest: 0,
      funding: 0,
      reason_code: 'bull_momentum',
      reason: 'b1',
      profit: null,
      profit_rate: null,
    },
    {
      action: 'sell',
      time: T0 + 3 * DAY,
      signal_time: T0 + 3 * DAY - DAY,
      indicators: { close: 100, ma60: 90 },
      price: 120,
      quantity: 10,
      amount: 1200,
      fee: 0,
      interest: 0,
      funding: 0,
      reason_code: 'bull_upper_tp',
      reason: 's1',
      profit: 200,
      profit_rate: 0.2,
    },
    {
      action: 'buy',
      time: T0 + 4 * DAY,
      signal_time: T0 + 4 * DAY - DAY,
      indicators: { close: 100, ma60: 90 },
      price: 110,
      quantity: 1200 / 110,
      amount: 1200,
      fee: 0,
      interest: 0,
      funding: 0,
      reason_code: 'bull_momentum',
      reason: 'b2',
      profit: null,
      profit_rate: null,
    },
  ],
  summary: {
    initial_capital: 1000,
    fee_rate: 0,
    total_fee: 0,
    short_rate: 0,
    total_interest: 0,
    funding_rate: 0,
    total_funding: 0,
    final_capital: 1200,
    total_profit: 200,
    total_return_rate: 0.2,
    trade_count: 1,
    win_count: 1,
    win_rate: 1,
    holding: true,
    floating_profit: (1200 / 110) * (99 - 110),
    floating_profit_rate: 99 / 110 - 1,
    equity: (1200 / 110) * 99,
    equity_return_rate: ((1200 / 110) * 99) / 1000 - 1,
  },
}

const result: BacktestResult = {
  ...baseResult,
  books: [{ side: 'long', summary: baseResult.summary }],
}

describe('buildBacktestReport', () => {
  const report = buildBacktestReport(result, klines)

  it('配对买卖为完整交易', () => {
    expect(report.round_trips).toHaveLength(2)
    const [t1, t2] = report.round_trips
    expect(t1).toMatchObject({
      status: 'closed',
      holding_days: 2,
      profit: 200,
      profit_rate: 0.2,
      max_high: 130,
      max_favorable_rate: 0.3,
      min_low: 90,
      max_adverse_rate: -0.1,
    })
    expect(t1!.entry.date).toBe('2026-01-02')
    expect(t1!.exit!.date).toBe('2026-01-04')
    // 指标快照取信号日（成交前一天）
    expect(t1!.entry.signal_date).toBe('2026-01-01')
    expect(t1!.entry.indicators?.close).toBe(95)
    expect(t1!.entry.strategy_indicators).toEqual({ close: 100, ma60: 90 })
    expect(t1!.exit!.signal_date).toBe('2026-01-03')
    expect(t2!.status).toBe('open')
    expect(t2!.exit).toBeNull()
    expect(t2!.profit_rate).toBeCloseTo(99 / 110 - 1, 6)
  })

  it('压力位、认错位、盈亏比随开仓记录导出', () => {
    const plan = { lines: ['压力位', '认错位', '盈亏比'], ratio: 0.5 }
    const [buy, ...rest] = result.trades
    const r = buildBacktestReport({ ...result, trades: [{ ...buy!, plan }, ...rest] }, klines)
    expect(r.round_trips[0]!.entry.plan).toEqual(plan)
    expect(r.round_trips[0]!.exit!.plan).toBeNull()
  })

  it('逐日计算仓位、权益和回撤', () => {
    const d = report.daily
    expect(d.map((x) => x.position)).toEqual(['flat', 'long', 'long', 'flat', 'long', 'long'])
    expect(d.map((x) => x.actions)).toEqual([[], ['buy'], [], ['sell'], ['buy'], []])
    expect(d.map((x) => x.regime)).toEqual(['range', 'range', 'range', 'bull', 'bull', 'bull'])
    expect(report.regimes).toHaveLength(2)
    expect(d[0]!.books.long!.equity).toBe(1000)
    expect(d[2]!.books.long!.equity).toBe(1050)
    expect(d[3]!.books.long!.equity).toBe(1200)
    expect(d[5]!.books.long!.equity).toBeCloseTo((1200 / 110) * 99, 2)
    expect(report.books[0]!.summary.max_drawdown).toBeCloseTo(99 / 110 - 1, 6)
  })

  it('汇总统计', () => {
    const s = report.books[0]!.summary
    expect(s.avg_profit_rate).toBeCloseTo(0.2)
    expect(s.max_consecutive_losses).toBe(0)
    expect(s.buy_and_hold_return_rate).toBeCloseTo(99 / 95 - 1, 6)
    expect(s.exit_reason_stats).toEqual([
      { reason_code: 'bull_upper_tp', label: '牛市上轨止盈', count: 1, wins: 1, total_profit: 200 },
    ])
    expect(report.meta.start_date).toBe('2026-01-01')
    expect(report.strategy.rules.execution).toContain('次日开盘')
    expect(report.strategy).toMatchObject({
      id: 'bull_24x',
      market_label: '牛市',
      params: { options: { protective_stops: false } },
      notes: ['复刻说明'],
    })
    expect(report.field_notes['strategy_indicators.ma60']).toBe('MA60')
  })
})

describe('buildBacktestReport 空单', () => {
  // 多单账 1000：第1天 100 买入，第3天 120 卖出；空单账 1200：第3天 120 开空，之后跌到 99，区间结束仍持有
  const [buy, sell] = result.trades
  const short = {
    ...sell!,
    action: 'short' as const,
    price: 120,
    quantity: 10,
    amount: 1200,
    profit: null,
    profit_rate: null,
  }
  const books = [
    { side: 'long' as const, summary: result.summary },
    { side: 'short' as const, summary: { ...result.summary, initial_capital: 1200 } },
  ]
  const both = { ...result, books, summary: { ...result.summary, initial_capital: 2200 } }
  const open = buildBacktestReport({ ...both, trades: [buy!, sell!, short] }, klines)

  it('两本账的权益各算各的，空单随下跌增加', () => {
    expect(open.daily.map((d) => d.position)).toEqual([
      'flat',
      'long',
      'long',
      'short',
      'short',
      'short',
    ])
    expect(open.daily[3]!.actions).toEqual(['sell', 'short'])
    expect(open.daily[0]!.books).toMatchObject({ long: { equity: 1000 }, short: { equity: 1200 } })
    expect(open.daily[3]!.books).toMatchObject({ long: { equity: 1200 }, short: { equity: 1200 } })
    expect(open.daily[5]!.books).toMatchObject({ long: { equity: 1200 }, short: { equity: 1410 } })
    // 多单的回撤和平仓统计不受空单影响
    expect(open.books.map((b) => [b.side, b.summary.avg_profit_rate])).toEqual([
      ['long', 0.2],
      ['short', null],
    ])
    expect(open.books[1]!.summary.exit_reason_stats).toEqual([])
  })

  it('空单的收益和浮盈浮亏方向与多单相反', () => {
    const t = open.round_trips[1]!
    expect(t).toMatchObject({ side: 'short', status: 'open', profit: 210, max_adverse_rate: 0 })
    expect(t.max_favorable_rate).toBeCloseTo(1 - 99 / 120, 6)
  })

  it('未平空单按收盘市值每天扣利息', () => {
    // 年利率 36.5%，每天 0.1%：第3～5天收盘 120、110、99，共 10 × 329 × 0.001 = 3.29
    const summary = { ...both.summary, short_rate: 0.365 }
    const r = buildBacktestReport({ ...both, summary, trades: [buy!, sell!, short] }, klines)
    expect(r.round_trips[0]!.interest).toBe(0)
    expect(r.round_trips[1]).toMatchObject({ interest: 3.29, profit: 206.71 })
    expect(r.daily[3]!.books.short!.equity).toBe(1198.8)
    expect(r.daily[5]!.books.short!.equity).toBe(1406.71)
  })

  it('未平空单按收盘市值每天计资金费，正费率收钱、负费率付钱', () => {
    // 每 8 小时 0.1%，每天 3 次：10 × 329 × 0.003 = 9.87；不计时浮动收益 210
    for (const [rate, funding] of [
      [0.001, 9.87],
      [-0.001, -9.87],
    ] as const) {
      const summary = { ...both.summary, funding_rate: rate }
      const r = buildBacktestReport({ ...both, summary, trades: [buy!, sell!, short] }, klines)
      expect(r.round_trips[0]!.funding).toBe(0)
      expect(r.round_trips[1]!.funding).toBe(funding)
      expect(r.round_trips[1]!.profit).toBeCloseTo(210 + funding, 2)
      expect(r.daily[5]!.books.short!.equity).toBeCloseTo(1410 + funding, 2)
    }
  })

  it('平空后配对为完整交易', () => {
    const cover = {
      ...sell!,
      action: 'cover' as const,
      time: T0 + 5 * DAY,
      signal_time: T0 + 4 * DAY,
      price: 99,
      amount: 1410,
      profit: 210,
      profit_rate: 0.175,
    }
    const r = buildBacktestReport({ ...both, trades: [buy!, sell!, short, cover] }, klines)
    expect(r.round_trips.map((t) => [t.side, t.status, t.profit])).toEqual([
      ['long', 'closed', 200],
      ['short', 'closed', 210],
    ])
    expect(r.daily[5]).toMatchObject({
      position: 'flat',
      actions: ['cover'],
      books: { long: { equity: 1200 }, short: { equity: 1410 } },
    })
  })

  it('共用资金时多空在同一本账里，权益接着滚', () => {
    const shared = {
      ...result,
      capital_mode: 'shared' as const,
      books: [{ side: 'both' as const, summary: result.summary }],
    }
    const r = buildBacktestReport({ ...shared, trades: [buy!, sell!, short] }, klines)
    expect(r.daily.map((d) => d.position)).toEqual([
      'flat',
      'long',
      'long',
      'short',
      'short',
      'short',
    ])
    expect(r.daily.map((d) => d.books.both!.equity).slice(3)[0]).toBe(1200)
    expect(r.daily[5]!.books).toMatchObject({ both: { equity: 1200 + 10 * (120 - 99) } })
    expect(r.books).toHaveLength(1)
    expect(r.books[0]!.summary.avg_profit_rate).toBeCloseTo(0.2)
    expect(r.strategy.params.capital_mode).toBe('shared')
  })

  it('多空同时持有时各自配对，互不影响', () => {
    // 空单第2天就开，和多单重叠到第3天
    const early = { ...short, time: T0 + 2 * DAY, signal_time: T0 + DAY }
    const r = buildBacktestReport({ ...both, trades: [buy!, early, sell!] }, klines)
    expect(r.round_trips.map((t) => [t.side, t.status])).toEqual([
      ['long', 'closed'],
      ['short', 'open'],
    ])
    expect(r.round_trips[0]!.profit).toBe(200)
    expect(r.daily.map((d) => d.position)).toEqual([
      'flat',
      'long',
      'both',
      'short',
      'short',
      'short',
    ])
    expect(r.books).toHaveLength(2)
  })
})

describe('buildBacktestReport 手续费', () => {
  // 费率 0.1%：第1天 100 买入，花 1000、扣 1，到手 9.99；区间结束仍持仓，最后收盘 120
  const fee = 0.001
  const r: BacktestResult = {
    ...result,
    trades: [
      {
        action: 'buy',
        time: T0 + DAY,
        signal_time: T0 + DAY - DAY,
        indicators: { close: 100, ma60: 90 },
        price: 100,
        quantity: 9.99,
        amount: 1000,
        fee: 1,
        interest: 0,
        funding: 0,
        reason_code: 'bull_momentum',
        reason: 'b',
        profit: null,
        profit_rate: null,
      },
    ],
    summary: { ...result.summary, fee_rate: fee, total_fee: 1, holding: true },
  }
  const k = [kline(0, 100), kline(1, 100), kline(2, 120)]
  const report = buildBacktestReport(r, k)

  it('未平仓按最后收盘价卖出并扣卖出手续费估算', () => {
    const t = report.round_trips[0]!
    // 9.99 * 120 = 1198.8，扣 1.1988 → 1197.6012，净收益 197.6012
    expect(t.status).toBe('open')
    expect(t.cost).toBe(1000)
    expect(t.fee).toBeCloseTo(2.1988, 4)
    expect(t.profit).toBeCloseTo(197.6, 2)
    expect(t.profit_rate).toBeCloseTo(0.197601, 6)
  })

  it('每日权益按扣费后的变现价值计算', () => {
    expect(report.daily[0]!.books.long!.equity).toBe(1000)
    expect(report.daily[1]!.books.long!.equity).toBeCloseTo(9.99 * 100 * 0.999, 2)
    expect(report.daily[2]!.books.long!.equity).toBeCloseTo(1197.6, 2)
    expect(report.strategy.params.fee_rate).toBe(fee)
    expect(report.meta.notes.join()).toContain('0.001')
  })
})

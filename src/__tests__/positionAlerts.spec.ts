import { describe, expect, it } from 'vitest'
import type { Position, PositionSignal } from '@/api/position'
import {
  compareWithRule,
  fromLocalInput,
  groupSignals,
  positionAlerts,
  toLocalInput,
} from '@/utils/positionAlerts'

const day = (d: string) => Date.parse(`${d}T00:00:00Z`)
const position = (extra: Partial<Position>): Position => ({
  id: 1,
  side: 'long',
  status: 'holding',
  code: 'range_breakout',
  reason: '',
  signal_time: day('2026-12-22'),
  open_time: day('2026-12-23'),
  open_price: 48000,
  quantity: 1,
  close_time: 0,
  close_price: 0,
  note: '',
  price: 49000,
  profit: 900,
  profit_rate: 0.02,
  funding: 0,
  levels: null,
  touch: null,
  advice: null,
  hold_rate: null,
  ...extra,
})
const advice = {
  time: day('2026-12-26'),
  code: 'range_bb_upper',
  reason: '收盘到达上轨',
  fill_time: day('2026-12-27'),
  price: 50000,
  profit_rate: 0.04,
}

describe('positionAlerts', () => {
  it('没有情况时不提醒', () => {
    expect(positionAlerts(position({}), {})).toEqual([])
  })
  it('建议平仓排在碰到压力位前面', () => {
    const touch = { time: day('2026-12-25'), extreme: 50705, level: 50238 }
    const alerts = positionAlerts(position({ advice, touch }), { range_bb_upper: '到达上轨' })
    expect(alerts.map((a) => a.kind)).toEqual(['exit', 'touch'])
    expect(alerts[0]!.text).toContain('2026-12-26 系统建议平仓「到达上轨」')
    expect(alerts[0]!.text).toContain('2026-12-27 以 50,000.00 卖出')
    expect(alerts[1]!.text).toContain('最高涨到 50,705.00，碰到压力位 50,238.00')
  })
  it('刚出平仓信号时提示下一个交易日', () => {
    const a = { ...advice, fill_time: null, price: null, profit_rate: null }
    expect(positionAlerts(position({ side: 'short', advice: a }), {})[0]!.text).toContain(
      '下一个交易日开盘平空',
    )
  })
})

describe('compareWithRule', () => {
  it('手动与规则的差距', () => {
    const r = compareWithRule(position({ status: 'closed', advice }))
    expect(r.diff).toBeCloseTo(-0.02)
    expect(r.text).toContain('+4.00%')
  })
  it('规则还没让平', () => {
    const r = compareWithRule(position({ status: 'closed', hold_rate: 0.024 }))
    expect(r.diff).toBeNull()
    expect(r.text).toContain('按最近收盘算 +2.40%')
  })
})

describe('groupSignals', () => {
  const signal = (extra: Partial<PositionSignal>): PositionSignal => ({
    side: 'long',
    code: 'bull_trend_entry',
    reason: '',
    signal_time: day('2026-12-27'),
    plan: null,
    status: 'pending',
    skip_id: 0,
    next_open: null,
    adding: false,
    add_note: '',
    streak: 1,
    tip: '',
    ...extra,
  })
  const keys = (signals: PositionSignal[], show: boolean) =>
    groupSignals(signals, show).map((g) => `${g.key}:${g.signals.length}`)
  const all = [
    signal({ adding: true }),
    signal({ adding: true, streak: 5 }),
    signal({ side: 'short', streak: 5 }),
    signal({ status: 'expired', adding: true, streak: 4 }),
    signal({ status: 'skipped' }),
  ]

  it('持仓时连续多天的信号单独收起，空仓时仍算今天的信号', () => {
    expect(keys(all, true)).toEqual(['fresh:2', 'ongoing:1', 'past:2'])
  })
  it('关掉开关后不显示加仓信号', () => {
    expect(keys(all, false)).toEqual(['fresh:1', 'past:1'])
  })
})

it('本地时间输入框来回转换', () => {
  const ms = new Date(2026, 11, 28, 9, 5).getTime()
  expect(toLocalInput(ms)).toBe('2026-12-28T09:05')
  expect(fromLocalInput(toLocalInput(ms))).toBe(ms)
})

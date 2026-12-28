import { describe, it, expect } from 'vitest'
import {
  buyRegimeTag,
  entryType,
  heldExitLines,
  heldOutcomeText,
  splitReason,
  type BacktestTrade,
  type HeldExit,
  type HeldSignal,
  type RegimeSegment,
} from '@/api/strategy'

const segment = (regime: RegimeSegment['regime'], start: number, end: number): RegimeSegment => ({
  regime,
  label: regime,
  start_time: start,
  end_time: end,
  days: end - start + 1,
  change_rate: 0,
})

const regimes = [
  segment('unknown', 0, 1),
  segment('bull', 2, 3),
  segment('bear', 4, 5),
  segment('range', 6, 7),
]

const buy = (signal_time: number, time = signal_time + 1) =>
  ({ signal_time, time }) as BacktestTrade

describe('entryType', () => {
  const types = {
    range_oversold: { label: '超跌单', why: '赚反弹' },
    bear_trend_entry: { label: '熊市空单', why: '跟随下跌' },
  }

  it('买入、开空时返回对应的开仓类型', () => {
    expect(entryType(types, { action: 'buy', reason_code: 'range_oversold' })?.label).toBe('超跌单')
    expect(entryType(types, { action: 'short', reason_code: 'bear_trend_entry' })?.label).toBe(
      '熊市空单',
    )
  })

  it('卖出、未知代码或后端没有返回类型时为空', () => {
    expect(entryType(types, { action: 'sell', reason_code: 'range_oversold' })).toBeUndefined()
    expect(entryType(types, { action: 'buy', reason_code: 'other' })).toBeUndefined()
    expect(entryType(undefined, { action: 'buy', reason_code: 'range_oversold' })).toBeUndefined()
  })
})

describe('buyRegimeTag', () => {
  it('标注信号日所处的市场阶段', () => {
    expect(buyRegimeTag(buy(2), regimes)).toBe('【牛】')
    expect(buyRegimeTag(buy(4), regimes)).toBe('【熊】')
    expect(buyRegimeTag(buy(6), regimes)).toBe('【震】')
  })

  it('成交日已进入下一阶段时，仍按信号日标注', () => {
    expect(buyRegimeTag(buy(3, 4), regimes)).toBe('【牛】')
  })

  it('数据不足或没有阶段数据时不标注', () => {
    expect(buyRegimeTag(buy(0), regimes)).toBe('')
    expect(buyRegimeTag(buy(2), [])).toBe('')
  })
})

describe('splitReason', () => {
  it('把缩量提醒拆成单独一段', () => {
    expect(splitReason('EMA5 上穿 EMA20。⚠ 缩量提醒：小心假突破')).toEqual({
      text: 'EMA5 上穿 EMA20',
      tip: '⚠ 缩量提醒：小心假突破',
    })
  })
  it('没有提醒时原样返回', () => {
    expect(splitReason('EMA5 上穿 EMA20')).toEqual({ text: 'EMA5 上穿 EMA20', tip: '' })
  })
})

describe('持仓期间信号的卖点', () => {
  const exit = (profit_rate: number | null, action = 'sell') =>
    ({
      action,
      profit_rate,
      time: profit_rate === null ? null : Date.UTC(2026, 0, 2),
      price: profit_rate === null ? null : 100,
    }) as HeldExit
  const held = (h: Partial<HeldSignal>) => heldOutcomeText({ action: 'buy', ...h } as HeldSignal)

  it('同一天的几个卖点合成一段文字', () => {
    expect(heldExitLines([exit(0.052)])).toEqual(['卖', '+5%'])
    expect(heldExitLines([exit(-0.001)])).toEqual(['卖', '0%'])
    expect(heldExitLines([exit(0.08, 'cover'), exit(-0.02, 'cover')])).toEqual(['平', '2笔'])
    expect(heldExitLines([exit(null)])).toEqual(['卖'])
  })
  it('说明如果跟了会怎样', () => {
    expect(held({ exit: exit(0.05) })).toBe('如果跟了：2026-01-02 以 100.00 卖出，+5.00%')
    expect(held({ exit: exit(null), hold_rate: 0.01 })).toBe(
      '如果跟了：下一个交易日开盘卖出，到最后一天收盘 +1.00%',
    )
    expect(held({ action: 'short', hold_rate: -0.01 })).toBe(
      '如果跟了：还没到平空的时候，到最后一天收盘 -1.00%',
    )
    expect(held({})).toBe('如果跟了：还没成交')
  })
})

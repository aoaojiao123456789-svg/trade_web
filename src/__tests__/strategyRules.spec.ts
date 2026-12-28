import { describe, expect, it } from 'vitest'
import type { Setup, StrategyRules } from '@/api/strategy'
import { commonRules, ruleRows, setupLabel, setupOptions } from '@/utils/strategyRules'

const setup = (label: string, side: 'long' | 'short'): Setup => ({
  code: label,
  side,
  label,
  entry: ['开'],
  exit: ['平'],
})
const rules: StrategyRules = {
  groups: [
    { market: 'bull', label: '牛市', when: 'w', setups: [setup('牛市单', 'long')] },
    {
      market: 'range',
      label: '震荡市',
      when: 'w',
      setups: [setup('趋势单', 'long'), setup('超跌单', 'long'), setup('趋势空单', 'short')],
    },
    { market: 'bear', label: '熊市', when: 'w', setups: [setup('熊市空单', 'short')] },
  ],
  common: [
    { side: 'both', text: '通用' },
    { side: 'long', text: '多单' },
    { side: 'short', text: '空单' },
  ],
  indicators: '',
  stop_loss: '',
  execution: '',
}
const brief = (direction: 'both' | 'long' | 'short') =>
  ruleRows(rules, direction).map((r) => [r.setup.label, r.groupSpan, r.sideSpan])

describe('setupOptions', () => {
  const usable = (
    ...args: [Parameters<typeof setupOptions>[1], Parameters<typeof setupOptions>[2]]
  ) =>
    setupOptions(rules.groups, ...args)
      .filter((s) => s.available)
      .map((s) => s.label)

  it('列出全部单子，与阶段或方向筛选冲突的不可选', () => {
    expect(setupOptions(rules.groups, 'bull', 'both')).toHaveLength(5)
    expect(usable('all', 'both')).toHaveLength(5)
    expect(usable('range', 'both')).toEqual(['趋势单', '超跌单', '趋势空单'])
    expect(usable('range', 'short')).toEqual(['趋势空单'])
    expect(usable('all', 'long')).toEqual(['牛市单', '趋势单', '超跌单'])
    expect(setupOptions(null, 'all', 'both')).toEqual([])
  })

  it('筛选名称', () => {
    expect(setupLabel([], {})).toBe('全部单子')
    expect(setupLabel(undefined, undefined)).toBe('全部单子')
    expect(setupLabel(['x', 'y'], { x: { label: '牛市单', why: '' } })).toBe('牛市单、y')
  })
})

describe('ruleRows', () => {
  it('按阶段和方向合并单元格', () => {
    expect(brief('both')).toEqual([
      ['牛市单', 1, 1],
      ['趋势单', 3, 2],
      ['超跌单', 0, 0],
      ['趋势空单', 0, 1],
      ['熊市空单', 1, 1],
    ])
  })

  it('只看一个方向时去掉另一方向的单子和规则', () => {
    expect(brief('short')).toEqual([
      ['趋势空单', 1, 1],
      ['熊市空单', 1, 1],
    ])
    expect(commonRules(rules, 'long').map((c) => c.text)).toEqual(['通用', '多单'])
    expect(commonRules(rules, 'both')).toHaveLength(3)
  })

  it('后端还是旧版、没有规则表时不报错', () => {
    const old = { indicators: 'i', stop_loss: '', execution: '' } as StrategyRules
    expect(ruleRows(old, 'both')).toEqual([])
    expect(commonRules(old, 'both')).toEqual([])
  })
})

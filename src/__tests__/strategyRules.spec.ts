import { describe, expect, it } from 'vitest'
import type { Setup, StrategyRules } from '@/api/strategy'
import { commonRules, ruleRows } from '@/utils/strategyRules'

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

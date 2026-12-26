import type { CommonRule, Direction, RuleGroup, Setup, StrategyRules } from '@/api/strategy'

/** 规则表的一行：一类单子。span 为合并的行数，0 表示已并入上一行 */
export interface RuleRow {
  group: RuleGroup
  groupSpan: number
  sideSpan: number
  setup: Setup
}

const matches = (side: Direction, direction: Direction) =>
  side === 'both' || direction === 'both' || side === direction

/** 把规则按「阶段 → 方向 → 单子」展开成表格行，只保留本次回测方向会用到的 */
export function ruleRows(rules: StrategyRules, direction: Direction): RuleRow[] {
  return (rules.groups ?? []).flatMap((group) => {
    const setups = group.setups.filter((s) => matches(s.side, direction))
    return setups.map((setup, i) => ({
      group,
      setup,
      groupSpan: i === 0 ? setups.length : 0,
      sideSpan:
        setups[i - 1]?.side === setup.side ? 0 : setups.filter((s) => s.side === setup.side).length,
    }))
  })
}

/** 对多类单子都适用的规则 */
export function commonRules(rules: StrategyRules, direction: Direction): CommonRule[] {
  return (rules.common ?? []).filter((c) => matches(c.side, direction))
}

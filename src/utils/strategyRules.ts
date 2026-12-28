import type {
  CommonRule,
  Direction,
  EntryType,
  ReasonCode,
  RegimeFilter,
  RuleGroup,
  Setup,
  StrategyRules,
} from '@/api/strategy'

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

/** 单子类型筛选的一个选项；available 为当前阶段、方向筛选下是否有这类单子 */
export interface SetupOption {
  code: ReasonCode
  label: string
  side: Setup['side']
  available: boolean
}

/** 可筛选的单子类型，按阶段顺序排列 */
export function setupOptions(
  groups: RuleGroup[] | null | undefined,
  regime: RegimeFilter,
  direction: Direction,
): SetupOption[] {
  return (groups ?? []).flatMap((g) =>
    g.setups.map(({ code, label, side }) => ({
      code,
      label,
      side,
      available: (regime === 'all' || regime === g.market) && matches(side, direction),
    })),
  )
}

/** 单子类型筛选的中文名 */
export const setupLabel = (
  setups: ReasonCode[] | undefined,
  types: Record<ReasonCode, EntryType> | undefined,
) => (setups?.length ? setups.map((s) => types?.[s]?.label ?? s).join('、') : '全部单子')

/** 对多类单子都适用的规则 */
export function commonRules(rules: StrategyRules, direction: Direction): CommonRule[] {
  return (rules.common ?? []).filter((c) => matches(c.side, direction))
}

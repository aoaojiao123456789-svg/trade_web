import type { Position } from '@/api/position'
import { formatPercent, formatPrice, toUtcDate } from './format'

export interface PositionAlert {
  /** exit 系统建议平仓，touch 碰到压力位但没站住 */
  kind: 'exit' | 'touch'
  text: string
}

/** 持仓的提醒，最重要的在前；只提醒，不会替用户平仓 */
export function positionAlerts(p: Position, labels: Record<string, string>): PositionAlert[] {
  const alerts: PositionAlert[] = []
  const long = p.side === 'long'
  if (p.advice) {
    const a = p.advice
    const label = labels[a.code] ?? a.code
    const fill =
      a.price === null
        ? `按规则应在下一个交易日开盘${long ? '卖出' : '平空'}`
        : `按规则应在 ${toUtcDate(a.fill_time!)} 以 ${formatPrice(a.price)} ${long ? '卖出' : '平空'}（${formatPercent(a.profit_rate!)}）`
    alerts.push({
      kind: 'exit',
      text: `${toUtcDate(a.time)} 系统建议平仓「${label}」：${a.reason}。${fill}`,
    })
  }
  if (p.touch) {
    const t = p.touch
    const level = long ? '压力位' : '支撑位'
    const reached = long ? '最高涨到' : '最低跌到'
    alerts.push({
      kind: 'touch',
      text:
        `${toUtcDate(t.time)} 盘中${reached} ${formatPrice(t.extreme)}，碰到${level} ${formatPrice(t.level)}，但收盘没站住` +
        (p.levels && !p.levels.fixed ? '（参考位，不是卖点）' : ''),
    })
  }
  return alerts
}

/** 已平仓的单子与按规则平仓的对比；规则还没平仓时没有最终差距，只说明到现在的收益率 */
export function compareWithRule(p: Position): { text: string; diff: number | null } {
  const a = p.advice
  if (!a || a.price === null || a.profit_rate === null) {
    const now = p.hold_rate === null ? '' : `，按最近收盘算 ${formatPercent(p.hold_rate)}`
    const text = a ? `按规则 ${toUtcDate(a.time)} 才出平仓信号，还没成交` : '按规则还没到平仓的时候'
    return { text: text + now, diff: null }
  }
  return {
    text: `按规则 ${toUtcDate(a.fill_time!)} 以 ${formatPrice(a.price)} 平仓，${formatPercent(a.profit_rate)}`,
    diff: p.profit_rate - a.profit_rate,
  }
}

const pad = (n: number) => String(n).padStart(2, '0')

/** 毫秒时间戳 -> datetime-local 输入框的值（电脑本地时间，精确到分） */
export function toLocalInput(ms: number) {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export const fromLocalInput = (v: string) => new Date(v).getTime()

/** 毫秒时间戳 -> 本地时间 yyyy-MM-dd HH:mm */
export const toLocalText = (ms: number) => toLocalInput(ms).replace('T', ' ')

import { commonRules, ruleRows, setupLabel } from './strategyRules'
import type { Row } from 'write-excel-file/browser'
import {
  ACTION_LABELS,
  REGIME_FILTER_LABELS,
  SIDE_LABELS,
  entryType,
  reasonLabel,
} from '@/api/strategy'
import { reportFileName, type BacktestReport, type ReportSummary } from './backtestReport'
import { toUtcDate } from './format'
import { KLINE_COLUMNS, header, num, pct, text, writeXlsx, type SheetDef } from './excel'

function summarySheet(r: BacktestReport): SheetDef {
  const { fee_rate, funding_rate, short_rate } = r.books[0]?.summary ?? {}
  // 多单、空单各占一列，各算各的
  const each = (title: string, cell: (s: ReportSummary) => Row[number]): Row => [
    title,
    ...r.books.map((b) => cell(b.summary)),
  ]
  const { direction } = r.strategy.params
  const rows: Row[] = [
    header(['项目', '值']),
    ['交易对', r.meta.symbol],
    ['区间', `${r.meta.start_date} ~ ${r.meta.end_date} (UTC)`],
    ['策略', `${r.strategy.market_label}策略 · ${r.strategy.name}`],
    ['指标', r.strategy.rules.indicators],
    ...ruleRows(r.strategy.rules, direction).map(({ group, setup }): Row => [
      `${group.label} · ${setup.label}`,
      `${setup.side === 'long' ? '买入' : '开空'}：${setup.entry.join('，且 ')}。平仓：${setup.exit.join('；或 ')}`,
    ]),
    ...(r.strategy.rules.groups ?? []).map((g): Row => [`${g.label}怎么判断`, g.when]),
    [
      '通用规则',
      commonRules(r.strategy.rules, direction)
        .map((c) => c.text)
        .join('；') || '-',
    ],
    ['止损规则', r.strategy.rules.stop_loss || '不止损'],
    [
      '交易方向',
      { both: '多空都做', long: '只做多', short: '只做空' }[r.strategy.params.direction],
    ],
    [
      '资金方式',
      { separate: '多空各自独立', shared: '多空共用一笔资金' }[r.strategy.params.capital_mode],
    ],
    ['市场阶段筛选', REGIME_FILTER_LABELS[r.strategy.params.regime]],
    ['单子类型筛选', setupLabel(r.strategy.params.setups, r.strategy.entry_types)],
    ['成交说明', r.strategy.rules.execution],
    [
      '策略开关',
      Object.entries(r.strategy.params.options)
        .map(([k, v]) => `${k}=${v ? '开' : '关'}`)
        .join('，') || '无',
    ],
    ['手续费率（单边）', num(fee_rate, '0.000%')],
    ['做空资金费率（每 8 小时）', num(funding_rate, '0.0000%')],
    ['借币年利率', pct(short_rate)],
    [],
    ['同期买入持有收益率', pct(r.books[0]?.summary.buy_and_hold_return_rate)],
    [
      '最新待执行信号',
      r.pending_signals
        .map((p) => `${toUtcDate(p.signal_time)} 收盘${ACTION_LABELS[p.action]}信号：${p.reason}`)
        .join('；') || '无',
    ],
    [],
    header(['统计', ...r.books.map((b) => SIDE_LABELS[b.side])]),
    each('初始资金', (s) => num(s.initial_capital)),
    each('已平仓资金', (s) => num(s.final_capital)),
    each('已实现收益（扣费后）', (s) => num(s.total_profit)),
    each('累计手续费', (s) => num(s.total_fee)),
    each('累计资金费（正数为收到）', (s) => num(s.total_funding)),
    each('累计借币利息', (s) => num(s.total_interest)),
    each('总收益率（已平仓）', (s) => pct(s.total_return_rate)),
    each('期末权益（含持仓）', (s) => num(s.equity)),
    each('总收益率（含持仓）', (s) => pct(s.equity_return_rate)),
    each('最大回撤', (s) => pct(s.max_drawdown)),
    each('平仓笔数', (s) => num(s.trade_count, '0')),
    each('盈利笔数', (s) => num(s.win_count, '0')),
    each('胜率', (s) => pct(s.win_rate)),
    each('平均每笔收益率', (s) => pct(s.avg_profit_rate)),
    each('盈利单平均收益率', (s) => pct(s.avg_win_rate)),
    each('亏损单平均收益率', (s) => pct(s.avg_loss_rate)),
    each('盈亏比', (s) => num(s.profit_factor, '0.00')),
    each('最大连续亏损笔数', (s) => num(s.max_consecutive_losses, '0')),
    each('平均持仓天数', (s) => num(s.avg_holding_days, '0.0')),
    each('期末是否持仓', (s) => (s.holding ? '是' : '否')),
    each('浮动盈亏', (s) => num(s.floating_profit)),
    [],
    header(['平仓原因', '方向', '笔数', '盈利笔数', '合计收益']),
    ...r.books.flatMap((b) =>
      b.summary.exit_reason_stats.map<Row>((e) => [
        e.label,
        SIDE_LABELS[b.side],
        num(e.count, '0'),
        num(e.wins, '0'),
        num(e.total_profit),
      ]),
    ),
    [],
    header(['说明', '']),
    ...r.meta.notes.map<Row>((n) => [n, null]),
    ...r.strategy.notes.map<Row>((n) => [n, null]),
  ]
  return {
    sheet: '概要',
    data: rows,
    columns: [{ width: 22 }, { width: 70 }, { width: 16 }, { width: 12 }, { width: 14 }],
  }
}

function roundTripSheet(r: BacktestReport): SheetDef {
  // 信号日的策略指标列，随策略变化（见 indicator_labels）
  const indicators = r.strategy.indicator_labels
  const rows: Row[] = [
    header([
      '序号',
      '状态',
      '方向',
      '开仓类型',
      '开仓信号日',
      '开仓成交日',
      '开仓价',
      '平仓信号日',
      '平仓成交日',
      '平仓价',
      '平仓原因',
      '持仓天数',
      '投入金额',
      '手续费',
      '资金费',
      '借币利息',
      '净收益',
      '净收益率',
      '期间最大浮盈',
      '期间最大浮亏',
      '开仓时盈亏比',
      ...indicators.map((c) => `开仓信号日${c.label}`),
      ...indicators.map((c) => `平仓信号日${c.label}`),
      '开仓说明',
      '开仓原因',
      '压力位、认错位、盈亏比',
      '平仓原因说明',
    ]),
  ]
  for (const t of r.round_trips) {
    const ind = (leg: typeof t.entry | null) =>
      indicators.map((c) => num(leg?.strategy_indicators[c.key]))
    rows.push([
      num(t.no, '0'),
      t.status === 'closed' ? '已平仓' : '持仓中',
      t.side === 'short' ? '空单' : '多单',
      text(r.strategy.entry_types[t.entry.reason_code]?.label),
      t.entry.signal_date,
      t.entry.date,
      num(t.entry.price),
      text(t.exit?.signal_date),
      text(t.exit?.date),
      num(t.exit?.price),
      text(t.exit ? reasonLabel(r.strategy.reason_labels, t.exit.reason_code) : null),
      num(t.holding_days, '0'),
      num(t.cost),
      num(t.fee, '#,##0.0000'),
      num(t.funding, '#,##0.0000'),
      num(t.interest, '#,##0.0000'),
      num(t.profit),
      pct(t.profit_rate),
      pct(t.max_favorable_rate),
      pct(t.max_adverse_rate),
      num(t.entry.plan?.ratio),
      ...ind(t.entry),
      ...ind(t.exit),
      text(r.strategy.entry_types[t.entry.reason_code]?.why),
      t.entry.reason,
      text(t.entry.plan?.lines.join('\n')),
      text(t.exit?.reason),
    ])
  }
  return {
    sheet: '交易明细',
    data: rows,
    stickyRowsCount: 1,
    columns: rows[0]!.map((_, i) => ({ width: i >= rows[0]!.length - 4 ? 50 : 12 })),
  }
}

function operationSheet(r: BacktestReport): SheetDef {
  const rows: Row[] = [
    header([
      '成交日',
      '信号日',
      '操作',
      '开仓类型',
      '价格',
      '数量',
      '金额',
      '手续费',
      '资金费',
      '借币利息',
      '净收益',
      '净收益率',
      '原因代码',
      '原因',
    ]),
    ...r.operations.map<Row>((o) => [
      toUtcDate(o.time),
      toUtcDate(o.signal_time),
      ACTION_LABELS[o.action],
      text(entryType(r.strategy.entry_types, o)?.label),
      num(o.price),
      num(o.quantity, '0.000000'),
      num(o.amount),
      num(o.fee, '#,##0.0000'),
      num(o.funding, '#,##0.0000'),
      num(o.interest, '#,##0.0000'),
      num(o.profit),
      pct(o.profit_rate),
      o.reason_code,
      o.reason,
    ]),
  ]
  return {
    sheet: '操作记录',
    data: rows,
    stickyRowsCount: 1,
    columns: [12, 12, 8, 10, 12, 12, 12, 10, 10, 10, 12, 10, 18, 60].map((width) => ({ width })),
  }
}

function regimeSheet(r: BacktestReport): SheetDef {
  const rows: Row[] = [
    header(['开始日', '结束日', '阶段', '天数', '涨跌幅']),
    ...r.regimes.map<Row>((s) => [
      toUtcDate(s.start_time),
      toUtcDate(s.end_time),
      s.label,
      num(s.days, '0'),
      pct(s.change_rate),
    ]),
  ]
  return {
    sheet: '市场阶段',
    data: rows,
    stickyRowsCount: 1,
    columns: [12, 12, 10, 8, 10].map((width) => ({ width })),
  }
}

function dailySheet(r: BacktestReport): SheetDef {
  const regimeLabels = new Map(r.regimes.map((s) => [s.regime, s.label]))
  const sides = r.books.map((b) => b.side)
  const titles = [
    ...KLINE_COLUMNS.map((c) => c.title),
    '阶段',
    '仓位',
    '操作',
    ...sides.flatMap((s) => [`${SIDE_LABELS[s]}权益`, `${SIDE_LABELS[s]}回撤`]),
  ]
  const rows: Row[] = [
    header(titles),
    ...r.daily.map<Row>((d) => [
      ...KLINE_COLUMNS.map((c) => c.cell(d)),
      text(d.regime ? regimeLabels.get(d.regime) : null),
      { long: '多单', short: '空单', both: '多单+空单', flat: '空仓' }[d.position],
      d.actions.map((a) => ACTION_LABELS[a]).join('、'),
      ...sides.flatMap((s) => [num(d.books[s]?.equity), pct(d.books[s]?.drawdown)]),
    ]),
  ]
  return {
    sheet: '每日行情指标',
    data: rows,
    stickyRowsCount: 1,
    stickyColumnsCount: 1,
    columns: titles.map((_, i) => ({ width: i === 0 ? 12 : 11 })),
  }
}

export async function exportReportExcel(report: BacktestReport) {
  await writeXlsx(
    [
      summarySheet(report),
      roundTripSheet(report),
      operationSheet(report),
      regimeSheet(report),
      dailySheet(report),
    ],
    reportFileName(report, 'xlsx'),
  )
}

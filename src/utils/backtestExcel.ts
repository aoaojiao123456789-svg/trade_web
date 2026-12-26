import type { Row } from 'write-excel-file/browser'
import { entryType, reasonLabel } from '@/api/strategy'
import { reportFileName, type BacktestReport } from './backtestReport'
import { toUtcDate } from './format'
import { KLINE_COLUMNS, header, num, pct, text, writeXlsx, type SheetDef } from './excel'

function summarySheet(r: BacktestReport): SheetDef {
  const s = r.summary
  const rows: Row[] = [
    header(['项目', '值']),
    ['交易对', r.meta.symbol],
    ['区间', `${r.meta.start_date} ~ ${r.meta.end_date} (UTC)`],
    ['策略', `${r.strategy.market_label}策略 · ${r.strategy.name}`],
    ['指标', r.strategy.rules.indicators],
    ['买入规则', r.strategy.rules.buy],
    ['卖出规则', r.strategy.rules.sell],
    ['成交说明', r.strategy.rules.execution],
    [
      '策略开关',
      Object.entries(r.strategy.params.options)
        .map(([k, v]) => `${k}=${v ? '开' : '关'}`)
        .join('，') || '无',
    ],
    ['手续费率（单边）', num(s.fee_rate, '0.000%')],
    [],
    ['初始资金', num(s.initial_capital)],
    ['已平仓资金', num(s.final_capital)],
    ['已实现收益（扣费后）', num(s.total_profit)],
    ['累计手续费', num(s.total_fee)],
    ['总收益率（已平仓）', pct(s.total_return_rate)],
    ['期末权益（含持仓）', num(s.equity)],
    ['总收益率（含持仓）', pct(s.equity_return_rate)],
    ['同期买入持有收益率', pct(s.buy_and_hold_return_rate)],
    ['最大回撤', pct(s.max_drawdown)],
    ['平仓笔数', num(s.trade_count, '0')],
    ['盈利笔数', num(s.win_count, '0')],
    ['胜率', pct(s.win_rate)],
    ['平均每笔收益率', pct(s.avg_profit_rate)],
    ['盈利单平均收益率', pct(s.avg_win_rate)],
    ['亏损单平均收益率', pct(s.avg_loss_rate)],
    ['盈亏比', num(s.profit_factor, '0.00')],
    ['最大连续亏损笔数', num(s.max_consecutive_losses, '0')],
    ['平均持仓天数', num(s.avg_holding_days, '0.0')],
    ['期末是否持仓', s.holding ? '是' : '否'],
    ['浮动盈亏', num(s.floating_profit)],
    [
      '最新待执行信号',
      r.pending_signal
        ? `${toUtcDate(r.pending_signal.signal_time)} 收盘${r.pending_signal.action === 'buy' ? '买入' : '卖出'}信号：${r.pending_signal.reason}`
        : '无',
    ],
    [],
    header(['卖出原因', '笔数', '盈利笔数', '合计收益']),
    ...s.exit_reason_stats.map<Row>((x) => [
      x.label,
      num(x.count, '0'),
      num(x.wins, '0'),
      num(x.total_profit),
    ]),
    [],
    header(['说明', '']),
    ...r.meta.notes.map<Row>((n) => [n, null]),
    ...r.strategy.notes.map<Row>((n) => [n, null]),
  ]
  return {
    sheet: '概要',
    data: rows,
    columns: [{ width: 22 }, { width: 70 }, { width: 12 }, { width: 14 }],
  }
}

function roundTripSheet(r: BacktestReport): SheetDef {
  // 信号日的策略指标列，随策略变化（见 indicator_labels）
  const indicators = r.strategy.indicator_labels
  const rows: Row[] = [
    header([
      '序号',
      '状态',
      '买入类型',
      '买入信号日',
      '买入成交日',
      '买入价',
      '卖出信号日',
      '卖出成交日',
      '卖出价',
      '卖出原因',
      '持仓天数',
      '买入金额',
      '手续费',
      '净收益',
      '净收益率',
      '期间最大浮盈',
      '期间最大浮亏',
      ...indicators.map((c) => `买入信号日${c.label}`),
      ...indicators.map((c) => `卖出信号日${c.label}`),
      '买入说明',
      '买入原因',
      '卖出原因说明',
    ]),
  ]
  for (const t of r.round_trips) {
    const ind = (leg: typeof t.entry | null) =>
      indicators.map((c) => num(leg?.strategy_indicators[c.key]))
    rows.push([
      num(t.no, '0'),
      t.status === 'closed' ? '已平仓' : '持仓中',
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
      num(t.profit),
      pct(t.profit_rate),
      pct(t.max_favorable_rate),
      pct(t.max_adverse_rate),
      ...ind(t.entry),
      ...ind(t.exit),
      text(r.strategy.entry_types[t.entry.reason_code]?.why),
      t.entry.reason,
      text(t.exit?.reason),
    ])
  }
  return {
    sheet: '交易明细',
    data: rows,
    stickyRowsCount: 1,
    columns: rows[0]!.map((_, i) => ({ width: i >= rows[0]!.length - 3 ? 50 : 12 })),
  }
}

function operationSheet(r: BacktestReport): SheetDef {
  const rows: Row[] = [
    header([
      '成交日',
      '信号日',
      '操作',
      '买入类型',
      '价格',
      '数量',
      '金额',
      '手续费',
      '净收益',
      '净收益率',
      '原因代码',
      '原因',
    ]),
    ...r.operations.map<Row>((o) => [
      toUtcDate(o.time),
      toUtcDate(o.signal_time),
      o.action === 'buy' ? '买入' : '卖出',
      text(entryType(r.strategy.entry_types, o)?.label),
      num(o.price),
      num(o.quantity, '0.000000'),
      num(o.amount),
      num(o.fee, '#,##0.0000'),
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
    columns: [12, 12, 8, 10, 12, 12, 12, 10, 12, 10, 18, 60].map((width) => ({ width })),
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
  const titles = [...KLINE_COLUMNS.map((c) => c.title), '阶段', '仓位', '操作', '权益', '回撤']
  const rows: Row[] = [
    header(titles),
    ...r.daily.map<Row>((d) => [
      ...KLINE_COLUMNS.map((c) => c.cell(d)),
      text(d.regime ? regimeLabels.get(d.regime) : null),
      d.position === 'long' ? '持仓' : '空仓',
      d.action === 'buy' ? '买入' : d.action === 'sell' ? '卖出' : '',
      num(d.equity),
      pct(d.drawdown),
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

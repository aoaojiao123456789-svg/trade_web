import type { Row } from 'write-excel-file/browser'
import type { KlineWithIndicators } from '@/api/kline'
import { compactDate, downloadJson } from './download'
import { KLINE_COLUMNS, header, writeXlsx, type SheetDef } from './excel'
import { KLINE_FIELD_NOTES, round, toKlineRows, type KlineRow } from './klineRows'

export interface KlineExport {
  meta: {
    exported_at: string
    source: string
    symbol: string
    interval: '1d'
    timezone: 'UTC'
    start_date: string
    end_date: string
    count: number
    notes: string[]
  }
  /** 区间概况，便于快速了解行情 */
  summary: {
    open: number | null
    close: number | null
    change_rate: number | null
    high: number | null
    low: number | null
    max_drawdown: number | null
    up_days: number
    down_days: number
  }
  field_notes: Record<string, string>
  klines: KlineRow[]
}

/** 区间内收盘价相对此前最高收盘价的最大回撤 */
function maxDrawdown(rows: KlineRow[]) {
  let peak = -Infinity
  let mdd = 0
  for (const r of rows) {
    peak = Math.max(peak, r.close)
    mdd = Math.min(mdd, r.close / peak - 1)
  }
  return rows.length ? round(mdd) : null
}

export function buildKlineExport(
  symbol: string,
  startDate: string,
  endDate: string,
  klines: KlineWithIndicators[],
): KlineExport {
  const rows = toKlineRows(klines)
  const first = rows[0]
  const last = rows[rows.length - 1]
  return {
    meta: {
      exported_at: new Date().toISOString(),
      source: '币安现货日K线',
      symbol,
      interval: '1d',
      timezone: 'UTC',
      start_date: first?.date ?? startDate,
      end_date: last?.date ?? endDate,
      count: rows.length,
      notes: [
        '日期按 UTC 切分，只包含已收盘的日线',
        '所有比率字段均为小数，例如 0.05 表示 5%',
        '指标在区间开始前已用历史数据预热，区间首日即可使用（数据不足时为 null）',
      ],
    },
    summary: {
      open: first?.open ?? null,
      close: last?.close ?? null,
      change_rate: first && last ? round(last.close / first.open - 1) : null,
      high: rows.length ? Math.max(...rows.map((r) => r.high)) : null,
      low: rows.length ? Math.min(...rows.map((r) => r.low)) : null,
      max_drawdown: maxDrawdown(rows),
      up_days: rows.filter((r) => (r.change_rate ?? 0) > 0).length,
      down_days: rows.filter((r) => (r.change_rate ?? 0) < 0).length,
    },
    field_notes: KLINE_FIELD_NOTES,
    klines: rows,
  }
}

function fileName(data: KlineExport, ext: string) {
  const { symbol, start_date, end_date } = data.meta
  return `kline_1d_${symbol}_${compactDate(start_date)}_${compactDate(end_date)}.${ext}`
}

export function exportKlineJson(data: KlineExport) {
  downloadJson(data, fileName(data, 'json'))
}

export async function exportKlineExcel(data: KlineExport) {
  const titles = KLINE_COLUMNS.map((c) => c.title)
  const klineSheet: SheetDef = {
    sheet: '日K线指标',
    data: [header(titles), ...data.klines.map<Row>((r) => KLINE_COLUMNS.map((c) => c.cell(r)))],
    stickyRowsCount: 1,
    stickyColumnsCount: 1,
    columns: titles.map((_, i) => ({ width: i === 0 ? 12 : 11 })),
  }
  const noteSheet: SheetDef = {
    sheet: '说明',
    data: [
      header(['项目', '说明']),
      ['交易对', data.meta.symbol],
      ['区间', `${data.meta.start_date} ~ ${data.meta.end_date} (UTC)，共 ${data.meta.count} 天`],
      ...data.meta.notes.map<Row>((n) => ['备注', n]),
      ...Object.entries(data.field_notes).map<Row>(([k, v]) => [k, v]),
    ],
    columns: [{ width: 28 }, { width: 80 }],
  }
  await writeXlsx([klineSheet, noteSheet], fileName(data, 'xlsx'))
}

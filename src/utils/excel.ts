import type { Cell, Row, SheetData } from 'write-excel-file/browser'
import { downloadBlob } from './download'
import type { KlineRow } from './klineRows'

export interface SheetDef {
  sheet: string
  data: SheetData
  columns?: { width: number }[]
  stickyRowsCount?: number
  stickyColumnsCount?: number
}

export const PCT = '0.00%'
export const PRICE = '#,##0.00'

export const header = (titles: string[]): Row =>
  titles.map((value) => ({ value, fontWeight: 'bold', backgroundColor: '#EEF1F6' }))

export const num = (value: number | null | undefined, format = PRICE): Cell =>
  value === null || value === undefined ? null : { value, type: Number, format }

export const pct = (value: number | null | undefined) => num(value, PCT)

export const text = (value: string | null | undefined): Cell => value ?? null

/** 日K线及指标的列定义，K线导出和回测报告的每日数据共用 */
export const KLINE_COLUMNS: { title: string; cell: (r: KlineRow) => Cell }[] = [
  { title: '日期', cell: (r) => r.date },
  { title: '开盘', cell: (r) => num(r.open) },
  { title: '最高', cell: (r) => num(r.high) },
  { title: '最低', cell: (r) => num(r.low) },
  { title: '收盘', cell: (r) => num(r.close) },
  { title: '涨跌幅', cell: (r) => pct(r.change_rate) },
  { title: '振幅', cell: (r) => pct(r.amplitude) },
  { title: '成交量', cell: (r) => num(r.volume) },
  { title: '成交额', cell: (r) => num(r.quote_volume, '#,##0') },
  { title: 'MA5', cell: (r) => num(r.ma5) },
  { title: 'MA10', cell: (r) => num(r.ma10) },
  { title: 'MA30', cell: (r) => num(r.ma30) },
  { title: 'MA60', cell: (r) => num(r.ma60) },
  { title: '偏离MA30', cell: (r) => pct(r.close_vs_ma30) },
  { title: 'DIF', cell: (r) => num(r.dif) },
  { title: 'DEA', cell: (r) => num(r.dea) },
  { title: 'MACD柱', cell: (r) => num(r.macd) },
  { title: 'K', cell: (r) => num(r.k) },
  { title: 'D', cell: (r) => num(r.d) },
  { title: 'J', cell: (r) => num(r.j) },
  { title: 'BOLL上轨', cell: (r) => num(r.boll_upper) },
  { title: 'BOLL中轨', cell: (r) => num(r.boll_mid) },
  { title: 'BOLL下轨', cell: (r) => num(r.boll_lower) },
]

/** 生成 xlsx 并下载；写入库按需加载，避免增大首屏体积 */
export async function writeXlsx(sheets: SheetDef[], fileName: string) {
  const { default: writeXlsxFile } = await import('write-excel-file/browser')
  const blob = await writeXlsxFile(sheets).toBlob()
  downloadBlob(blob, fileName)
}

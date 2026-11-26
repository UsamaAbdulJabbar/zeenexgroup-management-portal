/**
 * Report model shared by Excel, PDF and CSV exporters AND the on-screen preview, so all three always show
 * exactly the same numbers (spec 16.8). Build a ReportDefinition from real query results, then hand it to
 * buildXlsx / buildPdf / buildCsv.
 */
export type ColumnType = 'text' | 'money' | 'percent' | 'int' | 'date' | 'decimal';

export interface ReportColumn {
  key: string;
  header: string;
  type?: ColumnType;
  /** ISO currency code for 'money' columns (shown in the header, e.g. "Revenue (GBP)"). Defaults to the report currency. */
  currency?: string;
  /** Excel column width in characters (auto-sized when omitted). */
  width?: number;
}

export interface ReportTable {
  title?: string;
  columns: ReportColumn[];
  /** Values: money/percent/decimal as string|number (kept decimal-safe), dates as 'YYYY-MM-DD'. */
  rows: Record<string, unknown>[];
  /** Optional totals row keyed like rows. */
  totals?: Record<string, unknown>;
}

export interface SummaryMetric { label: string; value: unknown; type?: ColumnType; currency?: string }

export interface ReportChart {
  title: string;
  type: 'bar' | 'line';
  labels: string[];
  series: { name: string; values: number[] }[];
  /** 'money' charts are converted when a non-reporting currency is chosen. */
  unit?: 'money' | 'count';
}

export interface ReportSection {
  /** Excel worksheet name (<= 31 chars, no []:*?/\). */
  sheetName: string;
  title: string;
  summary?: SummaryMetric[];
  tables?: ReportTable[];
  /** Drawn in the PDF only (Excel sheets carry the tables). */
  charts?: ReportChart[];
}

export interface ReportDefinition {
  title: string;
  entityLabel: string;          // "All Businesses" or entity name
  periodLabel: string;          // "01 Nov 2026 – 18 Nov 2026"
  filters: { label: string; value: string }[];   // every applied filter, echoed in the export
  currency: string;             // reporting currency, e.g. GBP
  generatedAt: Date;
  generatedBy?: string;
  sections: ReportSection[];
}

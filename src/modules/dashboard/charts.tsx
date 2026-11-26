import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatMoney } from '@/lib/formatting/money';
export const PALETTE = ['#0a84ff', '#30d158', '#ff9f0a', '#bf5af2', '#ff453a', '#64d2ff', '#8e8e93', '#ff375f'];
export const num = (v: unknown) => Number(v ?? 0);
export function ChartCard({ title, empty, children }: { title: string; empty?: boolean; children: React.ReactNode }) {
  return <Card><CardHeader><CardTitle className="text-sm">{title}</CardTitle></CardHeader><CardContent className="h-64">{empty ? <p className="pt-10 text-center text-sm text-muted-foreground">No data for this period.</p> : <ResponsiveContainer width="100%" height="100%">{children as React.ReactElement}</ResponsiveContainer>}</CardContent></Card>;
}
const tip = { formatter: (v: unknown) => formatMoney(num(v)) };
export function LineCard({ title, data, x, lines, money = true }: { title: string; data: Record<string, unknown>[]; x: string; lines: { key: string; name: string }[]; money?: boolean }) {
  return <ChartCard title={title} empty={data.length === 0}><LineChart data={data}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey={x} fontSize={11} /><YAxis fontSize={11} /><Tooltip {...(money ? tip : {})} /><Legend />{lines.map((l, i) => <Line key={l.key} type="monotone" dataKey={l.key} name={l.name} stroke={PALETTE[i]} dot={false} strokeWidth={2} />)}</LineChart></ChartCard>;
}
export function BarCard({ title, data, x, bars, money = true, stacked = false, horizontal = false }: { title: string; data: Record<string, unknown>[]; x: string; bars: { key: string; name: string }[]; money?: boolean; stacked?: boolean; horizontal?: boolean }) {
  return <ChartCard title={title} empty={data.length === 0}><BarChart data={data} layout={horizontal ? 'vertical' : 'horizontal'}><CartesianGrid strokeDasharray="3 3" vertical={false} />{horizontal ? <><XAxis type="number" fontSize={11} /><YAxis type="category" dataKey={x} width={110} fontSize={11} /></> : <><XAxis dataKey={x} fontSize={11} /><YAxis fontSize={11} /></>}<Tooltip {...(money ? tip : {})} />{bars.length > 1 && <Legend />}{bars.map((b, i) => <Bar key={b.key} dataKey={b.key} name={b.name} fill={PALETTE[i]} stackId={stacked ? 's' : undefined} radius={stacked ? 0 : [3, 3, 0, 0]} />)}</BarChart></ChartCard>;
}
export function PieCard({ title, data }: { title: string; data: { name: string; value: number }[] }) {
  const d = data.filter((x) => x.value > 0);
  return <ChartCard title={title} empty={d.length === 0}><PieChart><Pie data={d} dataKey="value" nameKey="name" innerRadius={45} outerRadius={80}>{d.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} />)}</Pie><Tooltip {...tip} /><Legend /></PieChart></ChartCard>;
}

import { Badge } from '@/components/ui/card';
import { dec } from '@/lib/calculations';
import { cn } from '@/lib/utils';
import { formatMoney } from '@/lib/formatting/money';
import { label } from './api';

const tone = (s: string) => (['completed', 'fulfilled', 'paid', 'delivered'].includes(s) ? 'success' : ['cancelled', 'failed', 'refunded'].includes(s) ? 'danger' : ['partially_refunded', 'partial', 'unpaid'].includes(s) ? 'warning' : 'neutral') as 'success' | 'danger' | 'warning' | 'neutral';
export const StatusBadge = ({ value }: { value: string }) => <Badge tone={tone(value)}>{label(value)}</Badge>;

/** Profit with a clear visual indicator (colour + sign + text, never colour alone). */
export function Profit({ value, currency = 'GBP' }: { value: string | number; currency?: string }) {
  const v = dec(value); const cls = v.isNegative() ? 'text-destructive' : v.isZero() ? 'text-muted-foreground' : 'text-success';
  return <span className={cn('tabular font-medium', cls)}>{v.isNegative() ? '▼ ' : v.isZero() ? '■ ' : '▲ '}{formatMoney(value, currency)}</span>;
}

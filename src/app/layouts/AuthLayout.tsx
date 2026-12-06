import * as React from 'react';
import { BarChart3, Lock, ShoppingBag } from 'lucide-react';

const CSS = `
@keyframes zx-fade { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
@keyframes zx-draw { to { stroke-dashoffset: 0; } }
.zx-fade { animation: zx-fade .5s ease-out both; }
.zx-fade-2 { animation: zx-fade .6s .12s ease-out both; }
.zx-line { stroke-dasharray: 900; stroke-dashoffset: 900; animation: zx-draw 2s .3s ease-out forwards; }
@media (prefers-reduced-motion: reduce) { .zx-fade,.zx-fade-2 { animation: none; } .zx-line { animation: none; stroke-dashoffset: 0; } }
`;

function Logo({ dark = false }: { dark?: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <div className="grid h-10 w-10 place-items-center rounded-lg bg-primary text-lg font-bold text-primary-foreground">Z</div>
      <div className="leading-tight">
        <div className={`text-base font-semibold tracking-tight ${dark ? 'text-white' : 'text-foreground'}`}>Zeenex Group</div>
        <div className={`text-xs ${dark ? 'text-white/60' : 'text-muted-foreground'}`}>Business Management Portal</div>
      </div>
    </div>
  );
}

const FEATURES = [
  { icon: ShoppingBag, title: 'One view of every store', text: 'Orders from WooCommerce and Shopify with supplier costs matched automatically.' },
  { icon: BarChart3, title: 'Profit you can trust', text: 'Sales, expenses, monthly closing and shareholder distributions in one place.' },
  { icon: Lock, title: 'Controlled access', text: 'Role-based permissions and a full audit trail on important activity.' },
];

function BrandPanel() {
  return (
    <aside className="relative hidden flex-col justify-between overflow-hidden bg-[#0b1220] p-12 text-white lg:flex">
      <div aria-hidden className="absolute inset-0 opacity-[.07]" style={{ backgroundImage: 'linear-gradient(#fff 1px, transparent 1px), linear-gradient(90deg, #fff 1px, transparent 1px)', backgroundSize: '44px 44px' }} />
      <div aria-hidden className="absolute -bottom-24 -right-24 h-96 w-96 rounded-full bg-primary/25 blur-[110px]" />
      <svg aria-hidden viewBox="0 0 600 220" className="absolute inset-x-0 bottom-0 w-full opacity-60" preserveAspectRatio="none">
        <defs><linearGradient id="zx-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="hsl(var(--primary))" stopOpacity=".35" /><stop offset="1" stopColor="hsl(var(--primary))" stopOpacity="0" /></linearGradient></defs>
        <path d="M0 170 C60 160 90 120 150 128 S250 150 310 100 S420 70 470 60 S560 30 600 20 L600 220 L0 220 Z" fill="url(#zx-area)" />
        <path className="zx-line" d="M0 170 C60 160 90 120 150 128 S250 150 310 100 S420 70 470 60 S560 30 600 20" fill="none" stroke="hsl(var(--primary))" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
      <div className="relative zx-fade"><Logo dark /></div>
      <div className="relative zx-fade-2 max-w-md space-y-8">
        <div className="space-y-3">
          <h2 className="text-[34px] font-semibold leading-tight tracking-tight">Run every business from one trusted dashboard.</h2>
          <p className="text-[15px] leading-relaxed text-white/65">Sales, costs, profit and payouts for Zeenex Mart and Zeepets, consolidated and reported in pounds sterling.</p>
        </div>
        <ul className="space-y-5">
          {FEATURES.map(({ icon: Icon, title, text }) => (
            <li key={title} className="flex gap-4">
              <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-white/10 ring-1 ring-white/15"><Icon className="h-[18px] w-[18px]" /></div>
              <div><p className="text-sm font-semibold">{title}</p><p className="mt-0.5 text-sm leading-relaxed text-white/60">{text}</p></div>
            </li>))}
        </ul>
      </div>
      <p className="relative text-xs text-white/45">© {new Date().getFullYear()} Zeenex Group. Authorised users only.</p>
    </aside>
  );
}

export function AuthLayout({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <div className="grid min-h-screen bg-background lg:grid-cols-[1.1fr_1fr]">
      <style>{CSS}</style>
      <BrandPanel />
      <main className="flex items-center justify-center px-6 py-12 sm:px-12">
        <div className="zx-fade w-full max-w-[400px] space-y-8">
          <div className="lg:hidden"><Logo /></div>
          <div className="space-y-2">
            <h1 className="text-[28px] font-semibold leading-tight tracking-tight">{title}</h1>
            {subtitle && <p className="text-sm leading-relaxed text-muted-foreground">{subtitle}</p>}
          </div>
          <div className="[&_input]:h-11 [&_button[type=submit]]:h-11 [&_button[type=submit]]:text-sm [&_button[type=submit]]:font-semibold">{children}</div>
          <p className="flex items-center justify-center gap-1.5 border-t pt-5 text-xs text-muted-foreground"><Lock className="h-3 w-3" />Secure sign-in. Access is by invitation only.</p>
        </div>
      </main>
    </div>
  );
}

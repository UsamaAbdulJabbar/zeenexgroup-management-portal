import * as React from 'react';

export function AuthLayout({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[1fr_28rem]">
      <div className="hidden flex-col justify-between bg-gradient-to-br from-[#0a84ff] via-[#2f6bff] to-[#7a4dff] p-12 text-white/80 lg:flex">
        <div className="flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-white/20 font-bold text-white backdrop-blur">Z</div>
          <span className="text-lg font-semibold text-white">Zeenex Group</span>
        </div>
        <div className="max-w-md space-y-3">
          <h2 className="text-4xl font-bold leading-tight tracking-tight text-white">One system for every sale, cost and payout.</h2>
          <p className="text-sm leading-relaxed">Sales, supplier costs, currency conversion, payment fees, expenses and shareholder distributions for every business in the group.</p>
        </div>
        <p className="text-xs">© {new Date().getFullYear()} Zeenex Group</p>
      </div>
      <div className="flex items-center justify-center p-6">
        <div className="page-in glass w-full max-w-sm space-y-6 rounded-3xl border border-border/60 p-8 shadow-float">
          <div className="space-y-1.5">
            <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
            {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}

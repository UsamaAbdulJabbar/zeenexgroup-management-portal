import * as React from 'react';

const CSS = `
@keyframes zx-float-a { 0%,100% { transform: translate3d(0,0,0) scale(1); } 50% { transform: translate3d(40px,-30px,0) scale(1.12); } }
@keyframes zx-float-b { 0%,100% { transform: translate3d(0,0,0) scale(1); } 50% { transform: translate3d(-50px,35px,0) scale(1.18); } }
@keyframes zx-float-c { 0%,100% { transform: translate3d(0,0,0); } 50% { transform: translate3d(30px,40px,0); } }
@keyframes zx-rise { from { opacity: 0; transform: translateY(18px) scale(.985); } to { opacity: 1; transform: none; } }
@keyframes zx-bar-a { 0% { width: 8%; } 55% { width: 86%; } 100% { width: 74%; } }
@keyframes zx-bar-b { 0% { width: 8%; } 55% { width: 64%; } 100% { width: 92%; } }
@keyframes zx-fall { 0% { transform: translateY(-10%); opacity: 0; } 8% { opacity: .9; } 90% { opacity: .9; } 100% { transform: translateY(80vh); opacity: 0; } }
@keyframes zx-riseup { 0% { transform: translateY(0); opacity: 0; } 15% { opacity: 1; } 80% { opacity: 1; } 100% { transform: translateY(-420px); opacity: 0; } }
@keyframes zx-spin { from { transform: rotate(-35deg) rotateY(0deg); } to { transform: rotate(35deg) rotateY(70deg); } }
@keyframes zx-bob { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-8px); } }
@keyframes zx-shine { from { background-position: 200% 0; } to { background-position: -200% 0; } }
@keyframes zx-dash { to { stroke-dashoffset: 0; } }
.zx-rise { animation: zx-rise .7s cubic-bezier(.2,.8,.2,1) both; }
.zx-rise-d1 { animation: zx-rise .8s .15s cubic-bezier(.2,.8,.2,1) both; }
.zx-rise-d2 { animation: zx-rise .8s .3s cubic-bezier(.2,.8,.2,1) both; }
.zx-rise-d3 { animation: zx-rise .8s .6s cubic-bezier(.2,.8,.2,1) both; }
.zx-bob-a { animation: zx-bob 6s ease-in-out infinite; }
.zx-bob-b { animation: zx-bob 7s .8s ease-in-out infinite; }
.zx-fall { animation: zx-fall linear infinite; }
.zx-rise-up { animation: zx-riseup ease-in-out infinite; opacity: 0; }
.zx-spin-a { animation: zx-spin 3.2s ease-in-out infinite alternate; }
.zx-spin-b { animation: zx-spin 2.6s ease-in-out infinite alternate-reverse; }
.zx-orb-a { animation: zx-float-a 14s ease-in-out infinite; }
.zx-orb-b { animation: zx-float-b 17s ease-in-out infinite; }
.zx-orb-c { animation: zx-float-c 20s ease-in-out infinite; }
.zx-bar-a { animation: zx-bar-a 5s ease-in-out infinite alternate; }
.zx-bar-b { animation: zx-bar-b 6.5s ease-in-out infinite alternate; }
.zx-bob { animation: zx-bob 6s ease-in-out infinite; }
.zx-spark { stroke-dasharray: 400; stroke-dashoffset: 400; animation: zx-dash 2.2s .5s ease-out forwards; }
.zx-title { background: linear-gradient(100deg, #fff 20%, #9ecbff 40%, #d6b8ff 60%, #fff 80%); background-size: 200% auto; -webkit-background-clip: text; background-clip: text; color: transparent; animation: zx-shine 9s linear infinite; }
.zx-grain { background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/></filter><rect width='100%' height='100%' filter='url(%23n)' opacity='.55'/></svg>"); mix-blend-mode: overlay; opacity: .18; }
@media (prefers-reduced-motion: reduce) { .zx-rise,.zx-orb-a,.zx-orb-b,.zx-orb-c,.zx-bar-a,.zx-bar-b,.zx-bob,.zx-bob-a,.zx-bob-b,.zx-fall,.zx-rise-up,.zx-spin-a,.zx-spin-b,.zx-rise-d1,.zx-rise-d2,.zx-rise-d3,.zx-title { animation: none !important; } .zx-spark { animation: none; stroke-dashoffset: 0; } .zx-bar-a { width: 80%; } .zx-bar-b { width: 60%; } }
`;

function Logo({ className = '' }: { className?: string }) {
  return (
    <div className={`flex items-center gap-3 ${className}`}>
      <div className="grid h-11 w-11 place-items-center rounded-2xl bg-gradient-to-br from-[#ffe29a] to-[#c9962b] text-lg font-extrabold text-black shadow-lg shadow-amber-500/30">Z</div>
      <span className="text-lg font-semibold tracking-tight">Zeenex Group</span>
    </div>
  );
}

/** Original illustrated characters (soft 3D-clay style, full body): Usama and Yousra. */
const SOFT = (id: string, c1: string, c2: string) => (
  <radialGradient id={id} cx=".35" cy=".3" r=".9"><stop offset="0" stopColor={c1} /><stop offset="1" stopColor={c2} /></radialGradient>
);

function Defs() {
  return (
    <defs>
      {SOFT('g-skin-m', '#f0bf93', '#c98a5c')}{SOFT('g-skin-f', '#fbd9bd', '#e4aa80')}
      {SOFT('g-white', '#ffffff', '#dcd9d4')}{SOFT('g-cream', '#fff7ea', '#d9ccb6')}
      {SOFT('g-dark', '#5c5f66', '#25272c')}{SOFT('g-charc', '#4a4c52', '#1c1d21')}
      {SOFT('g-beige', '#e8cfa6', '#bf9f6f')}{SOFT('g-hair', '#6b4a3a', '#2a1b14')}
      {SOFT('g-yellow', '#ffe27a', '#e0a824')}{SOFT('g-lens', '#4a4a52', '#08080b')}
      <pattern id="knit" width="5" height="5" patternUnits="userSpaceOnUse"><path d="M0 2.5 H5" stroke="#000" strokeOpacity=".18" strokeWidth="1.2" /></pattern>
      <pattern id="fluff" width="6" height="6" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.3" fill="#b9b4aa" fillOpacity=".35" /><circle cx="5" cy="5" r="1.1" fill="#b9b4aa" fillOpacity=".3" /></pattern>
    </defs>
  );
}

function Sneaker({ x, flip = false }: { x: number; flip?: boolean }) {
  return (
    <g transform={`translate(${x} 0)${flip ? ' scale(-1 1)' : ''}`}>
      <path d="M-24 452 C-26 438 -16 430 -2 428 C8 432 18 438 28 442 C34 446 34 452 30 456 L-22 458Z" fill="url(#g-white)" />
      <path d="M-24 456 L30 458" stroke="#c9c5bd" strokeWidth="4" strokeLinecap="round" />
      <path d="M-4 430 L10 438 M-8 436 L8 444" stroke="#cfcac2" strokeWidth="2" strokeLinecap="round" />
    </g>
  );
}

function Usama() {
  return (
    <svg viewBox="0 0 200 470" className="h-full w-full" aria-label="Usama">
      <Defs />
      <ellipse cx="100" cy="458" rx="66" ry="7" fill="#000" opacity=".28" />
      {/* beige wide pants with rolled cuffs */}
      <path d="M58 268 L142 268 L150 420 L104 420 L100 300 L96 420 L50 420Z" fill="url(#g-beige)" />
      <rect x="49" y="404" width="52" height="18" rx="9" fill="#d8bd8e" /><rect x="100" y="404" width="52" height="18" rx="9" fill="#d8bd8e" />
      <path d="M142 330 h12 v34 h-12z" fill="#d6bb8c" />
      <Sneaker x={76} /><Sneaker x={126} flip />
      {/* white hoodie body */}
      <path d="M72 150 L128 150 L134 282 L66 282Z" fill="url(#g-white)" />
      <path d="M90 168 L88 236 M110 168 L112 236" stroke="#e8b84a" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="100" cy="186" r="3.4" fill="#cfd3da" />
      {/* dark knit jacket */}
      <path d="M48 156 C60 148 70 150 74 156 L78 288 L44 290 C40 250 42 190 48 156Z" fill="url(#g-dark)" />
      <path d="M152 156 C140 148 130 150 126 156 L122 288 L156 290 C160 250 158 190 152 156Z" fill="url(#g-dark)" />
      <path d="M48 156 C60 148 70 150 74 156 L78 288 L44 290 C40 250 42 190 48 156Z M152 156 C140 148 130 150 126 156 L122 288 L156 290 C160 250 158 190 152 156Z" fill="url(#knit)" />
      {/* sleeves, hands in pockets */}
      <path d="M48 164 C32 190 26 226 40 252 L66 268" stroke="url(#g-dark)" strokeWidth="26" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <path d="M152 164 C168 190 174 226 160 252 L134 268" stroke="url(#g-dark)" strokeWidth="26" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <ellipse cx="72" cy="268" rx="9" ry="6" fill="url(#g-skin-m)" /><ellipse cx="128" cy="268" rx="9" ry="6" fill="url(#g-skin-m)" />
      {/* hood */}
      <path d="M66 146 C66 128 82 122 100 126 C118 122 134 128 134 146 C128 162 114 166 100 164 C86 166 72 162 66 146Z" fill="url(#g-white)" />
      <path d="M84 150 C92 160 108 160 116 150" stroke="#cfcac2" strokeWidth="2" fill="none" />
      {/* neck + head */}
      <rect x="90" y="108" width="20" height="26" rx="8" fill="#c98a5c" />
      <ellipse cx="73" cy="86" rx="5" ry="9" fill="#cc8f62" /><ellipse cx="127" cy="86" rx="5" ry="9" fill="#cc8f62" />
      <circle cx="72" cy="96" r="2.6" fill="#f3c24a" /><circle cx="128" cy="96" r="2.6" fill="#f3c24a" />
      <path d="M72 78 C72 52 84 44 100 44 C116 44 128 52 128 78 L128 96 C128 118 116 130 100 130 C84 130 72 118 72 96Z" fill="url(#g-skin-m)" />
      {/* pompadour */}
      <path d="M70 82 C62 44 78 22 106 22 C128 22 138 40 128 62 C126 50 118 44 104 44 C90 42 80 52 76 68 C74 74 72 78 70 82Z" fill="url(#g-hair)" />
      <path d="M84 36 C96 26 118 26 124 40 C112 34 96 36 88 44Z" fill="#8a6350" opacity=".55" />
      <path d="M72 66 C70 76 70 84 72 90 M128 66 C130 76 130 84 128 90" stroke="#2a1b14" strokeWidth="5" strokeLinecap="round" />
      {/* square sunglasses */}
      <rect x="72" y="74" width="26" height="19" rx="5" fill="url(#g-lens)" stroke="#0b0b0e" strokeWidth="3" />
      <rect x="102" y="74" width="26" height="19" rx="5" fill="url(#g-lens)" stroke="#0b0b0e" strokeWidth="3" />
      <path d="M96 78 H104" stroke="#0b0b0e" strokeWidth="3" /><path d="M70 74 H130" stroke="#0b0b0e" strokeWidth="4" strokeLinecap="round" />
      <path d="M76 78 l8 0" stroke="#fff" strokeOpacity=".35" strokeWidth="2" strokeLinecap="round" /><path d="M106 78 l8 0" stroke="#fff" strokeOpacity=".35" strokeWidth="2" strokeLinecap="round" />
      {/* nose, moustache, smirk */}
      <path d="M100 92 q-4 10 3 12" stroke="#b27447" strokeWidth="2.2" strokeLinecap="round" fill="none" />
      <path d="M86 111 Q93 104 100 108 Q107 104 114 111 Q107 112 100 110 Q93 112 86 111Z" fill="#2a1b14" />
      <path d="M92 118 Q101 123 110 116" stroke="#8a4636" strokeWidth="2.4" strokeLinecap="round" fill="none" />
    </svg>
  );
}

function Yousra() {
  return (
    <svg viewBox="0 0 200 470" className="h-full w-full" aria-label="Yousra">
      <Defs />
      <ellipse cx="100" cy="458" rx="58" ry="6.5" fill="#000" opacity=".28" />
      <g transform="translate(100 460) scale(.93) translate(-100 -460)">
        {/* ankles + socks */}
        <rect x="70" y="408" width="13" height="30" fill="url(#g-skin-f)" /><rect x="117" y="408" width="13" height="30" fill="url(#g-skin-f)" />
        <rect x="68" y="432" width="17" height="14" rx="5" fill="#fff" /><rect x="115" y="432" width="17" height="14" rx="5" fill="#fff" />
        <Sneaker x={76} /><Sneaker x={124} flip />
        {/* wide-leg cropped charcoal pants */}
        <path d="M62 262 L138 262 L150 412 L103 412 L100 296 L97 412 L50 412Z" fill="url(#g-charc)" />
        {/* yellow top + white fluffy jacket */}
        <path d="M80 148 L120 148 L124 262 L76 262Z" fill="url(#g-yellow)" />
        <path d="M54 152 C66 142 78 146 82 152 L86 266 L44 268 C40 222 44 184 54 152Z" fill="url(#g-white)" />
        <path d="M146 152 C134 142 122 146 118 152 L114 266 L156 268 C160 222 156 184 146 152Z" fill="url(#g-white)" />
        <path d="M54 152 C66 142 78 146 82 152 L86 266 L44 268 C40 222 44 184 54 152Z M146 152 C134 142 122 146 118 152 L114 266 L156 268 C160 222 156 184 146 152Z" fill="url(#fluff)" />
        <path d="M100 218 V262" stroke="#e8e4da" strokeWidth="2" /><path d="M96 262 v10" stroke="#e8b84a" strokeWidth="2" strokeLinecap="round" />
        {/* crossed arms */}
        <path d="M50 160 C40 186 40 206 52 214 L112 208" stroke="url(#g-white)" strokeWidth="23" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        <path d="M150 160 C160 186 160 210 148 220 L90 226" stroke="url(#g-white)" strokeWidth="23" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        <path d="M50 160 C40 186 40 206 52 214 L112 208 M150 160 C160 186 160 210 148 220 L90 226" stroke="url(#fluff)" strokeWidth="23" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        <rect x="104" y="200" width="9" height="17" rx="4" fill="url(#g-yellow)" /><ellipse cx="121" cy="208" rx="8" ry="6" fill="url(#g-skin-f)" />
        <ellipse cx="82" cy="226" rx="8" ry="6" fill="url(#g-skin-f)" />
        {/* neck + head */}
        <rect x="91" y="112" width="18" height="30" rx="8" fill="#e4aa80" />
        <path d="M72 90 C72 62 84 52 100 52 C116 52 128 62 128 90 C128 112 116 124 100 124 C84 124 72 112 72 90Z" fill="url(#g-skin-f)" />
        {/* hair strands, ear hoops */}
        <path d="M72 78 C68 96 68 112 72 130 M128 78 C132 96 132 112 128 130" stroke="#3a2418" strokeWidth="3" strokeLinecap="round" fill="none" />
        <circle cx="130" cy="118" r="6" fill="none" stroke="#e8b84a" strokeWidth="2" />
        {/* bun + beanie */}
        <circle cx="100" cy="28" r="15" fill="url(#g-hair)" /><path d="M90 26 q10 -10 20 0 M92 34 q8 -6 16 0" stroke="#8a6350" strokeWidth="2" fill="none" strokeLinecap="round" opacity=".7" />
        <path d="M68 66 C68 40 84 36 100 36 C116 36 132 40 132 66 C132 70 128 72 126 70 L74 70 C72 72 68 70 68 66Z" fill="url(#g-white)" />
        <rect x="66" y="58" width="68" height="16" rx="8" fill="url(#g-cream)" /><rect x="66" y="58" width="68" height="16" rx="8" fill="url(#knit)" />
        {/* round sunglasses */}
        <circle cx="88" cy="86" r="14" fill="url(#g-lens)" stroke="#0b0b0e" strokeWidth="3" /><circle cx="112" cy="86" r="14" fill="url(#g-lens)" stroke="#0b0b0e" strokeWidth="3" />
        <path d="M99 84 Q100 82 101 84" stroke="#0b0b0e" strokeWidth="2.6" fill="none" />
        <path d="M80 80 q5 -4 10 -3 M104 80 q5 -4 10 -3" stroke="#fff" strokeOpacity=".4" strokeWidth="2" strokeLinecap="round" fill="none" />
        {/* nose + lips */}
        <path d="M100 98 q-2 6 2 7" stroke="#cf9770" strokeWidth="2" strokeLinecap="round" fill="none" />
        <path d="M91 112 Q101 119 111 112 Q101 114 91 112Z" fill="#c23a52" stroke="#c23a52" strokeWidth="2.2" strokeLinejoin="round" />
        <ellipse cx="82" cy="104" rx="5" ry="3" fill="#f08a8a" opacity=".3" /><ellipse cx="118" cy="104" rx="5" ry="3" fill="#f08a8a" opacity=".3" />
      </g>
    </svg>
  );
}

function Note({ c = '#2fbf71' }: { c?: string }) {
  return (
    <svg viewBox="0 0 64 32" className="h-full w-full" aria-hidden>
      <rect x="1" y="1" width="62" height="30" rx="5" fill={c} stroke="#0b3d24" strokeOpacity=".5" />
      <rect x="5" y="5" width="54" height="22" rx="3" fill="none" stroke="#fff" strokeOpacity=".35" />
      <circle cx="32" cy="16" r="8" fill="#fff" fillOpacity=".25" />
      <text x="32" y="21" textAnchor="middle" fontSize="13" fontWeight="800" fill="#fff">£</text>
    </svg>
  );
}
function Coin() {
  return (
    <svg viewBox="0 0 32 32" className="h-full w-full" aria-hidden>
      <circle cx="16" cy="16" r="14" fill="url(#coin-g)" stroke="#9a6d12" /><circle cx="16" cy="16" r="10" fill="none" stroke="#fff" strokeOpacity=".5" />
      <text x="16" y="21" textAnchor="middle" fontSize="14" fontWeight="800" fill="#7a5208">£</text>
    </svg>
  );
}

/** Falling money + rising order chips behind the characters (decorative). */
function MoneyRain() {
  const drops = [
    { l: 6, d: 0, t: 9, s: 34, k: 'n' }, { l: 18, d: 2.5, t: 11, s: 24, k: 'c' }, { l: 30, d: 5, t: 10, s: 38, k: 'n' }, { l: 42, d: 1, t: 12, s: 22, k: 'c' },
    { l: 54, d: 3.5, t: 9.5, s: 36, k: 'n' }, { l: 66, d: 6, t: 11, s: 26, k: 'c' }, { l: 78, d: 0.8, t: 10.5, s: 40, k: 'n' }, { l: 90, d: 4.2, t: 12, s: 24, k: 'c' },
    { l: 24, d: 7.5, t: 11, s: 30, k: 'n' }, { l: 72, d: 8.5, t: 10, s: 28, k: 'n' }, { l: 48, d: 9.5, t: 12, s: 22, k: 'c' }, { l: 12, d: 10.5, t: 9, s: 26, k: 'c' },
  ];
  const orders = [
    { l: 4, d: 0, t: 11, txt: 'New order' }, { l: 70, d: 3.5, t: 12, txt: 'Payment received' }, { l: 36, d: 7, t: 13, txt: 'Order shipped' }, { l: 78, d: 9.5, t: 11, txt: 'New order' },
  ];
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      <svg width="0" height="0" className="absolute"><defs><linearGradient id="coin-g" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stopColor="#fff0b3" /><stop offset="1" stopColor="#e0a526" /></linearGradient></defs></svg>
      {drops.map((m, i) => (
        <div key={i} className="zx-fall absolute -top-12" style={{ left: `${m.l}%`, width: m.k === 'n' ? m.s * 1.7 : m.s, height: m.k === 'n' ? m.s : m.s, animationDuration: `${m.t}s`, animationDelay: `${m.d}s`, opacity: 0.85 }}>
          <div className={i % 2 ? 'zx-spin-a h-full w-full' : 'zx-spin-b h-full w-full'}>{m.k === 'n' ? <Note c={i % 3 === 0 ? '#3b82f6' : '#2fbf71'} /> : <Coin />}</div>
        </div>
      ))}
      {orders.map((o, i) => (
        <div key={i} className="zx-rise-up absolute -bottom-10 flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-[11px] font-medium text-white backdrop-blur-md" style={{ left: `${o.l}%`, animationDuration: `${o.t}s`, animationDelay: `${o.d}s` }}>
          <span className="grid h-4 w-4 place-items-center rounded-full bg-emerald-400 text-[10px] font-bold text-black">✓</span>{o.txt}
        </div>
      ))}
    </div>
  );
}

function Skyline() {
  const b = [[0, 70, 34], [30, 110, 26], [54, 80, 30], [82, 140, 24], [104, 96, 34], [136, 124, 28], [162, 78, 30], [190, 150, 26], [214, 100, 34], [246, 130, 24], [268, 84, 32], [298, 116, 28], [324, 72, 34], [356, 138, 26], [380, 90, 30], [408, 120, 30]];
  return (
    <svg viewBox="0 0 440 160" preserveAspectRatio="none" className="absolute inset-x-0 bottom-0 h-40 w-full opacity-70" aria-hidden>
      {b.map(([x, h, w], i) => (
        <g key={i}><rect x={x} y={160 - h} width={w} height={h} fill="#0a0d18" />
          {Array.from({ length: Math.floor(h / 18) }).map((_, k) => <rect key={k} x={x + 5 + ((k * 7 + i) % 3) * 8} y={160 - h + 8 + k * 16} width="3" height="4" rx="1" fill="#ffd27a" opacity={((k + i) % 3 === 0) ? 0.85 : 0.25} />)}
        </g>
      ))}
    </svg>
  );
}

function ArtPanel() {
  return (
    <div className="relative hidden overflow-hidden rounded-[28px] bg-gradient-to-b from-[#ffa66b] via-[#f47b3d] to-[#c9491a] text-white lg:flex lg:flex-col lg:justify-between lg:p-8">
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute left-1/2 top-[18%] h-[26rem] w-[26rem] -translate-x-1/2 rounded-full bg-[#ffe3c4] opacity-50 blur-[80px]" />
        <div className="zx-orb-a absolute -left-24 top-1/3 h-72 w-72 rounded-full bg-[#ff5e8a] opacity-30 blur-[90px]" />
        <div className="zx-orb-b absolute -right-24 bottom-10 h-80 w-80 rounded-full bg-[#ffd36a] opacity-40 blur-[100px]" />
        <div className="zx-grain absolute inset-0" />
      </div>
      <Skyline />
      <MoneyRain />

      <div className="relative flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="grid h-9 w-9 place-items-center rounded-xl bg-black/80 text-sm font-extrabold text-[#ffd98a]">Z</div>
          <span className="text-sm font-semibold tracking-wide text-white">ZEENEX GROUP</span>
        </div>
        <span className="flex items-center gap-1.5 rounded-full border border-white/30 bg-black/25 px-3 py-1 text-[11px] text-white/90 backdrop-blur"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-300" />Live</span>
      </div>

      <div className="relative mb-6 flex items-end justify-center">
        <div className="zx-rise-d1 relative -mr-2 h-[20rem] w-[9.2rem] drop-shadow-[0_16px_18px_rgba(90,30,0,.35)]">
          <div className="zx-bob-b h-full w-full"><Yousra /></div>
          <div className="zx-rise-d3 absolute -bottom-9 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-2xl border border-white/30 bg-black/70 px-4 py-1.5 text-center backdrop-blur-xl">
            <div className="text-sm font-bold leading-none text-white">Yousra</div><div className="mt-1 text-[9px] uppercase tracking-[.22em] text-[#ffd98a]">Director</div>
          </div>
        </div>
        <div className="zx-rise-d2 relative -ml-2 h-[21rem] w-[9.2rem] drop-shadow-[0_16px_18px_rgba(90,30,0,.35)]">
          <div className="zx-bob-a h-full w-full"><Usama /></div>
          <div className="zx-rise-d3 absolute -bottom-9 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-2xl border border-white/30 bg-black/70 px-4 py-1.5 text-center backdrop-blur-xl">
            <div className="text-sm font-bold leading-none text-white">Usama</div><div className="mt-1 text-[9px] uppercase tracking-[.22em] text-[#ffd98a]">Director</div>
          </div>
        </div>
      </div>

      <div className="relative z-10 mt-6 space-y-1 rounded-3xl border border-white/15 bg-black/55 p-4 backdrop-blur-xl">
        <h2 className="zx-title text-[24px] font-bold leading-[1.1] tracking-tight">Run the empire. Own every number.</h2>
        <p className="max-w-sm text-[12px] leading-relaxed text-white/65">Sales, costs and payouts for every business in the group, in one private command centre.</p>
      </div>
    </div>
  );
}

export function AuthLayout({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#070a14] p-3 sm:p-6">
      <style>{CSS}</style>
      {/* page backdrop */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="zx-orb-a absolute -left-40 -top-40 h-[34rem] w-[34rem] rounded-full bg-[#0a84ff] opacity-30 blur-[120px]" />
        <div className="zx-orb-b absolute -bottom-48 -right-32 h-[36rem] w-[36rem] rounded-full bg-[#bf5af2] opacity-25 blur-[130px]" />
      </div>

      <div className="zx-rise relative grid w-full max-w-[1080px] gap-2 rounded-[34px] border border-white/10 bg-white/[0.06] p-2.5 shadow-[0_40px_120px_-20px_rgba(0,0,0,.7)] backdrop-blur-2xl lg:min-h-[640px] lg:grid-cols-[1.05fr_1fr]">
        <ArtPanel />
        <div className="flex items-center justify-center rounded-[28px] bg-background px-6 py-10 sm:px-12">
          <div className="w-full max-w-sm space-y-7">
            <div className="space-y-5">
              <Logo className="lg:hidden" />
              <div className="space-y-2">
                <h1 className="text-[32px] font-bold leading-tight tracking-tight">{title}</h1>
                {subtitle && <p className="text-sm leading-relaxed text-muted-foreground">{subtitle}</p>}
              </div>
              <div className="h-px bg-gradient-to-r from-border via-border to-transparent" />
            </div>
            <div className="[&_input]:h-12 [&_input]:rounded-2xl [&_button[type=submit]]:h-12 [&_button[type=submit]]:rounded-2xl [&_button[type=submit]]:bg-gradient-to-r [&_button[type=submit]]:from-[#ffe29a] [&_button[type=submit]]:to-[#c9962b] [&_button[type=submit]]:text-black [&_button[type=submit]]:text-[15px] [&_button[type=submit]]:font-semibold [&_button[type=submit]]:shadow-lg [&_button[type=submit]]:shadow-amber-500/30 [&_button[type=submit]]:transition [&_button[type=submit]]:hover:-translate-y-0.5 [&_button[type=submit]]:hover:shadow-xl">
              {children}
            </div>
            <p className="text-center text-xs text-muted-foreground">Secure sign-in · Access is invite-only</p>
          </div>
        </div>
      </div>
    </div>
  );
}

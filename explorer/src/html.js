// HTML escaping, the page stylesheet and security headers.
// Every value interpolated with the `html` tag is escaped unless it is itself SafeHtml.

import crypto from 'node:crypto';

export class SafeHtml {
  constructor(value) {
    this.value = value;
  }
  toString() {
    return this.value;
  }
}

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ESCAPES[c]);
export const raw = (s) => new SafeHtml(String(s));

function render(v) {
  if (v === null || v === undefined || v === false) return '';
  if (v instanceof SafeHtml) return v.value;
  if (Array.isArray(v)) return v.map(render).join('');
  return escapeHtml(v);
}

export function html(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i++) out += render(values[i]) + strings[i + 1];
  return new SafeHtml(out);
}

export const CSS = `
:root{--bg:#f7f7f5;--fg:#1b1c1e;--muted:#5d6166;--line:#e1e1dc;--card:#fff;--accent:#0b62c4;--accent-fg:#fff;
--pq:#0b6e45;--pq-bg:#e0f3e9;--mr:#5f37a8;--mr-bg:#eee7fa;--warn:#8a5200;--warn-bg:#fcefd8;--code:#f0f0ec;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#121315;--fg:#e6e6e2;--muted:#9ba0a6;--line:#2b2d31;--card:#1a1b1e;
--accent:#6aaeff;--accent-fg:#0b1a2c;--pq:#62d49d;--pq-bg:#0f2a1e;--mr:#c1a3ff;--mr-bg:#251a3b;--warn:#f1b35a;--warn-bg:#31230c;--code:#222327}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
.wrap{max-width:1100px;margin:0 auto;padding:0 16px}
header{background:var(--card);border-bottom:1px solid var(--line)}
.top{display:flex;flex-wrap:wrap;gap:10px 18px;align-items:center;padding:12px 16px}
.brand{font-weight:700;color:var(--fg);white-space:nowrap}.brand small{color:var(--muted);font-weight:500;margin-left:6px}
nav{display:flex;gap:14px}
form.search{display:flex;gap:6px;flex:1 1 280px;margin-left:auto;max-width:520px}
input,button{font:inherit;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--fg)}
input{flex:1;min-width:0}
button{background:var(--accent);border-color:var(--accent);color:var(--accent-fg);font-weight:600;cursor:pointer}
main.wrap{padding:22px 16px 40px}
h1{font-size:1.4rem;margin:0 0 12px;line-height:1.25}h2{font-size:1.1rem;margin:28px 0 10px}h3{font-size:1rem;margin:0 0 8px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin:12px 0}
.stat{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px 12px;min-width:0}
.stat b{display:block;font-size:1.15rem;overflow-wrap:anywhere}.stat span{color:var(--muted);font-size:.84rem}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin:10px 0;min-width:0}
.scroll{overflow-x:auto;background:var(--card);border:1px solid var(--line);border-radius:10px}
table{width:100%;border-collapse:collapse;font-size:.92rem}
th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line);vertical-align:top}
tr:last-child td{border-bottom:0}
th{color:var(--muted);font-weight:600;font-size:.78rem;text-transform:uppercase;letter-spacing:.03em;white-space:nowrap}
td.num,th.num{text-align:right;white-space:nowrap}
.mono,code,pre{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.86em}
.mono{overflow-wrap:anywhere}.nw{white-space:nowrap;overflow-wrap:normal}
dl.kv{display:grid;grid-template-columns:minmax(120px,max-content) 1fr;gap:6px 18px;margin:0}
dl.kv dt{color:var(--muted)}dl.kv dd{margin:0;min-width:0;overflow-wrap:anywhere}dl.kv+dl.kv{margin-top:6px}
.badges{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0 12px}
.badge{display:inline-block;padding:1px 9px;border-radius:999px;font-size:.78rem;font-weight:600;line-height:1.6}
.b-pq{background:var(--pq-bg);color:var(--pq)}.b-mr{background:var(--mr-bg);color:var(--mr)}
.b-warn{background:var(--warn-bg);color:var(--warn)}.b-mut{background:var(--code);color:var(--muted)}
pre.asm{background:var(--code);padding:10px;border-radius:8px;white-space:pre-wrap;overflow-wrap:anywhere;margin:8px 0 0}
.note{color:var(--muted);font-size:.9rem}
.alert{padding:10px 12px;border-radius:8px;margin:12px 0;border:1px solid var(--line);overflow-wrap:anywhere}
.alert.ok{background:var(--pq-bg)}.alert.err{background:var(--warn-bg)}.alert.info{background:var(--code)}
form.faucet{display:grid;gap:12px;max-width:560px}
form.faucet label{display:grid;gap:4px;font-weight:600}
form.faucet button{justify-self:start;padding:9px 16px}
.pager{display:flex;gap:14px;align-items:center;margin:10px 0}
footer{border-top:1px solid var(--line);color:var(--muted);font-size:.85rem}
footer .wrap{padding:16px}
@media (max-width:600px){dl.kv{grid-template-columns:1fr;gap:2px}dl.kv dd{margin-bottom:8px}.hide-sm{display:none}}
`;

export const STYLE_HASH = crypto.createHash('sha256').update(CSS).digest('base64');

const FAVICON_SVG =
  "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'><rect width='32' height='32' rx='7' fill='#5f37a8'/>" +
  "<path d='M9 22V10h8a3 3 0 0 1 0 6h-8m8 0a3 3 0 0 1 0 6H9' fill='none' stroke='#fff' stroke-width='2.6'/></svg>";
export const FAVICON = 'data:image/svg+xml,' + encodeURIComponent(FAVICON_SVG);

export const SECURITY_HEADERS = {
  'Content-Security-Policy': `default-src 'none'; style-src 'sha256-${STYLE_HASH}'; img-src data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

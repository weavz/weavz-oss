function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function connectThemeHead(title: string): string {
  return `<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<script>
!function(){try{var m=window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches;document.documentElement.dataset.theme='system';document.documentElement.classList.toggle('dark',!!m);document.documentElement.style.colorScheme=m?'dark':'light'}catch(e){}}();
</script>
<style>
*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
:root {
  --font: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  --radius: 10px;
  --background: oklch(0.99 0.002 50);
  --foreground: oklch(0.17 0.02 50);
  --card: oklch(1 0 0);
  --card-muted: oklch(0.97 0.005 50);
  --muted: oklch(0.96 0.005 50);
  --muted-foreground: oklch(0.52 0.02 50);
  --subtle-foreground: oklch(0.64 0.015 50);
  --primary: oklch(0.62 0.14 50);
  --primary-hover: oklch(0.56 0.15 50);
  --primary-foreground: oklch(0.98 0.005 50);
  --primary-soft: oklch(0.92 0.04 50);
  --border: oklch(0.9 0.005 50);
  --input: oklch(0.9 0.005 50);
  --ring: oklch(0.62 0.14 50);
  --destructive: oklch(0.55 0.2 25);
  --destructive-soft: oklch(0.96 0.03 25);
  --success: oklch(0.52 0.15 155);
  --success-soft: oklch(0.94 0.04 155);
  --shadow: 0 24px 70px rgb(49 35 23 / 10%), 0 0 0 1px var(--border);
}
html.dark {
  --background: oklch(0.13 0.015 50);
  --foreground: oklch(0.96 0.005 50);
  --card: oklch(0.18 0.02 50);
  --card-muted: oklch(0.21 0.02 50);
  --muted: oklch(0.22 0.02 50);
  --muted-foreground: oklch(0.65 0.01 50);
  --subtle-foreground: oklch(0.52 0.012 50);
  --primary: oklch(0.68 0.16 50);
  --primary-hover: oklch(0.73 0.16 50);
  --primary-foreground: oklch(0.13 0.015 50);
  --primary-soft: oklch(0.25 0.045 50);
  --border: oklch(0.28 0.02 50);
  --input: oklch(0.28 0.02 50);
  --ring: oklch(0.68 0.16 50);
  --destructive: oklch(0.68 0.18 25);
  --destructive-soft: oklch(0.23 0.04 25);
  --success: oklch(0.6 0.18 155);
  --success-soft: oklch(0.24 0.05 155);
  --shadow: 0 24px 70px rgb(0 0 0 / 34%), 0 0 0 1px var(--border);
}
body {
  min-height: 100vh;
  padding: 20px;
  font-family: var(--font);
  color: var(--foreground);
  background:
    radial-gradient(circle at 20% 0%, color-mix(in oklch, var(--primary) 13%, transparent), transparent 34rem),
    linear-gradient(180deg, color-mix(in oklch, var(--background) 94%, var(--primary) 6%), var(--background));
  display: flex;
  align-items: center;
  justify-content: center;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}
body.portal-page { align-items: flex-start; padding-block: 40px; }
.card {
  position: relative;
  width: 100%;
  max-width: 440px;
  padding: 18px 24px 26px;
  border: 1px solid var(--border);
  border-radius: 18px;
  background: color-mix(in oklch, var(--card) 94%, transparent);
  box-shadow: var(--shadow);
  animation: cardIn 0.32s cubic-bezier(0.16, 1, 0.3, 1) both;
}
.card-wide { max-width: 560px; }
@keyframes cardIn {
  from { opacity: 0; transform: translateY(10px); }
  to { opacity: 1; transform: translateY(0); }
}
.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 24px;
}
.brand {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
  color: var(--foreground);
  font-size: 14px;
  font-weight: 700;
  letter-spacing: 0;
}
.brand img {
  width: 28px;
  height: 28px;
  border-radius: 7px;
  object-fit: contain;
}
.brand-fallback {
  display: none;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 7px;
  background: var(--primary-soft);
  color: var(--primary);
  font-weight: 800;
}
.view { animation: fadeUp 0.24s ease both; }
.view.out, .out { display: none !important; }
@keyframes fadeUp {
  from { opacity: 0; transform: translateY(6px); }
  to { opacity: 1; transform: translateY(0); }
}
.loader-wrap { display: flex; flex-direction: column; align-items: center; gap: 18px; padding: 46px 0 50px; }
.loader { width: 38px; height: 38px; position: relative; }
.loader::before, .loader::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: 50%;
  border: 2.5px solid transparent;
}
.loader::before { border-top-color: var(--primary); animation: spin 0.7s linear infinite; }
.loader::after { inset: 5px; border-bottom-color: color-mix(in oklch, var(--primary) 35%, transparent); animation: spin 1.1s linear infinite reverse; }
@keyframes spin { to { transform: rotate(360deg); } }
.loader-label { font-size: 14px; font-weight: 500; color: var(--muted-foreground); }
.hdr { display: flex; flex-direction: column; align-items: center; text-align: center; margin-bottom: 26px; }
.logo-wrap { position: relative; margin-bottom: 14px; }
.int-logo, .logo-fb {
  position: relative;
  width: 56px;
  height: 56px;
  border-radius: 14px;
  background: var(--card-muted);
  border: 1px solid var(--border);
}
.int-logo { object-fit: contain; padding: 6px; }
.logo-fb {
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 22px;
  font-weight: 800;
  color: var(--primary);
}
.hdr-title { font-size: 20px; font-weight: 750; letter-spacing: 0; margin-bottom: 6px; }
.hdr-desc { max-width: 340px; font-size: 14px; color: var(--muted-foreground); line-height: 1.5; }
.alert {
  padding: 11px 14px;
  border-radius: var(--radius);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.45;
  margin-bottom: 18px;
  background: var(--destructive-soft);
  border: 1px solid color-mix(in oklch, var(--destructive) 24%, var(--border));
  color: var(--destructive);
}
.fld { margin-bottom: 16px; }
.fld:last-child { margin-bottom: 0; }
.fld label {
  display: block;
  font-size: 13px;
  font-weight: 650;
  color: var(--muted-foreground);
  margin-bottom: 6px;
  letter-spacing: 0;
}
.fld .hint, .hint { font-size: 12px; color: var(--subtle-foreground); margin-top: 5px; line-height: 1.4; }
.fld input, .fld select, .fld textarea {
  width: 100%;
  padding: 10px 14px;
  font-family: var(--font);
  font-size: 14px;
  color: var(--foreground);
  background: var(--card);
  border: 1px solid var(--input);
  border-radius: var(--radius);
  outline: none;
  transition: border-color 0.18s, box-shadow 0.18s;
}
.fld input:focus, .fld select:focus, .fld textarea:focus {
  border-color: var(--ring);
  box-shadow: 0 0 0 3px color-mix(in oklch, var(--ring) 16%, transparent);
}
.fld input::placeholder, .fld textarea::placeholder { color: var(--subtle-foreground); }
.fld textarea { resize: vertical; min-height: 82px; }
.fld select {
  cursor: pointer;
  appearance: none;
  background-image: linear-gradient(45deg, transparent 50%, var(--muted-foreground) 50%), linear-gradient(135deg, var(--muted-foreground) 50%, transparent 50%);
  background-position: calc(100% - 17px) 52%, calc(100% - 12px) 52%;
  background-size: 5px 5px, 5px 5px;
  background-repeat: no-repeat;
  padding-right: 36px;
}
.chk-row { display: flex; align-items: center; gap: 10px; margin-bottom: 16px; }
.chk-row input[type="checkbox"] { width: 18px; height: 18px; accent-color: var(--primary); cursor: pointer; flex-shrink: 0; }
.chk-row label { font-size: 14px; font-weight: 500; color: var(--foreground); cursor: pointer; margin-bottom: 0; }
.input-wrap { position: relative; }
.input-ico {
  position: absolute;
  left: 13px;
  top: 50%;
  transform: translateY(-50%);
  width: 16px;
  height: 16px;
  color: var(--subtle-foreground);
  pointer-events: none;
  transition: color 0.18s;
}
.input-wrap:focus-within .input-ico { color: var(--primary); }
.input-wrap input { padding-left: 40px; }
.btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  padding: 12px 20px;
  margin-top: 24px;
  font-family: var(--font);
  font-size: 15px;
  font-weight: 700;
  color: var(--primary-foreground);
  background: var(--primary);
  border: none;
  border-radius: var(--radius);
  cursor: pointer;
  transition: background 0.18s, transform 0.18s, box-shadow 0.18s;
}
.btn:hover:not(:disabled) { background: var(--primary-hover); box-shadow: 0 8px 22px color-mix(in oklch, var(--primary) 22%, transparent); transform: translateY(-1px); }
.btn:active:not(:disabled) { transform: translateY(0); }
.btn:disabled { opacity: 0.6; cursor: not-allowed; }
.btn-ico { width: 16px; height: 16px; flex-shrink: 0; transition: transform 0.18s; }
.btn:hover:not(:disabled) .btn-ico { transform: translateX(2px); }
.btn-spin {
  width: 18px;
  height: 18px;
  border: 2px solid color-mix(in oklch, var(--primary-foreground) 30%, transparent);
  border-top-color: var(--primary-foreground);
  border-radius: 50%;
  animation: spin 0.6s linear infinite;
}
.trust {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin-top: 24px;
  padding-top: 20px;
  border-top: 1px solid var(--border);
  font-size: 12px;
  color: var(--subtle-foreground);
}
.trust svg { width: 13px; height: 13px; opacity: 0.65; }
.trust strong { font-weight: 700; color: var(--muted-foreground); }
.status { display: flex; flex-direction: column; align-items: center; text-align: center; padding: 34px 0 16px; gap: 14px; }
.s-icon {
  width: 64px;
  height: 64px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  animation: iconPop 0.34s cubic-bezier(0.34, 1.56, 0.64, 1) both;
  margin-bottom: 4px;
}
@keyframes iconPop {
  from { transform: scale(0.5); opacity: 0; }
  to { transform: scale(1); opacity: 1; }
}
.s-icon.ok { background: var(--success-soft); color: var(--success); }
.s-icon.err { background: var(--destructive-soft); color: var(--destructive); }
.s-icon svg { width: 28px; height: 28px; }
.ck-draw { stroke-dasharray: 32; stroke-dashoffset: 32; animation: drawCk 0.4s ease 0.2s forwards; }
@keyframes drawCk { to { stroke-dashoffset: 0; } }
.s-title { font-size: 20px; font-weight: 750; letter-spacing: 0; }
.s-desc { font-size: 14px; color: var(--muted-foreground); line-height: 1.5; }
.s-hint { font-size: 13px; color: var(--subtle-foreground); margin-top: 2px; }
.grid { display: flex; flex-direction: column; gap: 8px; }
.int-row {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 14px 16px;
  background: var(--card-muted);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  transition: border-color 0.18s, background 0.18s;
}
.int-row:hover {
  border-color: color-mix(in oklch, var(--ring) 38%, var(--border));
  background: color-mix(in oklch, var(--card-muted) 78%, var(--primary-soft));
}
.int-row .int-logo, .int-row .logo-fb {
  width: 40px;
  height: 40px;
  border-radius: 10px;
  flex-shrink: 0;
  background: var(--card);
  font-size: 16px;
}
.int-row .int-logo { padding: 4px; }
.int-info { flex: 1; min-width: 0; }
.int-name { font-size: 15px; font-weight: 650; }
.int-alias { font-size: 12px; color: var(--subtle-foreground); margin-top: 1px; }
.int-btn {
  padding: 8px 16px;
  font-family: var(--font);
  font-size: 13px;
  font-weight: 700;
  border-radius: 8px;
  cursor: pointer;
  transition: background 0.18s, border-color 0.18s, color 0.18s, box-shadow 0.18s;
  flex-shrink: 0;
}
.int-btn.connect { border: none; background: var(--primary); color: var(--primary-foreground); }
.int-btn.connect:hover { background: var(--primary-hover); box-shadow: 0 5px 16px color-mix(in oklch, var(--primary) 20%, transparent); }
.int-btn.connected {
  background: var(--success-soft);
  border: 1px solid color-mix(in oklch, var(--success) 22%, var(--border));
  color: var(--success);
  cursor: default;
}
@media (max-width: 480px) {
  body { padding: 12px; }
  body.portal-page { padding-block: 18px; }
  .card { padding: 16px 16px 22px; border-radius: 16px; }
  .topbar { margin-bottom: 20px; }
  .int-row { align-items: flex-start; flex-wrap: wrap; }
  .int-btn { width: 100%; }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: 0.001ms !important; transition-duration: 0.001ms !important; }
}
</style>`
}

export function connectTopBar(): string {
  return `<div class="topbar">
  <div class="brand">
    <img src="https://weavz.io/weavz-mark.svg" alt="" onerror="this.style.display='none';this.nextElementSibling.style.display='grid'">
    <span class="brand-fallback" aria-hidden="true">W</span>
    <span>Weavz</span>
  </div>
</div>`
}

export function connectTrustFooter(): string {
  return `<div class="trust">
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
  <span>Secured by <strong>Weavz</strong></span>
</div>`
}

export function connectThemeToggleScript(): string {
  return `<script>
!function(){
  var media=window.matchMedia?window.matchMedia('(prefers-color-scheme: dark)'):null;
  function apply(){
    var dark=!!(media&&media.matches);
    document.documentElement.dataset.theme='system';
    document.documentElement.classList.toggle('dark',!!dark);
    document.documentElement.style.colorScheme=dark?'dark':'light';
  }
  if(media&&media.addEventListener){media.addEventListener('change',apply)}
  apply();
}();
</script>`
}

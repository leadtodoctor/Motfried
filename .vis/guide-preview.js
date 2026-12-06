// Preview of the guided-setup window (GuidedSetup.tsx) on a fake shell: a «go to page» step and a click step.
const fs = require('fs'); const path = require('path');
const W = path.join(__dirname, '..', 'web');
const ts = require(path.join(W, 'node_modules/typescript'));
const tr = (f) => ts.transpileModule(fs.readFileSync(path.join(W, f), 'utf8'), { compilerOptions: { jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019 } }).outputText;
const css = ['styles/tokens.css', 'styles/base.css', 'styles/components.css', 'styles/fields.css', 'styles/guide.css'].filter((f) => fs.existsSync(path.join(W, f))).map((f) => fs.readFileSync(path.join(W, f), 'utf8')).join('\n');
const react = fs.readFileSync(path.join(W, 'node_modules/react/umd/react.development.js'), 'utf8');
const dom = fs.readFileSync(path.join(W, 'node_modules/react-dom/umd/react-dom.development.js'), 'utf8');
const fm = fs.readFileSync(path.join(W, 'node_modules/framer-motion/dist/framer-motion.dev.js'), 'utf8');
const plex = fs.readFileSync(path.join(__dirname, '..', 'mobile/legacy-android/app/src/main/res/font/plex_arabic_semibold.ttf')).toString('base64');
const plexR = fs.readFileSync(path.join(__dirname, '..', 'mobile/legacy-android/app/src/main/res/font/plex_arabic_regular.ttf')).toString('base64');
const mods = { terms: tr('lib/terms.ts'), signal: tr('lib/guide-signal.ts'), guide: tr('lib/guide.ts'), gs: tr('components/shell/GuidedSetup.tsx') };
const nav = [['overview', 'نظرة عامة', 'query_stats'], ['accounts', 'الحسابات والصلاحيات', 'manage_accounts'], ['services', 'الخدمات', 'tune'], ['doctors', 'الأطباء', 'stethoscope'], ['campaigns', 'الحملات', 'campaign']];
const html = (which) => `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
@font-face{font-family:'IBM Plex Sans Arabic';src:url(data:font/ttf;base64,${plexR});font-weight:400}
@font-face{font-family:'IBM Plex Sans Arabic';src:url(data:font/ttf;base64,${plex});font-weight:600 700}
${css} .material-symbols-outlined{display:inline-block;width:20px;height:20px;background:currentColor;border-radius:6px;font-size:0!important;opacity:.6;vertical-align:middle}
.fake{display:flex;min-height:100vh} #nav{width:260px;padding:20px;display:grid;gap:6px;align-content:start;border-inline-start:1px solid #ddd;background:#fff} #nav a{padding:10px;border-radius:10px;color:#222;text-decoration:none} .nav-label{display:flex;gap:10px;align-items:center} main{flex:1;padding:30px} @media(max-width:720px){#nav{display:none}}</style></head><body>
<div class="fake"><aside><nav id="nav">${nav.map(([id, l, i]) => `<a href="#" class="nav-item" data-tour="${id}"><span class="nav-label"><span class="material-symbols-outlined">${i}</span>${l}</span></a>`).join('')}</nav></aside><main><h2>نظرة عامة</h2><p>محتوى الصفحة…</p></main></div><div id="root"></div>
<script>${react}</script><script>${dom}</script><script>${fm}</script><script>
window.process = { env: {} };
const MODS = { react: React, 'react-dom': ReactDOM, 'motion/react': window.Motion, 'next/navigation': { usePathname: () => '/' },
  '../../lib/http': { apiRequest: () => Promise.resolve({ seen: true }) }, '../../lib/tour': { TOUR_OPEN_EVENT: 'x', TOUR_QUICK_EVENT: 'y', tourStorageKey: (u) => 'tour:' + u } };
const load = (src) => { const M = { exports: {} }; (new Function('module','exports','require', src))(M, M.exports, (m) => { if (!(m in MODS)) console.warn('missing', m); return MODS[m] ?? {}; }); return M.exports; };
MODS['./terms'] = MODS['../../lib/terms'] = load(${JSON.stringify(mods.terms)});
MODS['./guide-signal'] = MODS['../../lib/guide-signal'] = load(${JSON.stringify(mods.signal)});
MODS['../../lib/guide'] = load(${JSON.stringify(mods.guide)});
const G = MODS['../../lib/guide'];
const T = MODS['../../lib/terms'].CLINIC_TERMS;
const navIds = ${JSON.stringify(nav.map((n) => n[0]))};
const steps = G.guideStepsFor(T, { name: 'أحمد', navIds, groups: [] });
const idx = ${which === 'go' ? "steps.findIndex((s) => s.path === '/accounts')" : "steps.findIndex((s) => s.path === '/' && s.wait && s.wait.click)"};
console.log('idx', idx, steps.map(s=>s.id+':'+(s.path||'')+':'+JSON.stringify(s.wait||{})).join(' | '));
localStorage.setItem(G.guideStorageKey('u1'), JSON.stringify({ mode: 'full', index: Math.max(idx, 1) }));
const S = load(${JSON.stringify(mods.gs)});
ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(S.GuidedSetup, { terms: T, userId: 'u1', name: 'أحمد', navIds, groups: [], canSetUp: true, autoStart: false }));
</script></body></html>`;
fs.writeFileSync(path.join(__dirname, 'guide-go.html'), html('go'));
fs.writeFileSync(path.join(__dirname, 'guide-click.html'), html('click'));
console.log('ok');

// The public homepage at motafaredcrm.com and www.motafaredcrm.com. No dependencies, one file. Railway sets PORT.
//
// The page itself is the CRM's own homepage (app.motafaredcrm.com/welcome), served here through a proxy so it is written
// and kept in one place. Its scripts, styles, fonts and pictures come through the same way. Every other address on this
// domain (a registration form, a clinic page, a results page, a link in an e-mail sent before the move) moves
// permanently to the same address on app.motafaredcrm.com, so no link given out earlier breaks.
const http = require('http');
const https = require('https');

const APP = new URL((process.env.APP_ORIGIN || 'https://app.motafaredcrm.com').replace(/\/+$/, ''));
const HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'DENY' };
/** What the homepage needs from the app besides itself. */
const ASSET = /^\/(_next\/|fonts\/|brand\/|favicon\.ico$|icon\.png$|apple-icon\.png$|manifest\.webmanifest$)/;
/** Headers that belong to one connection, or to the app's own site, and are not passed on. */
const DROP = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'set-cookie', 'strict-transport-security', 'alt-svc']);

function proxy(req, res, path) {
  const out = (APP.protocol === 'http:' ? http : https).request(
    {
      protocol: APP.protocol, hostname: APP.hostname, port: APP.port || (APP.protocol === 'http:' ? 80 : 443), method: req.method, path,
      headers: {
        accept: req.headers.accept || '*/*',
        'accept-encoding': req.headers['accept-encoding'] || '',
        'accept-language': req.headers['accept-language'] || '',
        'user-agent': req.headers['user-agent'] || 'motafared-landing',
        ...(req.headers.rsc ? { rsc: req.headers.rsc } : {}),
        ...(req.headers['next-router-state-tree'] ? { 'next-router-state-tree': req.headers['next-router-state-tree'] } : {}),
        ...(req.headers['next-router-prefetch'] ? { 'next-router-prefetch': req.headers['next-router-prefetch'] } : {}),
        host: APP.host,
      },
      timeout: 15000,
    },
    (up) => {
      const headers = { ...HEADERS };
      for (const [k, v] of Object.entries(up.headers)) if (!DROP.has(k)) headers[k] = v;
      // a redirect the app answers with stays on the app
      if (headers.location && String(headers.location).startsWith('/')) headers.location = `${APP.origin}${headers.location}`;
      res.writeHead(up.statusCode || 502, headers);
      up.pipe(res);
    },
  );
  out.on('timeout', () => out.destroy(new Error('timeout')));
  out.on('error', () => {
    if (res.headersSent) return res.end();
    res.writeHead(302, { ...HEADERS, Location: `${APP.origin}/login`, 'Cache-Control': 'no-store' });
    res.end();
  });
  out.end();
}

http
  .createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/healthz') { res.writeHead(200, HEADERS); return res.end('ok'); }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(308, { ...HEADERS, Location: `${APP.origin}${url.pathname}${url.search}` });
      return res.end();
    }
    if (url.pathname === '/' || url.pathname === '/welcome') return proxy(req, res, `/welcome${url.search}`);
    if (ASSET.test(url.pathname)) return proxy(req, res, `${url.pathname}${url.search}`);
    res.writeHead(308, { ...HEADERS, Location: `${APP.origin}${url.pathname}${url.search}`, 'Cache-Control': 'public, max-age=3600' });
    res.end();
  })
  .listen(process.env.PORT || 3000, '0.0.0.0', () => console.log('landing on', process.env.PORT || 3000, '→', APP.origin));

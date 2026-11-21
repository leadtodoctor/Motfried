/**
 * Makes the GMAIL_REFRESH_TOKEN that lets the server send mail from your Gmail account through the Gmail API.
 *
 *   $env:GMAIL_CLIENT_ID = "....apps.googleusercontent.com"
 *   $env:GMAIL_CLIENT_SECRET = "GOCSPX-..."
 *   node tools/gmail-token.js
 *
 * It opens Google's consent page in your browser; sign in with the Gmail account that will send the mail and allow
 * "Send email on your behalf". The refresh token is printed here: put it in Railway as GMAIL_REFRESH_TOKEN.
 * The OAuth client must be of type "Desktop app". Nothing is stored on disk.
 */
const http = require('http');
const { exec } = require('child_process');

const PORT = 53682;
const REDIRECT = `http://127.0.0.1:${PORT}`;
const SCOPE = 'https://www.googleapis.com/auth/gmail.send';

const id = process.env.GMAIL_CLIENT_ID;
const secret = process.env.GMAIL_CLIENT_SECRET;
if (!id || !secret) {
  console.error('Set GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET first.');
  process.exit(1);
}

const url =
  'https://accounts.google.com/o/oauth2/v2/auth?' +
  new URLSearchParams({ client_id: id, redirect_uri: REDIRECT, response_type: 'code', scope: SCOPE, access_type: 'offline', prompt: 'consent' });

const server = http.createServer(async (req, res) => {
  const q = new URL(req.url, REDIRECT).searchParams;
  if (!q.get('code') && !q.get('error')) return res.end();
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  if (q.get('error')) {
    res.end('<h2>تم الرفض. ارجع للـ PowerShell.</h2>');
    console.error(`Google said: ${q.get('error')}`);
    return server.close();
  }
  try {
    const r = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code: q.get('code'), client_id: id, client_secret: secret, redirect_uri: REDIRECT, grant_type: 'authorization_code' }).toString(),
    });
    const body = await r.json();
    if (!body.refresh_token) throw new Error(JSON.stringify(body));
    res.end('<h2>تمام. ارجع للـ PowerShell وانسخ الـ refresh token.</h2>');
    console.log('\nGMAIL_REFRESH_TOKEN =\n' + body.refresh_token + '\n');
  } catch (e) {
    res.end('<h2>حصلت مشكلة. ارجع للـ PowerShell.</h2>');
    console.error(`Failed: ${e.message}`);
  }
  server.close();
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('Opening Google sign-in. If the browser does not open, paste this link into it:\n\n' + url + '\n');
  const open = process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
  exec(open);
});

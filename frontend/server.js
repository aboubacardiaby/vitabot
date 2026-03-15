/**
 * VitaBot Frontend — Express Server
 * Serves the static dashboard and proxies API requests to the FastAPI backend.
 */

const express = require('express');
const path    = require('path');
const http    = require('http');
const https   = require('https');

const app = express();

const PORT     = process.env.PORT     || 3000;
const API_HOST = process.env.API_HOST || 'localhost';
const API_PORT = process.env.API_PORT || 8000;

// ── Serve static files (no auto index — root handled explicitly below) ────────
app.use(express.static(path.join(__dirname, 'public'), { index: false }));

// ── Security headers ──────────────────────────────────────────────────────────
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// ── API proxy — forwards /api/v1/* to the FastAPI backend ────────────────────
app.use('/api', (req, res) => {
  const options = {
    hostname: API_HOST,
    port:     API_PORT,
    path:     '/api' + req.url,
    method:   req.method,
    headers:  { ...req.headers, host: `${API_HOST}:${API_PORT}` },
  };

  const protocol = API_PORT === 443 ? https : http;
  const proxy = protocol.request(options, (backendRes) => {
    res.writeHead(backendRes.statusCode, backendRes.headers);
    backendRes.pipe(res);
  });

  proxy.on('error', (err) => {
    console.error('[proxy error]', err.message);
    if (!res.headersSent) {
      res.status(502).json({ detail: 'Backend unreachable' });
    }
  });

  req.pipe(proxy);
});

// ── Page routes ───────────────────────────────────────────────────────────────
app.get('/',          (_req, res) => res.sendFile(path.join(__dirname, 'public', 'landing.html')));
app.get('/dashboard', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

// ── SPA fallback — serve landing page for any unmatched route ────────────────
app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'landing.html'));
});

app.listen(PORT, () => {
  console.log(`VitaBot Dashboard  →  http://localhost:${PORT}`);
  console.log(`API backend proxy  →  http://${API_HOST}:${API_PORT}`);
});

/**
 * Minimal HTTP server for E2E tests.
 * Serves the test page at / and a mock API at /api/products.
 * Run standalone: node test/test-server.js
 */
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const PORT = 9876;

export function startTestServer() {
  const html = readFileSync(join(__dirname, 'fixtures/test-page.html'), 'utf8');

  const server = createServer((req, res) => {
    // Mock product API
    if (req.url === '/api/products' && req.method === 'POST') {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => {
        const reqId = `req-${Math.random().toString(36).slice(2, 10)}`;
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'x-request-id': reqId,
          'Access-Control-Allow-Origin': '*'
        });
        res.end(JSON.stringify({ id: `prod-${Date.now()}`, status: 'created' }));
      });
      return;
    }

    // CORS preflight
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' });
      res.end();
      return;
    }

    // Serve test page for all other GET requests
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(html);
  });

  return new Promise((resolve) => {
    server.listen(PORT, '127.0.0.1', () => {
      console.log(`[test-server] http://localhost:${PORT}`);
      resolve(server);
    });
  });
}

// Standalone mode
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  startTestServer().then(() => {
    console.log('[test-server] press Ctrl+C to stop');
  });
}

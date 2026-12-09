import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { securityHeaders, serveWeb } from './prod.js';

/** The server serves the React build itself (SERVE_WEB=1): one process, one port. */
describe('React website served by the server', () => {
  let dist: string;
  let server: http.Server;
  let url: string;

  beforeAll(async () => {
    dist = fs.mkdtempSync(path.join(os.tmpdir(), 'sax-dist-'));
    fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><title>app</title>');
    fs.mkdirSync(path.join(dist, 'assets'));
    fs.writeFileSync(path.join(dist, 'assets', 'app-123.js'), 'console.log(1)');
    const app = express();
    app.use(securityHeaders());
    app.use(serveWeb(dist));
    app.use((_req, res) => res.status(404).json({ code: 'NOT_FOUND' }));
    server = http.createServer(app);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.close();
    fs.rmSync(dist, { recursive: true, force: true });
  });

  it('serves pages, hashed assets and client side routes', async () => {
    const home = await fetch(`${url}/`);
    expect(await home.text()).toContain('<title>app</title>');
    expect(home.headers.get('cache-control')).toBe('no-cache');
    expect(home.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect((await fetch(`${url}/assets/app-123.js`)).headers.get('cache-control')).toContain('immutable');
    expect(await (await fetch(`${url}/agents/42`, { headers: { accept: 'text/html' } })).text()).toContain('<title>app</title>');
    expect((await fetch(`${url}/assets/missing.js`)).status).toBe(404);
  });

  it('leaves the API alone', async () => {
    expect((await fetch(`${url}/api/health`, { headers: { accept: 'text/html' } })).status).toBe(404);
  });

  it('answers 404 for hidden files and path tricks instead of the app shell', async () => {
    for (const p of ['/.env', '/.git/config', '/..%2f.env', '/%2e%2e/.env', '/assets/..%5c..%5c.env', '/a/.htaccess']) {
      const r = await fetch(`${url}${p}`, { headers: { accept: 'text/html' } });
      expect(r.status, p).toBe(404);
      expect(await r.text()).not.toContain('<title>app</title>');
    }
  });
});

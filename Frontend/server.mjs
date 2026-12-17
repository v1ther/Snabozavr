import { createServer, request as httpRequest } from 'node:http';
import { readFile } from 'node:fs/promises';

const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/catalog.json', ['../autosnab_hackathon_participants/catalog.json', 'application/json']],
  ...['intro', 'app', 'workspace', 'catalog', 'api'].map(name => [
    '/' + name + '.js', [name + '.js', 'text/javascript; charset=utf-8']
  ]),
  ...['samurai', 'wordmark', 'intro-wordmark', 'crest', 'grain'].map(name => [
    '/assets/' + name + '.svg', ['assets/' + name + '.svg', 'image/svg+xml']
  ])
]);

const api = new URL(process.env.API_ORIGIN || 'http://127.0.0.1:8100');
const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 4173);

function proxy(request, response) {
  // Pass only the HTTP headers used by FastAPI, never the preview's cookies.
  const headers = {};
  for (const name of ['accept', 'content-type', 'content-length']) {
    if (request.headers[name]) headers[name] = request.headers[name];
  }
  const upstream = httpRequest(api, {
    method: request.method, path: request.url, headers, timeout: 30000
  }, result => {
    response.writeHead(result.statusCode, result.headers);
    result.on('error', () => response.destroy());
    result.pipe(response);
  });
  upstream.on('timeout', () => upstream.destroy());
  upstream.on('error', () => {
    if (response.headersSent) return response.destroy();
    response.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify({ detail: 'Сервис расчёта недоступен. Повторите попытку позже.' }));
  });
  response.on('close', () => upstream.destroy());
  request.pipe(upstream);
}

const server = createServer(async (request, response) => {
  const path = (request.url || '/').split('?')[0];
  if (/^\/(api|docs|redoc|openapi\.json|static-offline-docs)(\/|$)/.test(path)) {
    proxy(request, response);
    return;
  }
  const file = files.get(path);
  if (!file || !['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(file ? 405 : 404);
    response.end();
    return;
  }
  try {
    const body = await readFile(new URL(file[0], import.meta.url));
    response.writeHead(200, { 'Content-Type': file[1], 'Cache-Control': 'no-cache' });
    response.end(request.method === 'HEAD' ? undefined : body);
  } catch {
    response.writeHead(500);
    response.end('Не удалось прочитать файл приложения.');
  }
});
server.on('error', error => {
  console.error(error.code === 'EADDRINUSE'
    ? 'Порт ' + port + ' уже занят. Можно задать другой через переменную PORT.'
    : error.message);
  process.exitCode = 1;
});
server.listen(port, host, () => {
  console.log('Снабозавр — http://' + host + ':' + port);
});

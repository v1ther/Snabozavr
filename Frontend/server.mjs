import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ...['intro', 'workspace'].map(name => ['/' + name + '.js', [name + '.js', 'text/javascript; charset=utf-8']]),
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/catalog.js', ['catalog.js', 'text/javascript; charset=utf-8']],
  ...['samurai', 'intro-wordmark', 'wordmark', 'crest', 'grain'].map(name => [
    '/assets/' + name + '.svg', ['assets/' + name + '.svg', 'image/svg+xml']
  ])
]);

const port = Number(process.env.PORT || 4173);
const server = createServer(async (request, response) => {
  const file = files.get((request.url || '/').split('?')[0]);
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
server.listen(port, '127.0.0.1', () => {
  console.log('Снабозавр — http://127.0.0.1:' + port);
});

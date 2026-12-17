import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { readSession } from './auth.mjs';
import { config } from './config.mjs';
import { apiRoute, authorize } from './routes.mjs';
import { HttpError } from './validation.mjs';

const mime = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
]);
const protectedPages = new Map([['/account.html', 'user'], ['/admin.html', 'staff']]);
const credentialPaths = new Set(['/api/login', '/api/register', '/api/password']);
const throttles = new Map();
const limits = { bytes: 16 * 1024, attempts: 20, window: 10 * 60 * 1000 };

function respond(response, status, data, cookie) {
  response.setHeader('Cache-Control', 'no-store');
  if (cookie) response.setHeader('Set-Cookie', cookie);
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(data));
}

function limitCredentials(request, url) {
  if (!credentialPaths.has(url.pathname)) return;
  const key = request.socket.remoteAddress + ' ' + url.pathname;
  const now = Date.now();
  for (const [address, limit] of throttles) {
    if (limit.expires <= now) throttles.delete(address);
  }
  const limit = throttles.get(key) ?? { count: 0, expires: now + limits.window };
  if (limit.count >= limits.attempts) throw new HttpError(429, 'Слишком много попыток. Попробуйте позже.');
  limit.count += 1;
  throttles.set(key, limit);
}

async function parseBody(request) {
  if (!request.headers['content-type']?.match(/^application\/json(?:\s*;|$)/i)) {
    throw new HttpError(415, 'Ожидаются данные в формате JSON.');
  }
  if (Number(request.headers['content-length']) > limits.bytes) {
    request.resume();
    throw new HttpError(413, 'Слишком большой запрос.');
  }
  let length = 0;
  const chunks = [];
  for await (const chunk of request) {
    length += chunk.length;
    if (length <= limits.bytes) chunks.push(chunk);
  }
  if (length > limits.bytes) throw new HttpError(413, 'Слишком большой запрос.');
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'Не удалось прочитать данные формы.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'Ожидается объект JSON.');
  }
  return body;
}

async function serveApi(request, response, url) {
  const { access, handler, id } = apiRoute(request.method, url.pathname);
  let body;
  if (request.method !== 'GET') {
    const origin = request.headers.origin;
    if ((origin && origin !== url.origin) || request.headers['sec-fetch-site'] === 'cross-site') {
      throw new HttpError(403, 'Запрос с другого сайта отклонён.');
    }
    limitCredentials(request, url);
    body = await parseBody(request);
  }
  const session = readSession(request);
  authorize(access, session);
  const { status = 200, cookie, ...data } = await handler({ body, id, request, session, url });
  respond(response, status, data, cookie);
}

async function serveFile(request, response, url) {
  if (request.method !== 'GET' && request.method !== 'HEAD') throw new HttpError(405, 'Метод не поддерживается.');
  const pathname = url.pathname === '/' ? '/index.html' : url.pathname;
  const access = protectedPages.get(pathname);
  if (access) {
    const session = readSession(request);
    if (!session) {
      response.writeHead(303, { Location: '/?login=1', 'Cache-Control': 'no-store' }).end();
      return;
    }
    authorize(access, session);
  }
  const type = mime.get(extname(pathname));
  if (!type || !/^(?:\/[a-z0-9_-]+)+\.[a-z]+$/i.test(pathname)) {
    throw new HttpError(404, 'Страница не найдена.');
  }
  const file = join(config.publicDir, pathname.slice(1));
  const details = await stat(file).catch(() => null);
  if (!details?.isFile()) throw new HttpError(404, 'Страница не найдена.');
  response.writeHead(200, {
    'Content-Type': type,
    'Content-Length': details.size,
    'Cache-Control': access ? 'no-store' : 'no-cache',
  });
  if (request.method === 'HEAD') response.end();
  else createReadStream(file).on('error', () => response.destroy()).pipe(response);
}

export const server = createServer(async (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'same-origin');
  response.setHeader('Content-Security-Policy', [
    "default-src 'self'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'self'",
    "style-src 'self' https://fonts.googleapis.com", "font-src 'self' https://fonts.gstatic.com",
    "frame-src https://maps.google.com https://www.google.com",
  ].join('; '));
  try {
    const host = request.headers.host;
    if (!/^(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(host ?? '') || !request.url?.startsWith('/') || request.url.startsWith('//')) {
      throw new HttpError(400, 'Некорректный адрес запроса.');
    }
    const url = new URL(request.url, 'http://' + host);
    if (url.host !== host.toLowerCase() && url.host + ':80' !== host.toLowerCase()) {
      throw new HttpError(400, 'Некорректный адрес запроса.');
    }
    if (url.pathname.startsWith('/api/')) await serveApi(request, response, url);
    else await serveFile(request, response, url);
  } catch (error) {
    if (response.headersSent || response.destroyed) return;
    if (error instanceof HttpError) {
      respond(response, error.status, { error: error.message });
    } else {
      console.error(error);
      respond(response, 500, { error: 'Ошибка сервера. Попробуйте позже.' });
    }
  }
});

server.requestTimeout = 15000;
server.on('error', error => {
  console.error('Не удалось запустить «Вектор»: ' + error.message);
  process.exitCode = 1;
});
server.listen(config.port, config.host, () => {
  console.log(`Вектор — http://${config.host}:${server.address().port}`);
  console.log('База SQLite — ' + config.database);
});

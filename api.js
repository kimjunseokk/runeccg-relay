// 계정·덱 저장 HTTP API (모두 POST, JSON). 게임(UnityWebRequest)이 부릅니다.
//   /api/register   {login, password, name}  → {ok, token, login, name}
//   /api/login      {login, password}        → {ok, token, login, name}
//   /api/me         {token}                  → {ok, login, name}
//   /api/name       {token, name}            → {ok, name}
//   /api/logout     {token}                  → {ok}
//   /api/decks/get  {token}                  → {ok, decks}   (덱 파일 JSON 문자열, 없으면 "")
//   /api/decks/put  {token, decks}           → {ok}
// 실패하면 {ok:false, error:"..."} (HTTP 200)
const crypto = require('crypto');
const { hashPassword, verifyPassword, sha256 } = require('./store');

const MAX_BODY = 300 * 1024;
const LOGIN_RE = /^[a-z0-9_]{3,20}$/;
const attempts = new Map(); // ip → [시각…] (로그인·가입 시도 제한)

function cleanName(v) {
  return String(v ?? '').replace(/[\u0000-\u001f|,]/g, '').trim().slice(0, 16);
}

function clientIp(req) {
  const f = req.headers['x-forwarded-for'];
  return (f ? String(f).split(',')[0] : req.socket.remoteAddress || '').trim();
}

function limited(ip) {
  const now = Date.now(), win = 10 * 60 * 1000;
  const list = (attempts.get(ip) || []).filter(t => now - t < win);
  list.push(now);
  attempts.set(ip, list);
  return list.length > 30;
}
setInterval(() => { const now = Date.now(); for (const [ip, l] of attempts) if (!l.some(t => now - t < 600000)) attempts.delete(ip); }, 600000).unref();

function readBody(req) {
  return new Promise((res, rej) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > MAX_BODY) { rej(new Error('too big')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => res(Buffer.concat(chunks).toString('utf8')));
    req.on('error', rej);
  });
}

function reply(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(obj));
}

async function issueToken(store, user) {
  const token = crypto.randomBytes(32).toString('hex');
  await store.addSession(sha256(token), user.id);
  return { ok: true, token, login: user.login, name: user.name };
}

async function auth(store, body) {
  const t = String(body.token || '');
  if (!/^[0-9a-f]{64}$/.test(t)) return null;
  return store.userBySession(sha256(t));
}

/** /api/… 요청이면 처리하고 true */
async function handleApi(req, res, getStore) {
  if (!req.url.startsWith('/api/')) return false;
  if (req.method === 'OPTIONS') { reply(res, 204, {}); return true; }
  if (req.method !== 'POST') { reply(res, 405, { ok: false, error: 'POST만 됩니다' }); return true; }
  const store = getStore();
  if (!store) { reply(res, 200, { ok: false, error: '서버 저장소에 연결하지 못했습니다. 잠시 뒤 다시 시도하세요.' }); return true; }
  let body;
  try { body = JSON.parse((await readBody(req)) || '{}'); } catch { reply(res, 400, { ok: false, error: '잘못된 요청' }); return true; }
  const route = req.url.split('?')[0];
  try {
    switch (route) {
      case '/api/register': {
        if (limited(clientIp(req))) return reply(res, 200, { ok: false, error: '시도가 너무 많습니다. 10분 뒤 다시 해 주세요.' }), true;
        const login = String(body.login || '').trim().toLowerCase();
        const pw = String(body.password || '');
        const name = cleanName(body.name) || login;
        if (!LOGIN_RE.test(login)) return reply(res, 200, { ok: false, error: '아이디는 영문 소문자·숫자·_ 3~20자입니다.' }), true;
        if (pw.length < 6 || pw.length > 64) return reply(res, 200, { ok: false, error: '비밀번호는 6~64자입니다.' }), true;
        const salt = crypto.randomBytes(16).toString('hex');
        const user = await store.createUser(login, name, salt, await hashPassword(pw, salt));
        if (!user) return reply(res, 200, { ok: false, error: '이미 있는 아이디입니다.' }), true;
        return reply(res, 200, await issueToken(store, user)), true;
      }
      case '/api/login': {
        if (limited(clientIp(req))) return reply(res, 200, { ok: false, error: '시도가 너무 많습니다. 10분 뒤 다시 해 주세요.' }), true;
        const login = String(body.login || '').trim().toLowerCase();
        const u = LOGIN_RE.test(login) ? await store.userByLogin(login) : null;
        if (!u || !(await verifyPassword(String(body.password || ''), u.salt, u.pass)))
          return reply(res, 200, { ok: false, error: '아이디 또는 비밀번호가 틀렸습니다.' }), true;
        return reply(res, 200, await issueToken(store, u)), true;
      }
      case '/api/me': {
        const u = await auth(store, body);
        return reply(res, 200, u ? { ok: true, login: u.login, name: u.name } : { ok: false, error: '로그인이 풀렸습니다. 다시 로그인하세요.', expired: true }), true;
      }
      case '/api/name': {
        const u = await auth(store, body);
        if (!u) return reply(res, 200, { ok: false, error: '로그인이 풀렸습니다.', expired: true }), true;
        const name = cleanName(body.name);
        if (!name) return reply(res, 200, { ok: false, error: '이름을 넣어 주세요.' }), true;
        await store.setName(u.id, name);
        return reply(res, 200, { ok: true, name }), true;
      }
      case '/api/logout': {
        const t = String(body.token || '');
        if (/^[0-9a-f]{64}$/.test(t)) await store.removeSession(sha256(t));
        return reply(res, 200, { ok: true }), true;
      }
      case '/api/decks/get': {
        const u = await auth(store, body);
        if (!u) return reply(res, 200, { ok: false, error: '로그인이 풀렸습니다.', expired: true }), true;
        return reply(res, 200, { ok: true, decks: await store.getDecks(u.id) }), true;
      }
      case '/api/decks/put': {
        const u = await auth(store, body);
        if (!u) return reply(res, 200, { ok: false, error: '로그인이 풀렸습니다.', expired: true }), true;
        const decks = String(body.decks ?? '');
        if (decks.length > 250 * 1024) return reply(res, 200, { ok: false, error: '덱 데이터가 너무 큽니다.' }), true;
        try { JSON.parse(decks); } catch { return reply(res, 200, { ok: false, error: '덱 데이터 형식이 잘못됐습니다.' }), true; }
        await store.putDecks(u.id, decks);
        return reply(res, 200, { ok: true }), true;
      }
      default:
        return reply(res, 404, { ok: false, error: '없는 주소' }), true;
    }
  } catch (e) {
    console.error('[api]', route, e);
    reply(res, 500, { ok: false, error: '서버 오류가 났습니다. 잠시 뒤 다시 시도하세요.' });
    return true;
  }
}

module.exports = { handleApi };

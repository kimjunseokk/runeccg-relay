// 계정·덱 API 점검 (DATA_FILE 또는 DATABASE_URL 저장소로)
process.env.PORT = process.env.PORT || '18081';
const { server } = require('./relay');
const base = `http://127.0.0.1:${process.env.PORT}`;
async function post(path, body) {
  const r = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return r.json();
}
function eq(a, b, what) { if (JSON.stringify(a) !== JSON.stringify(b)) { console.error('FAIL', what, a, b); process.exit(1); } console.log('ok', what); }
(async () => {
  await new Promise(r => setTimeout(r, 1500));
  const id = 'tester_' + Math.floor(Math.random() * 1e6);
  eq((await post('/api/register', { login: 'A!', password: '123456' })).ok, false, 'bad login id refused');
  eq((await post('/api/register', { login: id, password: '123' })).ok, false, 'short password refused');
  const reg = await post('/api/register', { login: id.toUpperCase(), password: 'secret1', name: '말쿠트|팬' });
  eq(reg.ok, true, 'register'); eq(reg.login, id, 'login lowercased'); eq(reg.name, '말쿠트팬', 'name cleaned'); eq(reg.token.length, 64, 'token');
  eq((await post('/api/register', { login: id, password: 'secret1' })).ok, false, 'duplicate id refused');
  eq((await post('/api/login', { login: id, password: 'wrong!!' })).ok, false, 'wrong password');
  const lg = await post('/api/login', { login: id, password: 'secret1' }); eq(lg.ok, true, 'login'); eq(lg.name, '말쿠트팬', 'login name');
  eq((await post('/api/me', { token: lg.token })).login, id, 'me');
  eq((await post('/api/decks/get', { token: lg.token })).decks, '', 'no decks yet');
  const decks = JSON.stringify({ selectedUid: 'x', decks: [{ uid: 'x', name: '불꽃 덱', nexusId: 'hod', cards: [{ id: 'eri', count: 3 }] }] });
  eq((await post('/api/decks/put', { token: lg.token, decks })).ok, true, 'put decks');
  eq((await post('/api/decks/get', { token: reg.token })).decks, decks, 'get decks with other session');
  eq((await post('/api/decks/put', { token: lg.token, decks: 'not json' })).ok, false, 'bad deck json refused');
  eq((await post('/api/name', { token: lg.token, name: '새 이름' })).name, '새 이름', 'rename');
  eq((await post('/api/logout', { token: lg.token })).ok, true, 'logout');
  const me2 = await post('/api/me', { token: lg.token }); eq([me2.ok, me2.expired], [false, true], 'token dead after logout');
  eq((await post('/api/decks/get', { token: 'f'.repeat(64) })).ok, false, 'fake token refused');
  const opt = await fetch(base + '/api/login', { method: 'OPTIONS' }); eq([opt.status, opt.headers.get('access-control-allow-origin')], [204, '*'], 'CORS preflight');
  const h = await (await fetch(base + '/')).text(); eq(h.includes('storage:'), true, 'health shows storage');
  console.log('API ALL OK (' + h.trim() + ')'); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });

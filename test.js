// 중계 서버 자체 점검: 방 만들기 → 참가 → 메시지 주고받기 → 나가기
process.env.PORT = process.env.PORT || '18080';
const { server } = require('./relay');
const WebSocket = require('ws');
const url = `ws://127.0.0.1:${process.env.PORT}`;
function client() {
  const ws = new WebSocket(url); const q = []; let waiter = null;
  ws.on('message', d => { const m = JSON.parse(d.toString()); if (waiter) { const w = waiter; waiter = null; w(m); } else q.push(m); });
  return { ws, open: () => new Promise(r => ws.once('open', r)), send: o => ws.send(JSON.stringify(o)),
           next: () => new Promise((res, rej) => { if (q.length) return res(q.shift()); waiter = res; setTimeout(() => rej(new Error('timeout')), 2000); }) };
}
function eq(a, b, what) { if (JSON.stringify(a) !== JSON.stringify(b)) { console.error('FAIL', what, a, b); process.exit(1); } console.log('ok', what); }
(async () => {
  await new Promise(r => setTimeout(r, 200));
  const a = client(), b = client(), c = client();
  await Promise.all([a.open(), b.open(), c.open()]);
  a.send({ t: 'create', name: '말쿠트|팬,', nexus: '말쿠트', pub: true }); const cr = await a.next(); eq(cr.t, 'created', 'create'); eq(/^[A-Z2-9]{4}$/.test(cr.room), true, 'code format');
  c.send({ t: 'create', name: '비공개', nexus: '호드', pub: false }); const cp = await c.next(); eq(cp.t, 'created', 'private create');
  b.send({ t: 'list' }); const ls = await b.next();
  eq(ls.t, 'rooms', 'list'); eq(ls.list.length, 1, 'only public rooms listed'); eq(ls.list[0].room, cr.room, 'listed code'); eq(ls.list[0].name, '말쿠트팬', 'name sanitized');
  c.send({ t: 'leave' });
  b.send({ t: 'join', room: 'zzzz' }); eq((await b.next()).t, 'error', 'join wrong code');
  b.send({ t: 'join', room: cr.room.toLowerCase() }); eq(await b.next(), { t: 'joined', room: cr.room }, 'join (lowercase ok)');
  eq(await a.next(), { t: 'peer_joined' }, 'host notified');
  c.send({ t: 'join', room: cr.room }); eq((await c.next()).t, 'error', 'third player refused');
  c.send({ t: 'list' }); eq((await c.next()).list.length, 0, 'full room hidden from list');
  a.send({ t: 'msg', d: 'hello|1' }); eq(await b.next(), { t: 'msg', d: 'hello|1' }, 'host → guest');
  b.send({ t: 'msg', d: '9|1|0|0|0|0||1' }); eq(await a.next(), { t: 'msg', d: '9|1|0|0|0|0||1' }, 'guest → host');
  a.send({ t: 'ping' }); eq(await a.next(), { t: 'pong' }, 'ping');
  b.ws.close(); eq(await a.next(), { t: 'peer_left' }, 'peer left');
  const h = await new Promise(r => require('http').get(`http://127.0.0.1:${process.env.PORT}/`, res => { let s = ''; res.on('data', d => s += d); res.on('end', () => r(s)); }));
  eq(h.startsWith('RuneCCG relay ok'), true, 'health check');
  console.log('ALL OK'); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });

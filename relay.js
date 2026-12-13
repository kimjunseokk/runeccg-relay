// RuneCCG 온라인 대전 중계 서버
// 게임 규칙은 전혀 모르고, 같은 방에 있는 두 사람 사이에서 메시지를 그대로 전달만 합니다.
// 그래서 카드·규칙을 바꿔도 이 서버는 다시 올릴 필요가 없습니다.
//
// 주고받는 메시지 (JSON 한 줄):
//   클라이언트 → 서버  {"t":"create","name":"사서","nexus":"말쿠트","pub":true}
//                                                 방 만들기 → {"t":"created","room":"ABCD"}  (pub이면 방 목록에 보임)
//                     {"t":"list"}                  열린 공개 방 목록 → {"t":"rooms","list":[{"room","name","nexus","age"}]}
//                     {"t":"join","room":"ABCD"}    참가      → 나 {"t":"joined","room":"ABCD"}, 방장 {"t":"peer_joined"}
//                     {"t":"msg","d":"..."}         상대에게 → 상대 {"t":"msg","d":"..."}
//                     {"t":"leave"}                 방 나가기 → 상대 {"t":"peer_left"}
//                     {"t":"ping"}                  연결 유지 → {"t":"pong"}
//   서버 → 클라이언트  {"t":"error","msg":"..."}
//
// 계정·덱 저장 HTTP API는 api.js (저장소: store.js — DATABASE_URL이 있으면 Postgres, 없으면 data.json)
//
// 실행: npm install && npm start   (PORT 환경 변수가 있으면 그 포트, 없으면 8080)
const http = require('http');
const { WebSocketServer } = require('ws');
const { createStore } = require('./store');
const { handleApi } = require('./api');

let store = null;
const pendingStore = createStore();
pendingStore.init()
  .then(() => { store = pendingStore; console.log('저장소 준비됨: ' + store.describe()); })
  .catch(e => console.error('저장소에 연결하지 못했습니다 (계정·덱 저장이 안 됩니다):', e.message));

const PORT = process.env.PORT || 8080;
const ROOM_IDLE_MS = 2 * 60 * 60 * 1000; // 2시간 동안 아무 메시지가 없으면 방 정리
const MAX_MSG = 64 * 1024;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 헷갈리는 O·0·I·1 제외

const rooms = new Map(); // code → { members: [ws, ws?], last: ms, created: ms, name, nexus, pub }

function clean(v, max) {
  return String(v ?? '').replace(/[\u0000-\u001f|,]/g, '').trim().slice(0, max);
}

function send(ws, obj) {
  if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj));
}

function newCode() {
  for (let tries = 0; tries < 1000; tries++) {
    let c = '';
    for (let i = 0; i < 4; i++) c += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    if (!rooms.has(c)) return c;
  }
  throw new Error('방 코드를 만들 수 없음');
}

function leaveRoom(ws, notify = true) {
  const code = ws.room;
  if (!code) return;
  ws.room = null;
  const room = rooms.get(code);
  if (!room) return;
  room.members = room.members.filter(m => m !== ws);
  if (notify) for (const m of room.members) send(m, { t: 'peer_left' });
  if (room.members.length === 0) rooms.delete(code);
}

const server = http.createServer(async (req, res) => {
  if (await handleApi(req, res, () => store)) return;
  // 호스팅 서비스의 상태 확인용
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
  res.end(`RuneCCG relay ok (rooms: ${rooms.size}, storage: ${store ? store.describe().split(' ')[0] : 'not ready'})\n`);
});

const wss = new WebSocketServer({ server, maxPayload: MAX_MSG });

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.room = null;
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', (data, isBinary) => {
    if (isBinary) return;
    let m;
    try { m = JSON.parse(data.toString()); } catch { return send(ws, { t: 'error', msg: '잘못된 메시지' }); }
    const room = ws.room ? rooms.get(ws.room) : null;
    if (room) room.last = Date.now();

    switch (m.t) {
      case 'create': {
        leaveRoom(ws);
        const code = newCode();
        const now = Date.now();
        rooms.set(code, {
          members: [ws], last: now, created: now,
          name: clean(m.name, 16) || '이름 없음', nexus: clean(m.nexus, 20), pub: m.pub !== false,
        });
        ws.room = code;
        send(ws, { t: 'created', room: code });
        break;
      }
      case 'join': {
        const code = String(m.room || '').trim().toUpperCase();
        const target = rooms.get(code);
        if (!target) return send(ws, { t: 'error', msg: '방을 찾을 수 없습니다. 코드를 확인하세요.' });
        if (target.members.includes(ws)) return;
        if (target.members.length >= 2) return send(ws, { t: 'error', msg: '방이 가득 찼습니다.' });
        leaveRoom(ws);
        target.members.push(ws);
        target.last = Date.now();
        ws.room = code;
        send(ws, { t: 'joined', room: code });
        send(target.members[0], { t: 'peer_joined' });
        break;
      }
      case 'msg': {
        if (!room) return send(ws, { t: 'error', msg: '방에 들어가 있지 않습니다.' });
        for (const other of room.members) if (other !== ws) send(other, { t: 'msg', d: String(m.d ?? '') });
        break;
      }
      case 'leave':
        leaveRoom(ws);
        break;
      case 'list': {
        // 공개 방 중 아직 한 명만 있는 방 (최신 순, 최대 50개)
        const now = Date.now();
        const list = [...rooms.entries()]
          .filter(([, r]) => r.pub && r.members.length === 1)
          .sort((a, b) => b[1].created - a[1].created)
          .slice(0, 50)
          .map(([code, r]) => ({ room: code, name: r.name, nexus: r.nexus, age: Math.floor((now - r.created) / 1000) }));
        send(ws, { t: 'rooms', list });
        break;
      }
      case 'ping':
        send(ws, { t: 'pong' });
        break;
      default:
        send(ws, { t: 'error', msg: '모르는 메시지: ' + m.t });
    }
  });

  ws.on('close', () => leaveRoom(ws));
  ws.on('error', () => {});
});

// 끊긴 연결 정리 + 오래된 방 정리 (호스팅의 유휴 연결 끊김도 막아 줌)
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
  const now = Date.now();
  for (const [code, room] of rooms) {
    if (now - room.last > ROOM_IDLE_MS) {
      for (const m of room.members) { send(m, { t: 'error', msg: '오래 사용하지 않아 방을 닫았습니다.' }); m.room = null; }
      rooms.delete(code);
    }
  }
}, 25000);

server.listen(PORT, () => console.log(`RuneCCG relay listening on :${PORT}`));
module.exports = { server, wss, rooms };

// 계정·덱 저장소
//  - DATABASE_URL 환경 변수가 있으면 Postgres (Neon 무료 플랜 등)
//  - 없으면 data.json 파일 (내 컴퓨터에서 시험할 때. Render 무료 서버는 재시작하면 파일이 지워지므로 실제 서비스에는 DATABASE_URL을 꼭 넣으세요)
//
// 계정: 아이디(영문 소문자·숫자·_ 3~20자) + 비밀번호(scrypt로 바꿔서 저장) + 이름(게임에 보이는 이름)
// 로그인 토큰: 무작위 32바이트. 서버에는 sha256 값만 저장
// 덱: 계정마다 덱 파일(JSON 문자열) 하나
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');

function hashPassword(pw, salt) {
  return new Promise((res, rej) => crypto.scrypt(pw, salt, 64, { N: 16384, r: 8, p: 1 }, (e, k) => e ? rej(e) : res(k.toString('hex'))));
}

async function verifyPassword(pw, salt, hash) {
  const h = await hashPassword(pw, salt);
  const a = Buffer.from(h, 'hex'), b = Buffer.from(hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ───────── Postgres ─────────
class PgStore {
  constructor(url) {
    const { Pool } = require('pg');
    this.pool = new Pool({ connectionString: url, ssl: /sslmode=disable/.test(url) ? false : { rejectUnauthorized: false }, max: 4 });
  }
  async init() {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS rune_users (
        id SERIAL PRIMARY KEY,
        login TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        salt TEXT NOT NULL,
        pass TEXT NOT NULL,
        created TIMESTAMPTZ NOT NULL DEFAULT now());
      CREATE TABLE IF NOT EXISTS rune_sessions (
        token TEXT PRIMARY KEY,
        user_id INT NOT NULL REFERENCES rune_users(id) ON DELETE CASCADE,
        created TIMESTAMPTZ NOT NULL DEFAULT now());
      CREATE TABLE IF NOT EXISTS rune_decks (
        user_id INT PRIMARY KEY REFERENCES rune_users(id) ON DELETE CASCADE,
        data TEXT NOT NULL,
        updated TIMESTAMPTZ NOT NULL DEFAULT now());`);
  }
  async userByLogin(login) {
    const r = await this.pool.query('SELECT id, login, name, salt, pass FROM rune_users WHERE login = $1', [login]);
    return r.rows[0] || null;
  }
  async createUser(login, name, salt, pass) {
    try {
      const r = await this.pool.query('INSERT INTO rune_users (login, name, salt, pass) VALUES ($1, $2, $3, $4) RETURNING id, login, name', [login, name, salt, pass]);
      return r.rows[0];
    } catch (e) {
      if (e.code === '23505') return null; // 이미 있는 아이디
      throw e;
    }
  }
  async setName(userId, name) { await this.pool.query('UPDATE rune_users SET name = $2 WHERE id = $1', [userId, name]); }
  async addSession(tokenHash, userId) { await this.pool.query('INSERT INTO rune_sessions (token, user_id) VALUES ($1, $2)', [tokenHash, userId]); }
  async userBySession(tokenHash) {
    const r = await this.pool.query('SELECT u.id, u.login, u.name FROM rune_sessions s JOIN rune_users u ON u.id = s.user_id WHERE s.token = $1', [tokenHash]);
    return r.rows[0] || null;
  }
  async removeSession(tokenHash) { await this.pool.query('DELETE FROM rune_sessions WHERE token = $1', [tokenHash]); }
  async getDecks(userId) {
    const r = await this.pool.query('SELECT data FROM rune_decks WHERE user_id = $1', [userId]);
    return r.rows[0] ? r.rows[0].data : '';
  }
  async putDecks(userId, data) {
    await this.pool.query(`INSERT INTO rune_decks (user_id, data, updated) VALUES ($1, $2, now())
      ON CONFLICT (user_id) DO UPDATE SET data = EXCLUDED.data, updated = now()`, [userId, data]);
  }
  describe() { return 'postgres'; }
}

// ───────── 파일 (시험용) ─────────
class FileStore {
  constructor(file) { this.file = file; this.db = { nextId: 1, users: [], sessions: {}, decks: {} }; }
  async init() {
    try { this.db = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { /* 처음 */ }
  }
  save() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.db));
    fs.renameSync(tmp, this.file);
  }
  async userByLogin(login) { return this.db.users.find(u => u.login === login) || null; }
  async createUser(login, name, salt, pass) {
    if (this.db.users.some(u => u.login === login)) return null;
    const u = { id: this.db.nextId++, login, name, salt, pass };
    this.db.users.push(u); this.save();
    return { id: u.id, login, name };
  }
  async setName(userId, name) { const u = this.db.users.find(x => x.id === userId); if (u) { u.name = name; this.save(); } }
  async addSession(tokenHash, userId) { this.db.sessions[tokenHash] = userId; this.save(); }
  async userBySession(tokenHash) {
    const id = this.db.sessions[tokenHash];
    const u = id && this.db.users.find(x => x.id === id);
    return u ? { id: u.id, login: u.login, name: u.name } : null;
  }
  async removeSession(tokenHash) { delete this.db.sessions[tokenHash]; this.save(); }
  async getDecks(userId) { return this.db.decks[userId] || ''; }
  async putDecks(userId, data) { this.db.decks[userId] = data; this.save(); }
  describe() { return 'file ' + this.file; }
}

function createStore() {
  const url = process.env.DATABASE_URL;
  if (url) return new PgStore(url);
  return new FileStore(process.env.DATA_FILE || path.join(__dirname, 'data.json'));
}

module.exports = { createStore, hashPassword, verifyPassword, sha256 };

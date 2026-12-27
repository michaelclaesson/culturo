import fs from 'node:fs';
import path from 'node:path';
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { readJson, writeJson } from './json-file.js';

const COOKIE_NAME = 'anno';
const SESSION_DAYS = 90;
const DAY = 864e5;
const MAX_FAILURES_PER_MINUTE = 10;

// The owner's logins. Each device has its own session, which the server can end before the cookie expires.
export class Sessions {
  constructor(dataDir, password) {
    if (!password || password.length < 12) throw new Error('ADMIN_PASSWORD must be set and at least 12 characters long.');
    this.file = path.join(dataDir, 'sessions.json');
    this.salt = this.readSalt(path.join(dataDir, 'secret'));
    this.passwordKey = scryptSync(password, this.salt, 32);
    // When each session expires. The names of the sessions are fingerprints, so the file cannot be used to log in.
    this.expiryTimes = new Map(Object.entries(readJson(this.file, {})));
    this.failedAttempts = [];
  }

  readSalt(file) {
    if (!fs.existsSync(file)) fs.writeFileSync(file, randomBytes(32), { mode: 0o600 });
    return fs.readFileSync(file);
  }

  // Made with the password, so changing the password logs everyone out.
  fingerprint(sessionId) {
    return createHmac('sha256', this.passwordKey).update(sessionId).digest('base64url');
  }

  sessionIdFrom(req) {
    return new RegExp(`(?:^|;\\s*)${COOKIE_NAME}=([\\w-]+)`).exec(req.headers.cookie ?? '')?.[1] ?? null;
  }

  isLoggedIn(req) {
    const sessionId = this.sessionIdFrom(req);
    return !!sessionId && this.expiryTimes.get(this.fingerprint(sessionId)) > Date.now();
  }

  tooManyFailures() {
    this.failedAttempts = this.failedAttempts.filter(time => time > Date.now() - 60_000);
    return this.failedAttempts.length >= MAX_FAILURES_PER_MINUTE;
  }

  passwordIsCorrect(password) {
    const correct = typeof password === 'string' && password.length < 1000
      && timingSafeEqual(scryptSync(password, this.salt, 32), this.passwordKey);
    if (!correct) this.failedAttempts.push(Date.now());
    return correct;
  }

  // Starts a session and returns its cookie.
  start(req) {
    const sessionId = randomBytes(32).toString('base64url');
    this.expiryTimes.set(this.fingerprint(sessionId), Date.now() + SESSION_DAYS * DAY);
    this.save();
    return this.cookie(req, sessionId, SESSION_DAYS * DAY / 1000);
  }

  // Ends the session of this device and returns a cookie that removes the old one.
  end(req) {
    const sessionId = this.sessionIdFrom(req);
    if (sessionId && this.expiryTimes.delete(this.fingerprint(sessionId))) this.save();
    return this.cookie(req, '', 0);
  }

  endAll(req) {
    this.expiryTimes.clear();
    this.save();
    return this.cookie(req, '', 0);
  }

  save() {
    for (const [name, expires] of this.expiryTimes) if (expires <= Date.now()) this.expiryTimes.delete(name);
    writeJson(this.file, Object.fromEntries(this.expiryTimes), { mode: 0o600 });
  }

  cookie(req, value, maxAgeSeconds) {
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    return `${COOKIE_NAME}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}${secure}`;
  }
}

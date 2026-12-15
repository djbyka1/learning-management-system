'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const ROOT = __dirname;
const STORAGE_ROOT = path.resolve(process.env.LMS_STORAGE_PATH || path.join(ROOT, 'data'));
const UPLOAD_ROOT = path.join(STORAGE_ROOT, 'uploads');
const STATE_PATH = path.join(STORAGE_ROOT, 'state.json');
const PORT = readPort(process.env.PORT, 3000);
const MAX_BODY_BYTES = 15 * 1024 * 1024;
const SESSION_MS = 8 * 60 * 60 * 1000;
const SECURE_COOKIE = process.env.LMS_SECURE_COOKIES === 'true';
if (process.env.LMS_ENCRYPTION_KEY && process.env.LMS_ENCRYPTION_KEY.length < 32) {
  throw new Error('LMS_ENCRYPTION_KEY must contain at least 32 characters.');
}
const ENCRYPTION_KEY = process.env.LMS_ENCRYPTION_KEY
  ? crypto.createHash('sha256').update(process.env.LMS_ENCRYPTION_KEY, 'utf8').digest()
  : null;
const COOKIE_NAME = 'lms_session';
const SESSION_COOKIE_BASE = `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`;
const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; media-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

function readPort(value, fallback) {
  if (value === undefined || value === '') return fallback;
  if (!/^\d+$/.test(value)) throw new Error('PORT must be a valid port number.');
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be between 1 and 65535.');
  return port;
}

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

function id() {
  return crypto.randomUUID();
}

function now() {
  return new Date().toISOString();
}

function array(value) {
  return Array.isArray(value) ? value : [];
}

function sameText(left, right) {
  return String(left || '').toLocaleLowerCase('en-US') === String(right || '').toLocaleLowerCase('en-US');
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.pbkdf2Sync(String(password), salt, 120000, 32, 'sha256');
  return `${salt.toString('base64')}:${hash.toString('base64')}`;
}

function verifyPassword(password, storedHash) {
  if (typeof storedHash !== 'string' || !storedHash.includes(':')) return false;
  try {
    const [saltText, hashText] = storedHash.split(':', 2);
    const salt = Buffer.from(saltText, 'base64');
    const expected = Buffer.from(hashText, 'base64');
    if (salt.length !== 16 || expected.length !== 32) return false;
    const actual = crypto.pbkdf2Sync(String(password), salt, 120000, 32, 'sha256');
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function seal(bytes, purpose) {
  if (!ENCRYPTION_KEY) return { encrypted: false, data: Buffer.from(bytes).toString('base64') };
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', ENCRYPTION_KEY, nonce);
  cipher.setAAD(Buffer.from(purpose));
  const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return {
    encrypted: true,
    nonce: nonce.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: ciphertext.toString('base64')
  };
}

function unseal(envelope, purpose) {
  if (!envelope || typeof envelope !== 'object') throw new Error('Invalid encrypted data format.');
  if (envelope.encrypted !== true) return Buffer.from(envelope.data, 'base64');
  if (!ENCRYPTION_KEY) throw new Error('LMS_ENCRYPTION_KEY is required to read encrypted application data.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', ENCRYPTION_KEY, Buffer.from(envelope.nonce, 'base64'));
  decipher.setAAD(Buffer.from(purpose));
  decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(envelope.data, 'base64')), decipher.final()]);
}

const COLLECTIONS = [
  'lecturers', 'learners', 'courses', 'enrollments', 'topics', 'resources', 'cats',
  'attempts', 'activeAttempts', 'discussions', 'integrityEvents', 'redoApprovals',
  'enrollmentRequests', 'assignments', 'assignmentSubmissions', 'courseEvents',
  'questionBanks', 'auditEvents'
];

function makeDefaultState(password) {
  return {
    admin: {
      username: 'admin',
      passwordHash: hashPassword(password),
      name: 'System Administrator',
      mustChangePassword: true,
      mfaEnabled: false,
      mfaSecret: null,
      mfaPendingSecret: null
    },
    ...Object.fromEntries(COLLECTIONS.map((name) => [name, []]))
  };
}

function normalizeState(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error('Application state is invalid.');
  for (const name of COLLECTIONS) if (!Array.isArray(state[name])) state[name] = [];
  if (!state.admin || typeof state.admin !== 'object') throw new Error('Application administrator account is missing.');
  for (const account of [state.admin, ...state.lecturers, ...state.learners]) {
    if (account.mustChangePassword === undefined) account.mustChangePassword = true;
    if (account.mfaEnabled === undefined) account.mfaEnabled = false;
    if (account.mfaSecret === undefined) account.mfaSecret = null;
    if (account.mfaPendingSecret === undefined) account.mfaPendingSecret = null;
  }
  return state;
}

function readOrCreateState() {
  fs.mkdirSync(UPLOAD_ROOT, { recursive: true, mode: 0o700 });
  try {
    const parsed = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
    if (parsed.format !== 'lms-edge-state-v1') return normalizeState(parsed);
    const data = unseal(parsed.payload, 'KenyaUniversityLearningPortal.State.v1');
    return normalizeState(JSON.parse(data.toString('utf8')));
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error(`Could not load application state: ${error.message}`);
  }
  const bootstrap = process.env.LMS_BOOTSTRAP_PASSWORD;
  if (!bootstrap || bootstrap.length < 12 || bootstrap.length > 1024) {
    throw new Error('For a new deployment, set LMS_BOOTSTRAP_PASSWORD to a unique password of 12–1024 characters.');
  }
  const state = makeDefaultState(bootstrap);
  persistState(state);
  return state;
}

function persistState(value = state) {
  const content = Buffer.from(JSON.stringify(value));
  const envelope = {
    format: 'lms-edge-state-v1',
    payload: seal(content, 'KenyaUniversityLearningPortal.State.v1')
  };
  fs.mkdirSync(STORAGE_ROOT, { recursive: true, mode: 0o700 });
  const temporary = path.join(STORAGE_ROOT, `.state-${crypto.randomBytes(8).toString('hex')}.tmp`);
  fs.writeFileSync(temporary, `${JSON.stringify(envelope)}\n`, { mode: 0o600, flag: 'wx' });
  fs.renameSync(temporary, STATE_PATH);
  try { fs.chmodSync(STATE_PATH, 0o600); } catch { /* permissions may be managed by the host */ }
}

let state;
const sessions = new Map();
const mfaChallenges = new Map();
const loginFailures = new Map();
let auditKey;

function initializeAuditKey() {
  if (ENCRYPTION_KEY) {
    auditKey = crypto.createHmac('sha256', ENCRYPTION_KEY).update('KenyaUniversityLearningPortal.Audit.v1').digest();
  } else {
    const file = path.join(STORAGE_ROOT, 'audit.key');
    try {
      auditKey = fs.readFileSync(file);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      auditKey = crypto.randomBytes(32);
      fs.writeFileSync(file, auditKey, { mode: 0o600, flag: 'wx' });
    }
    if (auditKey.length !== 32) throw new Error('The audit-log signing key is invalid.');
  }
  let previousHash = '';
  for (const event of state.auditEvents) {
    if (event.previousHash !== previousHash || auditHash(event) !== event.hash) {
      throw new Error('The audit log integrity check failed. Refusing to start with a modified audit history.');
    }
    previousHash = event.hash;
  }
}

function auditHash(event) {
  const payload = [
    event.previousHash || '', event.createdAt || '', event.actorId || '',
    event.actorRole || '', event.action || '', event.targetId || ''
  ].join('|');
  return crypto.createHmac('sha256', auditKey).update(payload).digest('base64');
}

function addAudit(user, action, targetId = '') {
  const events = state.auditEvents;
  const event = {
    createdAt: now(),
    actorId: String(user.id || ''),
    actorRole: String(user.role || ''),
    action,
    targetId: String(targetId || ''),
    previousHash: events.length ? events[events.length - 1].hash : '',
    hash: ''
  };
  event.hash = auditHash(event);
  events.push(event);
}

function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    role: user.role,
    username: user.username,
    mustChangePassword: Boolean(user.mustChangePassword)
  };
}

function accountFor(user) {
  if (user.role === 'admin') return state.admin;
  if (user.role === 'lecturer') return state.lecturers.find((item) => item.id === user.id) || null;
  if (user.role === 'learner') return state.learners.find((item) => item.id === user.id) || null;
  return null;
}

function courseById(courseId) {
  return state.courses.find((item) => item.id === courseId) || null;
}

function manager(user, course) {
  return Boolean(course && user.role === 'lecturer' && course.lecturerId === user.id);
}

function enrolled(courseId, learnerId) {
  return state.enrollments.some((item) => item.courseId === courseId && item.learnerId === learnerId);
}

function requireRole(user, ...roles) {
  if (!roles.includes(user.role)) fail(403, 'You are not allowed to perform this action.');
}

function validateQuestions(input) {
  if (!Array.isArray(input)) fail(400, 'Provide a list of questions.');
  const questions = input.map((question) => {
    const type = question.type || 'text';
    const prompt = String(question.prompt || '').trim();
    const answer = String(question.answer || '').trim();
    if (!prompt || !answer || prompt.length > 1000 || answer.length > 500 || !['text', 'multiple-choice'].includes(type)) {
      fail(400, 'Every question needs a prompt, a valid question type, and a correct answer.');
    }
    let options = [];
    if (type === 'multiple-choice') {
      options = [...new Set(array(question.options).map((value) => String(value).trim()).filter(Boolean))];
      if (options.length < 2 || options.length > 10 || options.some((item) => item.length > 500) || !options.includes(answer)) {
        fail(400, 'Each multiple-choice question needs at least two unique options, including the correct answer.');
      }
    }
    return { id: id(), prompt, type, options, answer };
  });
  return questions;
}

function publicQuestions(questions) {
  return array(questions).map(({ id: questionId, prompt, type, options }) => ({
    id: questionId, prompt, type: type || 'text', options: array(options)
  }));
}

function getAttemptQuestions(cat) {
  let pool = array(cat.questions);
  if (cat.questionBankId) {
    const bank = state.questionBanks.find((item) => item.id === cat.questionBankId && item.courseId === cat.courseId);
    if (!bank) fail(500, 'The assessment question bank is no longer available.');
    pool = bank.questions;
  }
  const count = cat.questionBankId ? Math.min(Number(cat.questionCount), pool.length) : pool.length;
  if (count < 1) fail(500, 'This assessment has no questions available.');
  const selected = [...pool].sort(() => Math.random() - 0.5).slice(0, count);
  if (cat.randomize || cat.questionBankId) selected.sort(() => Math.random() - 0.5);
  return selected.map((question) => ({
    ...question,
    options: question.type === 'multiple-choice' && (cat.randomize || cat.questionBankId)
      ? [...question.options].sort(() => Math.random() - 0.5)
      : [...array(question.options)]
  }));
}

function makeAttempt(user, cat, answers, questions, expired = false) {
  const course = courseById(cat.courseId);
  const attemptQuestions = questions.length ? questions : array(cat.questions);
  if (expired) {
    return {
      id: id(), catId: cat.id, courseId: cat.courseId, courseTitle: course?.title || '',
      catTitle: cat.title, learnerId: user.id, learnerName: user.name,
      registrationNumber: user.username, score: 0, correct: 0,
      total: attemptQuestions.length || Number(cat.questionCount) || 0,
      answers: [], submittedAt: now()
    };
  }
  const provided = new Map(array(answers).map((answer) => [String(answer.questionId), String(answer.answer || '')]));
  let correct = 0;
  const graded = attemptQuestions.map((question) => {
    const answer = provided.get(question.id) || '';
    const matches = answer.trim().toLocaleLowerCase('en-US') === String(question.answer).trim().toLocaleLowerCase('en-US')
      && (question.type !== 'multiple-choice' || array(question.options).includes(answer.trim()));
    if (matches) correct += 1;
    return { questionId: question.id, answer, correct: matches };
  });
  const total = attemptQuestions.length;
  return {
    id: id(), catId: cat.id, courseId: cat.courseId, courseTitle: course?.title || '',
    catTitle: cat.title, learnerId: user.id, learnerName: user.name,
    registrationNumber: user.username, score: total ? Math.round((correct * 1000) / total) / 10 : 0,
    correct, total, answers: graded, submittedAt: now()
  };
}

function base32Decode(text) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const character of String(text).replace(/=+$/, '').toUpperCase()) {
    const value = alphabet.indexOf(character);
    if (value < 0) throw new Error('Invalid base32 secret.');
    bits += value.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let offset = 0; offset + 8 <= bits.length; offset += 8) bytes.push(parseInt(bits.slice(offset, offset + 8), 2));
  return Buffer.from(bytes);
}

function newBase32Secret() {
  const bytes = crypto.randomBytes(20);
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = [...bytes].map((value) => value.toString(2).padStart(8, '0')).join('');
  let result = '';
  while (bits.length) {
    const group = bits.slice(0, 5);
    bits = bits.slice(5);
    result += alphabet[parseInt(group.padEnd(5, '0'), 2)];
  }
  return result;
}

function verifyTotp(secret, code) {
  if (!/^\d{6}$/.test(String(code || ''))) return false;
  let key;
  try { key = base32Decode(secret); } catch { return false; }
  const counter = Math.floor(Date.now() / 30000);
  for (const offset of [-1, 0, 1]) {
    const message = Buffer.alloc(8);
    message.writeBigUInt64BE(BigInt(counter + offset));
    const digest = crypto.createHmac('sha1', key).update(message).digest();
    const position = digest[digest.length - 1] & 15;
    const binary = ((digest[position] & 127) << 24) | ((digest[position + 1] & 255) << 16)
      | ((digest[position + 2] & 255) << 8) | (digest[position + 3] & 255);
    const expected = String(binary % 1000000).padStart(6, '0');
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(String(code)))) return true;
  }
  return false;
}

function secureCookie(token, maxAge = 28800) {
  return `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${SECURE_COOKIE ? '; Secure' : ''}`;
}

function clearCookie() {
  return `${SESSION_COOKIE_BASE}${SECURE_COOKIE ? '; Secure' : ''}`;
}

function sessionFromRequest(request) {
  const cookies = Object.fromEntries(String(request.headers.cookie || '').split(';').map((part) => {
    const index = part.indexOf('=');
    return index < 0 ? ['', ''] : [part.slice(0, index).trim(), part.slice(index + 1).trim()];
  }).filter(([name]) => name));
  const token = cookies[COOKIE_NAME];
  const session = token && sessions.get(token);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    sessions.delete(token);
    return null;
  }
  session.expiresAt = Date.now() + SESSION_MS;
  return session;
}

function loginAllowed(request, username) {
  const key = `${request.socket.remoteAddress || ''}|${String(username).toLowerCase()}`;
  const recent = (loginFailures.get(key) || []).filter((time) => Date.now() - time < 15 * 60 * 1000);
  loginFailures.set(key, recent);
  return recent.length < 10;
}

function addLoginFailure(request, username) {
  const key = `${request.socket.remoteAddress || ''}|${String(username).toLowerCase()}`;
  loginFailures.set(key, [...(loginFailures.get(key) || []), Date.now()]);
}

function clearLoginFailures(request, username) {
  loginFailures.delete(`${request.socket.remoteAddress || ''}|${String(username).toLowerCase()}`);
}

function responseHeaders(response, contentType) {
  response.setHeader('Content-Type', contentType);
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('X-Frame-Options', 'DENY');
  response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  response.setHeader('Content-Security-Policy', CSP);
  response.setHeader('Cache-Control', 'no-store');
  if (SECURE_COOKIE) response.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}

function sendJson(response, status, body, cookie) {
  responseHeaders(response, 'application/json; charset=utf-8');
  response.statusCode = status;
  if (cookie) response.setHeader('Set-Cookie', cookie);
  response.end(JSON.stringify(body));
}

async function readJson(request) {
  const declared = Number(request.headers['content-length'] || 0);
  if (declared > MAX_BODY_BYTES) fail(413, 'Request body exceeds the 15 MB limit.');
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) fail(413, 'Request body exceeds the 15 MB limit.');
    chunks.push(chunk);
  }
  if (!size) return {};
  try {
    const result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!result || typeof result !== 'object' || Array.isArray(result)) fail(400, 'Invalid JSON request body.');
    return result;
  } catch (error) {
    if (error.status) throw error;
    fail(400, 'Invalid JSON request body.');
  }
}

function createLoginResponse(person, role, response) {
  const token = crypto.randomBytes(32).toString('hex');
  let mustChangePassword = Boolean(person.mustChangePassword);
  if (role === 'admin' && verifyPassword('macdo777', person.passwordHash)) mustChangePassword = true;
  const user = {
    id: role === 'admin' ? 'admin' : person.id,
    name: person.name,
    role,
    username: role === 'admin' ? 'admin' : (role === 'lecturer' ? person.code : person.registrationNumber),
    mustChangePassword
  };
  sessions.set(token, { ...user, expiresAt: Date.now() + SESSION_MS });
  addAudit({ ...user }, 'login');
  persistState();
  sendJson(response, 200, user, secureCookie(token));
}

function dateIso(value, message) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) fail(400, message);
  return date.toISOString();
}

function cleanFileName(value) {
  return path.basename(String(value || '').replace(/[\\/\0]/g, '_')).slice(0, 255);
}

function isApi(pathname) {
  return pathname === '/api' || pathname.startsWith('/api/');
}

function courseContentIds(user) {
  if (user.role === 'lecturer') return state.courses.filter((course) => course.lecturerId === user.id).map((course) => course.id);
  if (user.role === 'learner') return state.enrollments.filter((item) => item.learnerId === user.id).map((item) => item.courseId);
  return [];
}

function dataFor(user) {
  let courses = [...state.courses];
  let contentIds = courseContentIds(user);
  if (user.role === 'lecturer') courses = courses.filter((course) => course.lecturerId === user.id);
  if (user.role === 'admin') courses = [];
  if (user.role === 'learner') {
    courses = courses.filter((course) => contentIds.includes(course.id) || course.published);
  }
  const cats = state.cats.filter((cat) => contentIds.includes(cat.courseId)).map((cat) => ({
    id: cat.id, courseId: cat.courseId, title: cat.title, duration: cat.duration,
    releaseMarks: cat.releaseMarks,
    questionCount: cat.questionBankId ? Number(cat.questionCount) : array(cat.questions).length,
    redoAllowed: user.role === 'learner' && (
      state.redoApprovals.some((approval) => approval.catId === cat.id && approval.learnerId === user.id && !approval.usedAt)
      || state.activeAttempts.some((attempt) => attempt.catId === cat.id && attempt.learnerId === user.id)
    ),
    questions: publicQuestions(cat.questions)
  }));
  const catIds = cats.map((cat) => cat.id);
  const attempts = state.attempts.filter((attempt) => user.role === 'learner'
    ? attempt.learnerId === user.id
    : catIds.includes(attempt.catId)).map((attempt) => {
    const cat = cats.find((item) => item.id === attempt.catId);
    const released = user.role !== 'learner' || Boolean(cat?.releaseMarks);
    return {
      id: attempt.id, catId: attempt.catId, courseId: attempt.courseId,
      courseTitle: attempt.courseTitle, catTitle: attempt.catTitle,
      learnerId: attempt.learnerId, learnerName: attempt.learnerName,
      registrationNumber: released ? attempt.registrationNumber : null,
      score: released ? attempt.score : null,
      correct: released ? attempt.correct : null,
      total: released ? attempt.total : null,
      submittedAt: attempt.submittedAt, released
    };
  });
  const courseIds = courses.map((course) => course.id);
  const enrollmentCounts = Object.fromEntries(courseIds.map((courseId) => [
    courseId, state.enrollments.filter((item) => item.courseId === courseId).length
  ]));
  const visibleEnrollments = state.enrollments.filter((item) => user.role === 'learner'
    ? item.learnerId === user.id : user.role === 'lecturer' && contentIds.includes(item.courseId))
    .map(({ courseId, learnerId }) => ({ courseId, learnerId }));
  const visibleRequests = state.enrollmentRequests.filter((item) => user.role === 'learner'
    ? item.learnerId === user.id : user.role === 'lecturer' && contentIds.includes(item.courseId));
  const visibleSubmissions = state.assignmentSubmissions.filter((item) => user.role === 'learner'
    ? item.learnerId === user.id : user.role === 'lecturer' && contentIds.includes(item.courseId));
  const visibleAccountList = (items, role) => user.role === 'admin'
    ? items.map((item) => role === 'lecturer'
      ? { id: item.id, name: item.name, code: item.code }
      : { id: item.id, name: item.name, registrationNumber: item.registrationNumber })
    : [];
  const account = accountFor(user);
  return {
    user: publicUser(user),
    courses,
    enrollments: visibleEnrollments,
    enrollmentRequests: visibleRequests,
    enrollmentCounts,
    uniqueLearnerCount: new Set(state.enrollments.filter((item) => contentIds.includes(item.courseId)).map((item) => item.learnerId)).size,
    topics: state.topics.filter((item) => contentIds.includes(item.courseId)),
    resources: state.resources.filter((item) => contentIds.includes(item.courseId)),
    cats,
    attempts,
    discussions: state.discussions.filter((item) => contentIds.includes(item.courseId)),
    assignments: state.assignments.filter((item) => contentIds.includes(item.courseId)),
    assignmentSubmissions: visibleSubmissions,
    courseEvents: state.courseEvents.filter((item) => contentIds.includes(item.courseId)),
    questionBanks: state.questionBanks.filter((item) => contentIds.includes(item.courseId)).map((item) => ({
      id: item.id, courseId: item.courseId, title: item.title,
      questionCount: array(item.questions).length, createdAt: item.createdAt
    })),
    mfaEnabled: Boolean(account?.mfaEnabled),
    lecturers: visibleAccountList(state.lecturers, 'lecturer'),
    learners: visibleAccountList(state.learners, 'learner')
  };
}

function jsonResponse(status, body) {
  return { status, body };
}

function handleApi(method, url, body, user, request, response) {
  const pathname = url.pathname;
  if (pathname === '/api/health' && method === 'GET') {
    return jsonResponse(200, { status: 'ok', application: 'Kenya University Learning Portal' });
  }
  if (pathname === '/api/register' && method === 'POST') {
    if (process.env.LMS_DISABLE_REGISTRATION === 'true') fail(403, 'Learner self-registration is currently closed. Contact the institution administrator.');
    if (String(body.name || '').length > 120 || String(body.registrationNumber || '').length > 80) fail(400, 'Name or registration number is too long.');
    if (!body.name || !body.registrationNumber || !body.password || String(body.password).length < 12 || String(body.password).length > 1024) {
      fail(400, 'Name, registration number, and a password of at least 12 characters are required.');
    }
    const registrationNumber = String(body.registrationNumber).trim();
    if (state.learners.some((learner) => sameText(learner.registrationNumber, registrationNumber))) fail(409, 'That registration number is already registered.');
    const learner = {
      id: id(), name: String(body.name).trim(), registrationNumber,
      passwordHash: hashPassword(body.password), mustChangePassword: false,
      mfaEnabled: false, mfaSecret: null, mfaPendingSecret: null, createdAt: now()
    };
    state.learners.push(learner);
    addAudit({ id: learner.id, role: 'learner' }, 'learner_registered', learner.id);
    persistState();
    return jsonResponse(200, { message: 'Account created. You can now sign in.' });
  }
  if (pathname === '/api/login' && method === 'POST') {
    if (!body.username || !body.password) fail(400, 'Enter your username or registration number and password.');
    const username = String(body.username).trim();
    if (username.length > 120 || String(body.password).length > 1024) fail(400, 'Username or password is too long.');
    if (!loginAllowed(request, username)) fail(429, 'Too many sign-in attempts. Try again in 15 minutes.');
    let person = null;
    let role = '';
    if (sameText(username, 'admin') && verifyPassword(body.password, state.admin.passwordHash)) {
      person = state.admin; role = 'admin';
    } else {
      const lecturer = state.lecturers.find((item) => sameText(item.code, username));
      const learner = state.learners.find((item) => sameText(item.registrationNumber, username));
      if (lecturer && verifyPassword(body.password, lecturer.passwordHash)) { person = lecturer; role = 'lecturer'; }
      else if (learner && verifyPassword(body.password, learner.passwordHash)) { person = learner; role = 'learner'; }
    }
    if (!person) {
      addLoginFailure(request, username);
      fail(401, 'Incorrect username or password.');
    }
    clearLoginFailures(request, username);
    if (person.mfaEnabled) {
      const challenge = crypto.randomBytes(24).toString('hex');
      mfaChallenges.set(challenge, {
        personId: role === 'admin' ? 'admin' : person.id,
        username, role, expiresAt: Date.now() + 5 * 60 * 1000
      });
      return jsonResponse(200, { mfaRequired: true, challenge, name: person.name });
    }
    createLoginResponse(person, role, response);
    return null;
  }
  if (pathname === '/api/login/mfa' && method === 'POST') {
    const pending = mfaChallenges.get(String(body.challenge || ''));
    if (!pending || Date.now() > pending.expiresAt) {
      if (body.challenge) mfaChallenges.delete(String(body.challenge));
      fail(401, 'The authenticator sign-in challenge expired. Please sign in again.');
    }
    if (!loginAllowed(request, pending.username)) fail(429, 'Too many sign-in attempts. Try again in 15 minutes.');
    const person = pending.role === 'admin' ? state.admin
      : pending.role === 'lecturer' ? state.lecturers.find((item) => item.id === pending.personId)
        : state.learners.find((item) => item.id === pending.personId);
    if (!person || !verifyTotp(person.mfaSecret, body.code)) {
      addLoginFailure(request, pending.username);
      fail(401, 'The authenticator code is incorrect.');
    }
    mfaChallenges.delete(String(body.challenge));
    clearLoginFailures(request, pending.username);
    createLoginResponse(person, pending.role, response);
    return null;
  }
  if (pathname === '/api/logout' && method === 'POST') {
    const token = String(request.headers.cookie || '').split(';').map((part) => part.trim()).find((part) => part.startsWith(`${COOKIE_NAME}=`))?.slice(COOKIE_NAME.length + 1);
    if (token) sessions.delete(token);
    response.setHeader('Set-Cookie', clearCookie());
    return jsonResponse(200, { message: 'Signed out.' });
  }
  if (pathname === '/api/me' && method === 'GET') return jsonResponse(200, { user: publicUser(user) });
  if (!user) fail(401, 'Please sign in to continue.');
  if (user.mustChangePassword && !['/api/change-password', '/api/logout'].includes(pathname)) fail(403, 'Change your temporary password before continuing.');

  if (pathname === '/api/change-password' && method === 'POST') {
    if (!body.currentPassword || !body.newPassword || String(body.newPassword).length < 12 || String(body.newPassword).length > 1024) {
      fail(400, 'Enter your current password and a new password of at least 12 characters.');
    }
    const account = accountFor(user);
    if (!account || !verifyPassword(body.currentPassword, account.passwordHash)) fail(401, 'Your current password is incorrect.');
    if (String(body.currentPassword) === String(body.newPassword)) fail(400, 'Choose a new password different from your current password.');
    account.passwordHash = hashPassword(body.newPassword);
    account.mustChangePassword = false;
    user.mustChangePassword = false;
    for (const [token, session] of sessions) if (session.id === user.id && session !== user) sessions.delete(token);
    addAudit(user, 'password_changed');
    persistState();
    return jsonResponse(200, { message: 'Password updated.', user });
  }
  if (pathname === '/api/mfa/setup' && method === 'POST') {
    const account = accountFor(user);
    if (!account) fail(404, 'Account not found.');
    if (account.mfaEnabled) fail(409, 'Authenticator MFA is already enabled.');
    account.mfaPendingSecret = newBase32Secret();
    persistState();
    const issuer = encodeURIComponent('Kenya University Learning Portal');
    const label = encodeURIComponent(`Kenya University Learning Portal:${user.username}`);
    return jsonResponse(200, {
      secret: account.mfaPendingSecret,
      otpauthUrl: `otpauth://totp/${label}?secret=${account.mfaPendingSecret}&issuer=${issuer}`
    });
  }
  if (pathname === '/api/mfa/verify' && method === 'POST') {
    const account = accountFor(user);
    if (!account?.mfaPendingSecret) fail(409, 'Start authenticator setup before verifying a code.');
    if (!verifyTotp(account.mfaPendingSecret, body.code)) fail(400, 'The authenticator code is invalid. Check your device clock and try again.');
    account.mfaSecret = account.mfaPendingSecret;
    account.mfaPendingSecret = null;
    account.mfaEnabled = true;
    addAudit(user, 'mfa_enabled');
    persistState();
    return jsonResponse(200, { message: 'Authenticator MFA is enabled.' });
  }
  if (pathname === '/api/mfa/disable' && method === 'POST') {
    const account = accountFor(user);
    if (!account?.mfaEnabled) fail(409, 'Authenticator MFA is not enabled.');
    if (!verifyPassword(body.password, account.passwordHash) || !verifyTotp(account.mfaSecret, body.code)) fail(401, 'Your password or authenticator code is incorrect.');
    account.mfaEnabled = false;
    account.mfaSecret = null;
    account.mfaPendingSecret = null;
    addAudit(user, 'mfa_disabled');
    persistState();
    return jsonResponse(200, { message: 'Authenticator MFA is disabled.' });
  }
  if (pathname === '/api/data' && method === 'GET') return jsonResponse(200, dataFor(user));

  if (pathname === '/api/courses' && method === 'POST') {
    requireRole(user, 'lecturer');
    if (!body.title || !body.code) fail(400, 'Course title and course code are required.');
    const course = {
      id: id(), title: String(body.title).trim(), code: String(body.code).trim().toUpperCase(),
      description: String(body.description || '').trim(), lecturerId: user.id,
      lecturerName: user.name, published: true, createdAt: now()
    };
    state.courses.push(course);
    addAudit(user, 'course_created', course.id);
    persistState();
    return jsonResponse(201, { course });
  }
  if (pathname === '/api/enroll' && method === 'POST') {
    requireRole(user, 'learner');
    const course = courseById(String(body.courseId || ''));
    if (!course) fail(404, 'Course not found.');
    if (enrolled(course.id, user.id)) return jsonResponse(200, { message: 'You are already enrolled in this course.' });
    if (!state.enrollmentRequests.some((item) => item.courseId === course.id && item.learnerId === user.id)) {
      state.enrollmentRequests.push({
        id: id(), courseId: course.id, learnerId: user.id,
        learnerName: user.name, registrationNumber: user.username, requestedAt: now()
      });
      addAudit(user, 'enrollment_requested', course.id);
      persistState();
    }
    return jsonResponse(200, { message: 'Your enrollment request was sent to the course lecturer.' });
  }
  if (pathname === '/api/enrollments/approve' && method === 'POST') {
    requireRole(user, 'lecturer');
    const index = state.enrollmentRequests.findIndex((item) => item.id === String(body.requestId || ''));
    const requestItem = state.enrollmentRequests[index];
    const course = requestItem && courseById(requestItem.courseId);
    if (!requestItem || !course) fail(404, 'Enrollment request not found.');
    if (course.lecturerId !== user.id) fail(403, 'You cannot verify enrollments for this course.');
    if (!enrolled(course.id, requestItem.learnerId)) state.enrollments.push({
      id: id(), courseId: course.id, learnerId: requestItem.learnerId,
      learnerName: requestItem.learnerName, enrolledAt: now(), verifiedBy: user.id
    });
    state.enrollmentRequests.splice(index, 1);
    addAudit(user, 'enrollment_verified', course.id);
    persistState();
    return jsonResponse(200, { message: 'Learner enrollment verified.' });
  }
  if (pathname === '/api/assignments' && method === 'POST') {
    const course = courseById(String(body.courseId || ''));
    if (!manager(user, course)) fail(403, 'You cannot create assignments for this course.');
    if (!body.title || String(body.title).length > 160 || String(body.instructions || '').length > 10000 || !body.dueAt) {
      fail(400, 'Assignment title, valid instructions, and due date are required.');
    }
    const dueAt = dateIso(body.dueAt, 'Enter a valid assignment due date.');
    const points = Number(body.points);
    if (!Number.isInteger(points) || points < 1 || points > 1000) fail(400, 'Points must be between 1 and 1000.');
    const rubricInput = array(body.rubric);
    if (rubricInput.length > 30) fail(400, 'A rubric can contain at most 30 criteria.');
    const rubric = rubricInput.map((item) => {
      const value = Number(item.points);
      if (!item.title || String(item.title).length > 200 || !Number.isInteger(value) || value < 0 || value > points) {
        fail(400, 'Each rubric criterion needs a title and valid points.');
      }
      return { title: String(item.title).trim(), points: value };
    });
    if (rubric.length && rubric.reduce((sum, item) => sum + item.points, 0) !== points) fail(400, 'Rubric criterion points must add up to the assignment total.');
    const assignment = {
      id: id(), courseId: course.id, title: String(body.title).trim(),
      instructions: String(body.instructions || '').trim(), dueAt, points, rubric, createdAt: now()
    };
    state.assignments.push(assignment);
    addAudit(user, 'assignment_created', assignment.id);
    persistState();
    return jsonResponse(201, { assignment });
  }
  if (pathname === '/api/assignments/submit' && method === 'POST') {
    requireRole(user, 'learner');
    const assignment = state.assignments.find((item) => item.id === String(body.assignmentId || ''));
    if (!assignment || !enrolled(assignment.courseId, user.id)) fail(403, 'Assignment not found or course enrollment is not verified.');
    if (Date.now() > Date.parse(assignment.dueAt)) fail(409, 'The assignment deadline has passed.');
    const text = String(body.text || '').trim();
    if (!text || text.length > 20000) fail(400, 'Enter a submission (up to 20,000 characters).');
    let submission = state.assignmentSubmissions.find((item) => item.assignmentId === assignment.id && item.learnerId === user.id);
    if (submission) {
      Object.assign(submission, { text, submittedAt: now(), grade: null, feedback: '' });
    } else {
      submission = {
        id: id(), assignmentId: assignment.id, courseId: assignment.courseId,
        learnerId: user.id, learnerName: user.name, text, submittedAt: now(),
        grade: null, feedback: '', gradedAt: null
      };
      state.assignmentSubmissions.push(submission);
    }
    addAudit(user, 'assignment_submitted', assignment.id);
    persistState();
    return jsonResponse(200, { message: 'Assignment submitted.' });
  }
  if (pathname === '/api/assignments/grade' && method === 'POST') {
    requireRole(user, 'lecturer');
    const submission = state.assignmentSubmissions.find((item) => item.id === String(body.submissionId || ''));
    const assignment = submission && state.assignments.find((item) => item.id === submission.assignmentId);
    const course = assignment && courseById(assignment.courseId);
    if (!submission || !assignment || !manager(user, course)) fail(403, 'You cannot grade this submission.');
    const grade = Number(body.grade);
    if (!Number.isFinite(grade) || grade < 0 || grade > assignment.points) fail(400, `Enter a grade from 0 to ${assignment.points}.`);
    if (String(body.feedback || '').length > 4000) fail(400, 'Feedback must be 4000 characters or fewer.');
    Object.assign(submission, { grade, feedback: String(body.feedback || ''), gradedAt: now() });
    addAudit(user, 'assignment_graded', submission.id);
    persistState();
    return jsonResponse(200, { message: 'Grade and feedback saved.' });
  }
  if (pathname === '/api/course-events' && method === 'POST') {
    const course = courseById(String(body.courseId || ''));
    if (!manager(user, course)) fail(403, 'You cannot publish to this course.');
    const type = String(body.type || '');
    if (!['announcement', 'event'].includes(type) || !body.title || String(body.title).length > 160) {
      fail(400, 'Choose an announcement or event and provide a title of 160 characters or fewer.');
    }
    const startAt = type === 'event' ? dateIso(body.startAt, 'Enter a valid event date and time.') : null;
    if (type === 'event' && !body.startAt) fail(400, 'A calendar event requires a start date and time.');
    const message = String(body.body || '').trim();
    if (message.length > 5000) fail(400, 'The announcement or event description must be 5000 characters or fewer.');
    const item = {
      id: id(), courseId: course.id, type, title: String(body.title).trim(),
      body: message, startAt, createdBy: user.id, createdAt: now()
    };
    state.courseEvents.push(item);
    addAudit(user, `${type}_published`, item.id);
    persistState();
    return jsonResponse(201, { item });
  }
  if (pathname === '/api/question-banks' && method === 'POST') {
    const course = courseById(String(body.courseId || ''));
    if (!manager(user, course)) fail(403, 'You cannot manage question banks for this course.');
    if (!body.title || String(body.title).length > 120) fail(400, 'Question bank title is required and must be 120 characters or fewer.');
    const questions = validateQuestions(body.questions);
    if (questions.length < 1 || questions.length > 200) fail(400, 'A question bank must contain between 1 and 200 questions.');
    const bank = { id: id(), courseId: course.id, title: String(body.title).trim(), questions, createdAt: now() };
    state.questionBanks.push(bank);
    addAudit(user, 'question_bank_created', bank.id);
    persistState();
    return jsonResponse(201, { bank: { id: bank.id, courseId: bank.courseId, title: bank.title, questionCount: questions.length } });
  }
  if (pathname === '/api/topics' && method === 'POST') {
    const course = courseById(String(body.courseId || ''));
    if (!manager(user, course)) fail(403, 'You cannot add topics to this course.');
    if (!body.title) fail(400, 'Topic title is required.');
    const topic = {
      id: id(), courseId: course.id, parentId: String(body.parentId || ''),
      title: String(body.title).trim(), description: String(body.description || '').trim(), createdAt: now()
    };
    state.topics.push(topic);
    addAudit(user, 'topic_created', topic.id);
    persistState();
    return jsonResponse(201, { topic });
  }
  if (pathname === '/api/resources' && method === 'POST') {
    const course = courseById(String(body.courseId || ''));
    if (!manager(user, course)) fail(403, 'You cannot add learning materials to this course.');
    if (!body.title || !body.type) fail(400, 'A title and material type are required.');
    let content = String(body.content || '');
    let fileName = String(body.fileName || '');
    if (body.type === 'file') {
      if (!fileName || !body.fileData) fail(400, 'Choose a file to upload.');
      const match = /^data:[^;]+;base64,([A-Za-z0-9+/]*={0,2})$/.exec(String(body.fileData));
      if (!match) fail(400, 'Unsupported upload format.');
      if (String(body.fileData).length > 14000000) fail(413, 'Files must be smaller than 10 MB.');
      const bytes = Buffer.from(match[1], 'base64');
      if (bytes.length > 10 * 1024 * 1024) fail(413, 'Files must be smaller than 10 MB.');
      const extension = path.extname(cleanFileName(fileName)).toLowerCase();
      const safeExtension = /^\.[a-z0-9]{1,10}$/.test(extension) ? extension : '.bin';
      const storedName = `${crypto.randomBytes(16).toString('hex')}${safeExtension}.lmsenc`;
      fs.writeFileSync(path.join(UPLOAD_ROOT, storedName), JSON.stringify(seal(bytes, 'KenyaUniversityLearningPortal.Upload.v1')), { mode: 0o600, flag: 'wx' });
      content = `/uploads/${storedName}`;
      fileName = cleanFileName(fileName);
    }
    if (body.type === 'link' && !/^https?:\/\//i.test(content)) fail(400, 'Use a valid http or https video URL.');
    const resource = {
      id: id(), courseId: course.id, topicId: String(body.topicId || ''),
      title: String(body.title).trim(), type: String(body.type), content,
      fileName, createdAt: now()
    };
    state.resources.push(resource);
    addAudit(user, 'resource_created', resource.id);
    persistState();
    return jsonResponse(201, { resource });
  }
  if (pathname === '/api/cats' && method === 'POST') {
    const course = courseById(String(body.courseId || ''));
    if (!manager(user, course)) fail(403, 'You cannot create assessments for this course.');
    const duration = Number(body.duration);
    if (!body.title || !Number.isInteger(duration) || duration < 1 || duration > 240) fail(400, 'Provide a title and a duration from 1 to 240 minutes.');
    const questionBankId = String(body.questionBankId || '');
    let questions = [];
    let questionCount = 0;
    if (questionBankId) {
      const bank = state.questionBanks.find((item) => item.id === questionBankId && item.courseId === course.id);
      if (!bank) fail(400, 'Choose a question bank belonging to this course.');
      questionCount = Number(body.questionCount);
      if (!Number.isInteger(questionCount) || questionCount < 1 || questionCount > bank.questions.length) fail(400, `Choose a question count from 1 to ${bank.questions.length}.`);
    } else {
      questions = validateQuestions(body.questions);
      if (questions.length < 1 || questions.length > 200) fail(400, 'Provide between 1 and 200 questions or select a question bank.');
    }
    const cat = {
      id: id(), courseId: course.id, title: String(body.title).trim(), duration,
      releaseMarks: Boolean(body.releaseMarks), questions, questionBankId,
      questionCount, randomize: Boolean(body.randomize), createdAt: now()
    };
    state.cats.push(cat);
    addAudit(user, 'cat_created', cat.id);
    persistState();
    return jsonResponse(201, { cat: {
      id: cat.id, courseId: cat.courseId, title: cat.title, duration: cat.duration,
      releaseMarks: cat.releaseMarks, questionBankId: cat.questionBankId,
      questionCount: questionBankId ? questionCount : questions.length,
      questions: publicQuestions(questions)
    } });
  }
  if (pathname === '/api/cats/release' && method === 'POST') {
    const cat = state.cats.find((item) => item.id === String(body.catId || ''));
    const course = cat && courseById(cat.courseId);
    if (!cat || !manager(user, course)) fail(403, 'You cannot release marks for this assessment.');
    cat.releaseMarks = true;
    addAudit(user, 'cat_marks_released', cat.id);
    persistState();
    return jsonResponse(200, { message: 'Marks have been released to learners.' });
  }
  if (pathname === '/api/cats/redo/approve' && method === 'POST') {
    requireRole(user, 'lecturer');
    const incident = state.integrityEvents.find((item) => item.id === String(body.incidentId || ''));
    if (!incident) fail(404, 'Integrity flag not found.');
    const course = courseById(incident.courseId);
    if (!manager(user, course)) fail(403, 'You cannot approve a redo for this course.');
    if (state.redoApprovals.some((item) => item.incidentId === incident.id)) fail(409, 'This integrity flag already has a redo approval.');
    state.redoApprovals.push({
      id: id(), incidentId: incident.id, catId: incident.catId, courseId: incident.courseId,
      learnerId: incident.learnerId, approvedBy: user.id, approvedAt: now(), usedAt: null
    });
    addAudit(user, 'cat_redo_approved', incident.id);
    persistState();
    return jsonResponse(200, { message: 'One additional CAT attempt has been approved for this learner.' });
  }
  if (pathname === '/api/cats/start' && method === 'POST') {
    requireRole(user, 'learner');
    const cat = state.cats.find((item) => item.id === String(body.catId || ''));
    if (!cat) fail(404, 'Assessment not found.');
    if (!enrolled(cat.courseId, user.id)) fail(403, 'Enroll in this course before taking its assessments.');
    let active = state.activeAttempts.find((item) => item.catId === cat.id && item.learnerId === user.id);
    if (active) {
      if (Date.now() > Date.parse(active.deadline) + 2000) {
        state.attempts.push(makeAttempt(user, cat, [], active.questions, true));
        state.activeAttempts = state.activeAttempts.filter((item) => item.id !== active.id);
        addAudit(user, 'cat_expired', cat.id);
        persistState();
        fail(409, 'The time limit for this assessment expired. The attempt has been recorded.');
      }
      if (!active.questions?.length) { active.questions = getAttemptQuestions(cat); persistState(); }
    } else {
      const previous = state.attempts.some((item) => item.catId === cat.id && item.learnerId === user.id);
      if (previous) {
        const approval = state.redoApprovals.find((item) => item.catId === cat.id && item.learnerId === user.id && !item.usedAt);
        if (!approval) fail(403, 'Your lecturer must approve a CAT redo before you can start another attempt.');
        approval.usedAt = now();
      }
      active = {
        id: id(), catId: cat.id, learnerId: user.id,
        deadline: new Date(Date.now() + Number(cat.duration) * 60000).toISOString(),
        questions: getAttemptQuestions(cat)
      };
      state.activeAttempts.push(active);
      addAudit(user, 'cat_started', cat.id);
      persistState();
    }
    return jsonResponse(200, {
      cat: { id: cat.id, title: cat.title, duration: cat.duration, questions: publicQuestions(active.questions) },
      deadline: active.deadline
    });
  }
  if (pathname === '/api/cats/submit' && method === 'POST') {
    requireRole(user, 'learner');
    const cat = state.cats.find((item) => item.id === String(body.catId || ''));
    const active = state.activeAttempts.find((item) => item.catId === String(body.catId || '') && item.learnerId === user.id);
    if (!cat || !active) fail(400, 'No active assessment attempt was found.');
    if (Date.now() > Date.parse(active.deadline) + 2000) {
      const attempt = makeAttempt(user, cat, [], active.questions, true);
      state.attempts.push(attempt);
      state.activeAttempts = state.activeAttempts.filter((item) => item.id !== active.id);
      addAudit(user, 'cat_expired', cat.id);
      persistState();
      fail(408, 'The assessment time limit expired. Your unanswered questions were recorded as incorrect.');
    }
    const attempt = makeAttempt(user, cat, body.answers, active.questions);
    state.attempts.push(attempt);
    state.activeAttempts = state.activeAttempts.filter((item) => item.id !== active.id);
    addAudit(user, 'cat_submitted', cat.id);
    persistState();
    return jsonResponse(200, {
      score: attempt.score, correct: attempt.correct, total: attempt.total,
      released: Boolean(cat.releaseMarks)
    });
  }
  if (pathname === '/api/cats/incident' && method === 'POST') {
    requireRole(user, 'learner');
    const eventType = String(body.eventType || '');
    if (!['copy', 'cut', 'paste', 'screenshot_paste', 'print_screen'].includes(eventType)) fail(400, 'The CAT integrity event type is not supported.');
    const cat = state.cats.find((item) => item.id === String(body.catId || ''));
    const active = state.activeAttempts.find((item) => item.catId === String(body.catId || '') && item.learnerId === user.id);
    if (!cat || !active) fail(409, 'No active assessment attempt was found.');
    const attempt = makeAttempt(user, cat, body.answers, active.questions, Date.now() > Date.parse(active.deadline) + 2000);
    const incident = {
      id: id(), catId: cat.id, courseId: cat.courseId, catTitle: cat.title,
      learnerId: user.id, learnerName: user.name, eventType, createdAt: now()
    };
    state.attempts.push(attempt);
    state.integrityEvents.push(incident);
    state.activeAttempts = state.activeAttempts.filter((item) => item.id !== active.id);
    addAudit(user, `cat_integrity_${eventType}`, cat.id);
    persistState();
    for (const [token, session] of sessions) if (session.id === user.id) sessions.delete(token);
    response.setHeader('Set-Cookie', clearCookie());
    return jsonResponse(200, { message: 'Integrity event recorded; the assessment was submitted and the learner signed out.' });
  }
  if (pathname === '/api/discussions' && method === 'POST') {
    requireRole(user, 'learner', 'lecturer');
    const course = courseById(String(body.courseId || ''));
    const topic = state.topics.find((item) => item.id === String(body.topicId || '') && item.courseId === String(body.courseId || ''));
    if (!course || !topic || !body.message) fail(400, 'Choose a course and topic, then enter a message.');
    if (user.role === 'learner' && !enrolled(course.id, user.id)) fail(403, 'Enroll in this course to join its discussion.');
    if (user.role === 'lecturer' && course.lecturerId !== user.id) fail(403, 'You cannot post in discussions for this course.');
    const discussion = {
      id: id(), courseId: course.id, topicId: topic.id, userId: user.id,
      userName: user.name, role: user.role, message: String(body.message).trim(), createdAt: now()
    };
    state.discussions.push(discussion);
    addAudit(user, 'discussion_posted', discussion.id);
    persistState();
    return jsonResponse(201, { discussion });
  }
  if (pathname === '/api/lecturers' && method === 'POST') {
    requireRole(user, 'admin');
    if (!body.name || !body.code || !body.password || String(body.password).length < 12 || String(body.password).length > 1024) {
      fail(400, 'Lecturer name, unique code, and a temporary password of at least 12 characters are required.');
    }
    const code = String(body.code).trim().toUpperCase();
    if (state.lecturers.some((item) => sameText(item.code, code))) fail(409, 'That lecturer code is already in use.');
    const lecturer = {
      id: id(), name: String(body.name).trim(), code, passwordHash: hashPassword(body.password),
      mustChangePassword: true, mfaEnabled: false, mfaSecret: null, mfaPendingSecret: null, createdAt: now()
    };
    state.lecturers.push(lecturer);
    addAudit(user, 'lecturer_created', lecturer.id);
    persistState();
    return jsonResponse(201, { lecturer: { id: lecturer.id, name: lecturer.name, code: lecturer.code } });
  }
  if (pathname === '/api/learners' && method === 'POST') fail(403, 'Learner accounts cannot be provisioned by administrators. Learners can register themselves.');
  if (pathname === '/api/learners/delete' && method === 'POST') {
    requireRole(user, 'admin');
    const learner = state.learners.find((item) => item.id === String(body.id || ''));
    if (!learner) fail(404, 'Learner account not found.');
    state.learners = state.learners.filter((item) => item.id !== learner.id);
    for (const key of ['enrollments', 'attempts', 'activeAttempts', 'integrityEvents', 'redoApprovals', 'enrollmentRequests', 'assignmentSubmissions']) {
      state[key] = state[key].filter((item) => item.learnerId !== learner.id);
    }
    state.discussions = state.discussions.filter((item) => item.userId !== learner.id);
    for (const [token, session] of sessions) if (session.id === learner.id) sessions.delete(token);
    addAudit(user, 'learner_deleted', learner.id);
    persistState();
    return jsonResponse(200, { message: 'Learner account and linked records were deleted.' });
  }
  if (pathname === '/api/lecturers/delete' && method === 'POST') fail(403, 'Lecturer accounts cannot be deleted through the administrator portal.');
  if (pathname === '/api/results' && method === 'GET') {
    requireRole(user, 'lecturer');
    const courseId = url.searchParams.get('courseId');
    const catId = url.searchParams.get('catId');
    const ownedIds = state.courses.filter((item) => item.lecturerId === user.id).map((item) => item.id);
    let results = state.attempts.filter((item) => (!courseId || item.courseId === courseId)
      && (!catId || item.catId === catId) && ownedIds.includes(item.courseId));
    if (courseId && catId) {
      const course = courseById(courseId);
      const cat = state.cats.find((item) => item.id === catId && item.courseId === courseId);
      if (!course || !cat) fail(404, 'Course or assessment not found.');
      if (course.lecturerId !== user.id) fail(403, 'You cannot view results for this course.');
      const questionTotal = cat.questionBankId ? Number(cat.questionCount) : array(cat.questions).length;
      results = state.enrollments.filter((item) => item.courseId === courseId).map((enrollment) => {
        const learner = state.learners.find((item) => item.id === enrollment.learnerId);
        const attempt = state.attempts.filter((item) => item.catId === catId && item.learnerId === enrollment.learnerId).at(-1);
        return {
          id: attempt?.id || null, catId: cat.id, courseId: course.id, courseTitle: course.title,
          catTitle: cat.title, learnerId: enrollment.learnerId,
          learnerName: learner?.name || enrollment.learnerName,
          registrationNumber: learner?.registrationNumber || '',
          score: attempt?.score ?? null, correct: attempt?.correct ?? null, total: questionTotal,
          submittedAt: attempt?.submittedAt || null, attempted: Boolean(attempt)
        };
      });
    }
    results = results.map((item) => ({
      id: item.id, catId: item.catId, courseId: item.courseId, courseTitle: item.courseTitle,
      catTitle: item.catTitle, learnerId: item.learnerId, learnerName: item.learnerName,
      registrationNumber: item.registrationNumber, score: item.score, correct: item.correct,
      total: item.total, submittedAt: item.submittedAt,
      attempted: item.attempted === undefined ? true : item.attempted
    }));
    let integrityEvents = state.integrityEvents.filter((item) => (!courseId || item.courseId === courseId)
      && (!catId || item.catId === catId) && ownedIds.includes(item.courseId)).map((incident) => ({
      id: incident.id, catId: incident.catId, courseId: incident.courseId,
      catTitle: incident.catTitle, learnerName: incident.learnerName,
      eventType: incident.eventType, createdAt: incident.createdAt,
      redoApproved: state.redoApprovals.some((item) => item.incidentId === incident.id)
    }));
    return jsonResponse(200, { results, integrityEvents });
  }
  if (pathname === '/api/gradebook' && method === 'GET') {
    requireRole(user, 'lecturer');
    const courseId = url.searchParams.get('courseId');
    const course = courseById(courseId);
    if (!course || course.lecturerId !== user.id) fail(404, 'Course not found or you do not manage it.');
    const cats = state.cats.filter((item) => item.courseId === course.id);
    const assignments = state.assignments.filter((item) => item.courseId === course.id);
    const rows = state.enrollments.filter((item) => item.courseId === course.id).map((enrollment) => {
      const learner = state.learners.find((item) => item.id === enrollment.learnerId);
      const catScores = cats.map((cat) => state.attempts.filter((item) => item.catId === cat.id && item.learnerId === enrollment.learnerId).at(-1)?.score).filter(Number.isFinite);
      const assignmentScores = assignments.map((assignment) => {
        const submission = state.assignmentSubmissions.find((item) => item.assignmentId === assignment.id && item.learnerId === enrollment.learnerId && item.grade !== null && item.grade !== undefined);
        return submission ? Number(submission.grade) * 100 / Number(assignment.points) : null;
      }).filter(Number.isFinite);
      const average = (scores) => scores.length ? Math.round(scores.reduce((sum, value) => sum + value, 0) / scores.length * 10) / 10 : null;
      const catAverage = average(catScores);
      const assignmentAverage = average(assignmentScores);
      const components = [catAverage, assignmentAverage].filter((value) => value !== null);
      return {
        learnerId: enrollment.learnerId, learnerName: learner?.name || enrollment.learnerName,
        registrationNumber: learner?.registrationNumber || '', catAverage, assignmentAverage,
        overall: average(components), catCount: catScores.length, assignmentCount: assignmentScores.length
      };
    });
    return jsonResponse(200, {
      courseTitle: course.title, rows,
      cats: cats.map(({ id: catId, title }) => ({ id: catId, title })),
      assignments: assignments.map(({ id: assignmentId, title, points }) => ({ id: assignmentId, title, points }))
    });
  }
  if (pathname === '/api/audit' && method === 'GET') {
    requireRole(user, 'admin');
    return jsonResponse(200, {
      events: state.auditEvents.slice(-500).map(({ createdAt, actorId, actorRole, action, targetId, hash }) => ({
        createdAt, actorId, actorRole, action, targetId, hash
      }))
    });
  }
  if (isApi(pathname)) fail(404, 'API endpoint not found.');
  return null;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.ogg': 'video/ogg',
  '.mov': 'video/quicktime',
  '.txt': 'text/plain; charset=utf-8',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
};

function streamBytes(request, response, status, bytes, type, extra = {}) {
  responseHeaders(response, type);
  response.statusCode = status;
  for (const [key, value] of Object.entries(extra)) response.setHeader(key, value);
  response.setHeader('Content-Length', bytes.length);
  if (request.method === 'HEAD') response.end();
  else response.end(bytes);
}

function handleStatic(request, response, url, user) {
  if (!['GET', 'HEAD'].includes(request.method)) fail(405, 'Method not allowed.');
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { fail(400, 'Invalid path.'); }
  if (pathname.startsWith('/uploads/')) {
    if (!user) fail(401, 'Please sign in to download this material.');
    const name = pathname.slice('/uploads/'.length);
    if (!name || name !== path.basename(name) || name.includes('..')) fail(404, 'Not found.');
    const resource = state.resources.find((item) => item.content === `/uploads/${name}`);
    const course = resource && courseById(resource.courseId);
    if (!resource || !course) fail(404, 'Material not found.');
    const canAccess = (user.role === 'lecturer' && course.lecturerId === user.id)
      || (user.role === 'learner' && enrolled(course.id, user.id));
    if (!canAccess) fail(403, 'Enroll in this course to access its materials.');
    const storedPath = path.join(UPLOAD_ROOT, name);
    let bytes;
    try { bytes = unseal(JSON.parse(fs.readFileSync(storedPath, 'utf8')), 'KenyaUniversityLearningPortal.Upload.v1'); }
    catch (error) {
      if (error.code === 'ENOENT') fail(404, 'Material not found.');
      throw error;
    }
    const extension = path.extname(cleanFileName(resource.fileName)).toLowerCase();
    return streamBytes(request, response, 200, bytes, MIME_TYPES[extension] || 'application/octet-stream', {
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(cleanFileName(resource.fileName))}`
    });
  }
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const allowed = new Set(['index.html', 'app.js', 'styles.css', 'vendor/jspdf.umd.min.js']);
  if (!allowed.has(relative)) fail(404, 'Not found.');
  const target = path.resolve(ROOT, relative);
  if (!target.startsWith(`${ROOT}${path.sep}`) || !fs.existsSync(target) || !fs.statSync(target).isFile()) fail(404, 'Not found.');
  return streamBytes(request, response, 200, fs.readFileSync(target), MIME_TYPES[path.extname(target)] || 'application/octet-stream');
}

async function handleRequest(request, response) {
  try {
    const url = new URL(request.url, 'http://localhost');
    const user = sessionFromRequest(request);
    if (isApi(url.pathname)) {
      const body = ['POST', 'PUT', 'PATCH'].includes(request.method) ? await readJson(request) : {};
      const result = handleApi(request.method.toUpperCase(), url, body, user, request, response);
      if (result) sendJson(response, result.status, result.body, response.getHeader('Set-Cookie'));
      return;
    }
    handleStatic(request, response, url, user);
  } catch (error) {
    if (response.headersSent) {
      response.destroy(error);
      return;
    }
    const status = Number.isInteger(error.status) ? error.status : 500;
    if (status >= 500) console.error(`Request failed: ${error.message}`);
    sendJson(response, status, {
      error: status >= 500 ? 'The server could not complete this request.' : error.message
    }, response.getHeader('Set-Cookie'));
  }
}

async function start() {
  state = readOrCreateState();
  initializeAuditKey();
  const host = process.env.HOST || '0.0.0.0';
  const server = http.createServer((request, response) => { void handleRequest(request, response); });
  server.requestTimeout = 30000;
  server.headersTimeout = 35000;
  server.keepAliveTimeout = 5000;
  server.listen(PORT, host, () => {
    console.log(`Kenya University Learning Portal listening on ${host}:${PORT}`);
    console.log(`Application state: ${STATE_PATH}${ENCRYPTION_KEY ? ' (AES-256-GCM encrypted)' : ' (unencrypted; set LMS_ENCRYPTION_KEY)'}`);
  });
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

start().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});

'use strict';
/*
 * publish_week1.js — 인스타 @maru.home_78 첫 주 3편 캐러셀 발행 스크립트 (dry-run / simulate / live)
 *
 * 실행(집 PC, Electron main 프로세스):
 *   "C:\SNS\SNS-Integrated\project\node_modules\electron\dist\electron.exe" ^
 *       "C:\SNS\SNS-Integrated\insta_week1\publish_week1.js" --dry-run --post wed
 *   ... --simulate --post wed
 *   ... --live --post wed --confirm 2026-12-23
 *   ... --status | --recent | --selftest
 *
 * - 토큰은 project\data\instagram-integrated.json 의 safeStorage 암호문을 _profile 폴더의
 *   Local State 키로 복호화해 메모리에서만 쓴다. 어떤 출력·리포트에도 토큰을 남기지 않는다.
 * - --dry-run: 로컬·공개 URL·읽기 전용 Graph(프로필/권한/게시한도)만 확인하고, 실제 POST/PUT은 0건.
 * - --simulate: 실제 API 대신 가짜 전송으로 전체 발행 시퀀스를 그대로 돌려 검증.
 * - --live: --confirm YYYY-MM-DD 일치 && KST 19:00 이후일 때만. 같은 글 중복 발행 차단(state.json).
 */

const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');

const BASE = __dirname;
const DATA_DIR = path.join(BASE, '..', 'project', 'data');
const IG_STATE_FILE = path.join(DATA_DIR, 'instagram-integrated.json');
const POSTS_FILE = path.join(BASE, 'posts.json');
const STATE_FILE = path.join(BASE, 'state.json');
const SIM_STATE_FILE = path.join(BASE, 'state.simulate.json');
const REPORT_DIR = path.join(BASE, 'reports');
const IMG_DIR = path.join(BASE, 'images');
const PROFILE_DIR = path.join(BASE, '_profile');

const KST_MS = 9 * 3600 * 1000;
const DISCLOSURE_DEFAULT = '이 게시물은 쿠팡 파트너스 활동의 일환으로, 이에 따른 일정액의 수수료를 제공받습니다.';

// ---------------------------------------------------------------- args
function parseArgs(argv) {
  const o = { mode: null, post: null, confirm: null, out: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') o.mode = 'dry-run';
    else if (a === '--simulate') o.mode = 'simulate';
    else if (a === '--live') o.mode = 'live';
    else if (a === '--status') o.mode = 'status';
    else if (a === '--recent') o.mode = 'recent';
    else if (a === '--selftest') o.mode = 'selftest';
    else if (a === '--post') { o.post = argv[++i] || null; }
    else if (a === '--confirm') { o.confirm = argv[++i] || null; }
    else if (a === '--out') { o.out = argv[++i] || null; }
    else if (a === '--no-graph') o.noGraph = true;
    else if (a === '--no-url') o.noUrl = true;
    else if (a === '--force-time') o.forceTime = true;
    else if (a === '--quiet') o.quiet = true;
  }
  if (!o.mode) o.mode = 'dry-run';
  return o;
}
const OPTS = parseArgs(process.argv.slice(2));

// ---------------------------------------------------------------- utils
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function kstNow() { return new Date(Date.now() + KST_MS); }
function kstStamp() { return kstNow().toISOString().replace('T', ' ').slice(0, 19); }
function kstDate() { return kstNow().toISOString().slice(0, 10); }
function kstHour() { return kstNow().getUTCHours(); }
function sha256hex(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function mkdirp(d) { fs.mkdirSync(d, { recursive: true }); }
function writeJsonAtomic(file, obj) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

// ---------------------------------------------------------------- HTTP
function requestJson({ method = 'GET', url, token, params, timeoutMs = 30000 }) {
  return new Promise(resolve => {
    let u;
    try { u = new URL(url); } catch (e) { resolve({ ok: false, status: 0, error: 'BAD_URL' }); return; }
    let body = null;
    if (method === 'GET') {
      if (params) for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
    } else {
      body = new URLSearchParams(params || {}).toString();
    }
    const headers = { Accept: 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body) { headers['Content-Type'] = 'application/x-www-form-urlencoded'; headers['Content-Length'] = Buffer.byteLength(body); }
    const req = https.request(u, { method, headers, timeout: timeoutMs }, res => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', c => { data += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch (e) { /* not json */ }
        resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, json, text: json ? undefined : data.slice(0, 400) });
      });
    });
    req.on('timeout', () => req.destroy(new Error('TIMEOUT')));
    req.on('error', e => resolve({ ok: false, status: 0, error: String((e && e.message) || e) }));
    if (body) req.write(body);
    req.end();
  });
}

function graphErrorInfo(r) {
  if (!r) return { status: 0, message: 'no response' };
  if (r.json && r.json.error) {
    const e = r.json.error;
    return {
      status: r.status,
      code: e.code, subcode: e.error_subcode,
      type: e.type, message: String(e.message || '').slice(0, 300),
      userTitle: e.error_user_title, userMsg: e.error_user_msg,
    };
  }
  return { status: r.status, message: r.error || (r.text ? r.text.slice(0, 200) : 'HTTP ' + r.status) };
}

function graphErrorString(info) {
  return 'HTTP ' + info.status + ' code ' + (info.code == null ? '-' : info.code) + ' subcode ' + (info.subcode == null ? '-' : info.subcode) + ' : ' + (info.message || '');
}

// ---------------------------------------------------------------- JPEG
function jpegSize(buf) {
  if (!buf || buf.length < 4 || buf[0] !== 0xFF || buf[1] !== 0xD8) return null;
  let i = 2;
  while (i + 4 <= buf.length) {
    if (buf[i] !== 0xFF) { i++; continue; }
    const m = buf[i + 1];
    if (m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { i += 2; continue; }
    if (m === 0xD9 || m === 0xDA) break;
    const len = buf.readUInt16BE(i + 2);
    if (len < 2) break;
    if ((m >= 0xC0 && m <= 0xC3) || (m >= 0xC5 && m <= 0xC7) || (m >= 0xC9 && m <= 0xCB) || (m >= 0xCD && m <= 0xCF)) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    i += 2 + len;
  }
  return null;
}

// ---------------------------------------------------------------- validation
function makePostChecks(postsData, post) {
  const checks = [];
  const add = (name, ok, detail) => { checks.push({ name, ok: !!ok, detail: detail == null ? '' : String(detail) }); };
  const disc = postsData.disclosure || DISCLOSURE_DEFAULT;
  const cap = String(post.caption || '');
  const cmt = String(post.firstComment || '');
  const imgs = Array.isArray(post.images) ? post.images : [];

  add('schedule.format', /^\d{4}-\d{2}-\d{2}$/.test(post.scheduledDate || '') && /^\d{2}:\d{2}$/.test(post.scheduledTime || ''), `${post.scheduledDate} ${post.scheduledTime} KST`);
  add('images.count', imgs.length >= 2 && imgs.length <= 20, `${imgs.length}장 (Meta 허용 2~20, 현재 문서 2~10)`);
  add('caption.length', cap.length >= 1 && cap.length <= 2200, `${cap.length}/2200자`);
  add('caption.noUrl', !/https?:\/\//i.test(cap), '본문 URL 없음(링크는 첫 댓글에만)');
  if (post.disclosureLine) {
    add('caption.disclosureFirstLine', cap.split('\n')[0] === disc, '첫 줄 = 쿠팡 파트너스 고지문 그대로');
    add('firstComment.hasCoupangLink', /link\.coupang\.com\/a\//.test(cmt), '첫 댓글에 쿠팡 단축링크 포함');
  }
  add('firstComment.length', cmt.length >= 1 && cmt.length <= 1000, `${cmt.length}/1000자`);
  if (post.isAiGenerated) {
    add('ai.captionMentionsAi', /AI/.test(cap), '캡션에 AI 연출 안내 포함');
  }

  let allLocal = true;
  imgs.forEach((im, idx) => {
    const n = String(idx + 1).padStart(2, '0');
    const local = path.join(IMG_DIR, im.rel);
    if (!fs.existsSync(local)) { add(`img${n}.exists`, false, im.rel); allLocal = false; return; }
    const buf = fs.readFileSync(local);
    const dim = jpegSize(buf);
    const ratio = dim ? dim.width / dim.height : 0;
    const okSize = buf.length <= 8 * 1024 * 1024;
    const okJpeg = !!dim;
    const okRatio = dim && ratio >= 0.8 - 1e-6 && ratio <= 1.91 + 1e-6;
    const okDim = dim && dim.width >= 320 && dim.width <= 1440;
    const okHash = !im.sha256 || sha256hex(buf) === im.sha256;
    add(`img${n}.jpeg`, okJpeg && okSize && okRatio && okDim && okHash,
      dim ? `${dim.width}x${dim.height} ${buf.length}B ratio=${ratio.toFixed(2)} sha=${okHash ? 'ok' : 'MISMATCH'}` : 'not jpeg / bad size');
    if (!(okJpeg && okSize && okRatio && okDim && okHash)) allLocal = false;
  });
  return { checks, allLocalOk: allLocal && checks.every(c => c.ok) };
}

// ---------------------------------------------------------------- URL check
function httpGetBuffer(url, timeoutMs = 40000) {
  return new Promise((resolve) => {
    let hops = 0;
    const go = (u) => {
      https.get(u, { headers: { 'User-Agent': 'insta-week1-verify/1.0', 'Cache-Control': 'no-cache' } }, res => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && hops < 3) {
          res.resume(); hops++; go(new URL(res.headers.location, u).toString()); return;
        }
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, contentType: res.headers['content-type'] || '', buf: Buffer.concat(chunks) }));
      }).on('error', e => resolve({ status: 0, error: String(e && e.message || e) }));
    };
    go(url);
  });
}

async function checkRemoteUrls(post) {
  const out = [];
  let allOk = true;
  for (let i = 0; i < post.images.length; i++) {
    const im = post.images[i];
    const r = await httpGetBuffer(im.url);
    if (r.status !== 200) { out.push({ idx: i + 1, url: im.url, ok: false, detail: r.error || ('HTTP ' + r.status) }); allOk = false; continue; }
    const hash = sha256hex(r.buf);
    const ctOk = /image\/jpeg/i.test(r.contentType);
    const lenOk = r.buf.length === im.bytes;
    const hashOk = !im.sha256 || hash === im.sha256;
    const ok = ctOk && lenOk && hashOk;
    out.push({ idx: i + 1, url: im.url, ok, status: r.status, contentType: r.contentType, bytes: r.buf.length, sha256Match: hashOk });
    if (!ok) allOk = false;
  }
  return { allOk, items: out };
}

// ---------------------------------------------------------------- token
function loadToken() {
  const j = JSON.parse(fs.readFileSync(IG_STATE_FILE, 'utf8'));
  if (!j.encryptedToken) throw new Error('instagram-integrated.json 에 암호화 토큰이 없습니다');
  const token = safeStorage.decryptString(Buffer.from(j.encryptedToken, 'base64'));
  return { token, accountId: String(j.accountId) };
}

// ---------------------------------------------------------------- plan
function buildPlan(postsData, post) {
  const acc = postsData.account;
  const id = acc.igUserId;
  const steps = [];
  steps.push({ step: '1-child', repeat: post.images.length, method: 'POST', path: `/${id}/media`, params: ['image_url=<children[i].url>', 'is_carousel_item=true'], note: '자식 컨테이너에는 is_ai_generated 넣지 않음(넣으면 오류)' });
  const parentParams = ['media_type=CAROUSEL', 'children=<child id 1..N>', 'caption=<posts.' + post.id + '.caption>'];
  if (post.isAiGenerated) parentParams.push('is_ai_generated=true');
  steps.push({ step: '2-parent', repeat: 1, method: 'POST', path: `/${id}/media`, params: parentParams, note: post.isAiGenerated ? 'is_ai_generated=true 는 캐러셀 부모 컨테이너에만' : '실사 편 — AI 라벨 파라미터 없음' });
  steps.push({ step: '3-poll-children', repeat: post.images.length, method: 'GET', path: `/<child id>`, params: ['fields=status_code'], note: 'FINISHED 까지 확인' });
  steps.push({ step: '4-poll-parent', repeat: 1, method: 'GET', path: `/<parent id>`, params: ['fields=status_code'], note: 'FINISHED 까지 확인(최대 24회×5초)' });
  steps.push({ step: '5-publish', repeat: 1, method: 'POST', path: `/${id}/media_publish`, params: ['creation_id=<parent id>'], note: '이 호출만 되돌릴 수 없음(공개 게시)' });
  steps.push({ step: '6-first-comment', repeat: 1, method: 'POST', path: `/<media id>/comments`, params: ['message=<posts.' + post.id + '.firstComment>'], note: '필요 권한 instagram_manage_comments' });
  steps.push({ step: '7-verify', repeat: 1, method: 'GET', path: `/<media id>`, params: ['fields=id,permalink,media_type,is_ai_generated,comment_count,timestamp'], note: '게시 후 라벨·댓글 수 확인' });
  return { graphBase: acc.graphBase, igUserId: id, steps };
}

// ---------------------------------------------------------------- reports
function writeReport(mode, postId, obj) {
  mkdirp(REPORT_DIR);
  const out = OPTS.out || path.join(REPORT_DIR, `${mode}_${postId || 'all'}.json`);
  writeJsonAtomic(out, obj);
  return out;
}

// ---------------------------------------------------------------- dry-run
async function dryRun(postId) {
  const postsData = JSON.parse(fs.readFileSync(POSTS_FILE, 'utf8'));
  const ids = postId ? [postId] : Object.keys(postsData.posts);
  const report = { mode: 'dry-run', checkedAtKst: kstStamp(), posts: {}, ok: true, mutationsSent: 0, tokenValue: '[redacted]' };
  let tokenInfo = null;
  let tokenError = null;
  if (!OPTS.noGraph) {
    try { tokenInfo = loadToken(); } catch (e) { tokenError = String((e && e.message) || e); }
  }
  let graphRead = null;
  if (tokenInfo && !OPTS.noGraph) {
    const g = postsData.account.graphBase;
    const acc = postsData.account.igUserId;
    const profile = await requestJson({ method: 'GET', url: `${g}/${acc}`, token: tokenInfo.token, params: { fields: 'id,username,name,media_count,followers_count' } });
    const perms = await requestJson({ method: 'GET', url: `${g}/me/permissions`, token: tokenInfo.token });
    const limit = await requestJson({ method: 'GET', url: `${g}/${acc}/content_publishing_limit`, token: tokenInfo.token, params: { fields: 'quota_usage,config' } });
    graphRead = {
      profile: profile.ok ? { ok: true, id: profile.json.id, username: profile.json.username, name: profile.json.name, media_count: profile.json.media_count, followers_count: profile.json.followers_count } : { ok: false, error: graphErrorInfo(profile) },
      permissions: perms.ok ? (perms.json.data || []).map(p => `${p.permission}:${p.status}`) : { ok: false, error: graphErrorInfo(perms) },
      publishingLimit: limit.ok ? (limit.json.data && limit.json.data[0]) || limit.json : { ok: false, error: graphErrorInfo(limit) },
    };
    report.graphRead = graphRead;
  } else if (!OPTS.noGraph) {
    report.graphRead = { error: tokenError };
  }

  for (const id of ids) {
    const post = postsData.posts[id];
    if (!post) { report.posts[id] = { ok: false, error: 'unknown post id' }; report.ok = false; continue; }
    const { checks, allLocalOk } = makePostChecks(postsData, post);
    let urlCheck = null;
    if (!OPTS.noUrl) urlCheck = await checkRemoteUrls(post);
    const warnings = [];
    let canComment = null;
    if (graphRead && Array.isArray(graphRead.permissions)) {
      canComment = graphRead.permissions.includes('instagram_manage_comments:granted');
      if (!canComment) warnings.push('instagram_manage_comments 권한이 declined/미부여 — 첫 댓글 POST가 실패한다(수동 댓글 또는 재인증 필요)');
    }
    const ok = allLocalOk && (!urlCheck || urlCheck.allOk) && (OPTS.noGraph || (graphRead && graphRead.profile && graphRead.profile.ok));
    const item = {
      id, label: post.label, scheduledDate: post.scheduledDate, scheduledTime: post.scheduledTime,
      isAiGenerated: post.isAiGenerated, imageCount: post.images.length,
      captionLength: post.caption.length, firstCommentLength: post.firstComment.length,
      localChecks: checks, localOk: allLocalOk,
      urlCheck,
      graphProfileOk: !!(graphRead && graphRead.profile && graphRead.profile.ok),
      firstCommentApiPossible: canComment,
      warnings,
      plan: buildPlan(postsData, post),
      ok,
    };
    report.posts[id] = item;
    if (!ok) report.ok = false;
  }
  report.mutationsSent = 0;
  report.note = 'dry-run 은 Graph GET(프로필/권한/한도)과 공개 이미지 URL GET만 수행했다. POST/PUT 호출 0건.';
  const out = writeReport('dry-run', postId || 'all', report);
  return { code: report.ok ? 0 : 2, report, out };
}

// ---------------------------------------------------------------- state
function loadState(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return { version: 1, posts: {} }; }
}
function saveState(file, st) { writeJsonAtomic(file, st); }

// ---------------------------------------------------------------- transports
function realTransport(token) {
  const calls = [];
  const graphBase = JSON.parse(fs.readFileSync(POSTS_FILE, 'utf8')).account.graphBase;
  return {
    calls,
    async call(method, pathname, params) {
      calls.push({ method, path: pathname, paramKeys: Object.keys(params || {}) });
      const r = await requestJson({ method, url: graphBase + pathname, token, params });
      return r;
    },
  };
}

function simTransport(postsData, post) {
  const ig = postsData.account.igUserId;
  const calls = [];
  let childSeq = 0;
  let parentId = 'SIM_PARENT_1';
  let mediaId = 'SIM_MEDIA_1';
  let commentId = 'SIM_COMMENT_1';
  const children = [];
  const okr = (json) => ({ ok: true, status: 200, json });
  const fail = (m) => ({ ok: false, status: 400, json: { error: { code: 999, message: 'SIM ' + m } } });
  return {
    calls,
    async call(method, pathname, params) {
      calls.push({ method, path: pathname, params: Object.assign({}, params) });
      if (method === 'POST' && pathname === `/${ig}/media`) {
        if (params.is_carousel_item === 'true') {
          if ('is_ai_generated' in params) return fail('child got is_ai_generated');
          if (!/^https:\/\//.test(params.image_url || '')) return fail('bad image_url');
          childSeq++; const id = 'SIM_CHILD_' + childSeq; children.push(id);
          return okr({ id });
        }
        if (params.media_type === 'CAROUSEL') {
          const ids = String(params.children || '').split(',');
          if (ids.length !== post.images.length) return fail('children count ' + ids.length + ' != ' + post.images.length);
          if (ids.some(x => !children.includes(x))) return fail('unknown child id');
          if (post.isAiGenerated && params.is_ai_generated !== 'true') return fail('missing is_ai_generated on parent');
          if (!post.isAiGenerated && 'is_ai_generated' in params) return fail('unexpected is_ai_generated on non-AI post');
          if (params.caption !== post.caption) return fail('caption mismatch');
          return okr({ id: parentId });
        }
        return fail('unexpected POST media');
      }
      if (method === 'GET' && /^\/SIM_(CHILD|PARENT)_\d+$/.test(pathname)) {
        return okr({ id: pathname.slice(1), status_code: 'FINISHED' });
      }
      if (method === 'POST' && pathname === `/${ig}/media_publish`) {
        if (params.creation_id !== parentId) return fail('wrong creation_id');
        return okr({ id: mediaId });
      }
      if (method === 'POST' && pathname === `/${mediaId}/comments`) {
        if (!params.message) return fail('empty comment');
        return okr({ id: commentId });
      }
      if (method === 'GET' && pathname === `/${mediaId}`) {
        return okr({ id: mediaId, permalink: 'https://www.instagram.com/p/SIMULATED/', media_type: 'CAROUSEL_ALBUM', is_ai_generated: post.isAiGenerated, comment_count: 0 });
      }
      if (method === 'GET' && pathname === `/${mediaId}/comments`) {
        return okr({ data: [{ id: commentId, text: post.firstComment }] });
      }
      return fail('unexpected call ' + method + ' ' + pathname);
    },
  };
}

// ---------------------------------------------------------------- publish pipeline (shared live/sim)
async function runPipeline(post, transport, stateFile, opts) {
  const st = loadState(stateFile);
  const prev = st.posts[post.id] || null;
  const STOP = { ok: false, stopped: true };
  const set = (patch) => { st.posts[post.id] = Object.assign({}, st.posts[post.id] || {}, patch, { updatedAt: kstStamp() }); saveState(stateFile, st); return st.posts[post.id]; };

  let children = [];
  let parentId = null;
  let mediaId = null;

  if (prev && ['published', 'verified', 'published_comment_failed'].includes(prev.status)) {
    return { ok: true, skipped: true, reason: '이미 게시 완료로 기록됨 — 중복 발행하지 않음', state: prev };
  }
  if (prev && ['publish_requested', 'publish_uncertain'].includes(prev.status)) {
    return { ok: false, stopped: true, reason: '게시 요청 결과가 불확실한 상태(publish_requested) — 자동 재시도 금지. 인스타 계정에서 실제 게시 여부를 확인하세요.', state: prev };
  }

  const canResumeChildren = prev && prev.status === 'children_ready' && Array.isArray(prev.children) && prev.children.length === post.images.length;
  const canResumeParent = prev && prev.status === 'parent_ready' && prev.parentId;

  if (canResumeParent) {
    parentId = prev.parentId;
    children = prev.children || [];
  } else if (canResumeChildren) {
    children = prev.children.slice();
  } else {
    // 1) children
    children = [];
    set({ status: 'children_creating', scheduledDate: post.scheduledDate, children: [] });
    for (let i = 0; i < post.images.length; i++) {
      const r = await transport.call('POST', `/${post.accountId}/media`, { image_url: post.images[i].url, is_carousel_item: 'true' });
      if (!r.ok) { set({ status: 'children_failed', failedAt: i + 1, error: graphErrorString(graphErrorInfo(r)) }); return { ok: false, stopped: true, stage: 'children', index: i + 1, error: graphErrorInfo(r), state: st.posts[post.id] }; }
      const id = r.json && r.json.id;
      if (!id) { set({ status: 'children_failed', failedAt: i + 1, error: 'no container id' }); return { ok: false, stopped: true, stage: 'children', index: i + 1 }; }
      children.push(String(id));
      set({ children: children.slice() });
    }
    // poll children
    for (const cid of children) {
      let fin = false, last = null;
      for (let n = 0; n < 12; n++) {
        const s = await transport.call('GET', `/${cid}`, { fields: 'status_code' });
        last = s;
        const code = s.ok && s.json && s.json.status_code;
        if (code === 'FINISHED') { fin = true; break; }
        if (['ERROR', 'EXPIRED', 'PUBLISHED'].includes(code)) break;
        await sleep(opts.pollMs == null ? 1000 : opts.pollMs);
      }
      if (!fin) { set({ status: 'children_failed', error: 'child not FINISHED: ' + JSON.stringify(graphErrorInfo(last || {})) }); return { ok: false, stopped: true, stage: 'children_poll', state: st.posts[post.id] }; }
    }
    set({ status: 'children_ready', children: children.slice() });
  }

  // 2) parent container
  if (!parentId) {
    set({ status: 'parent_creating' });
    const p = { media_type: 'CAROUSEL', children: children.join(','), caption: post.caption };
    if (post.isAiGenerated) p.is_ai_generated = 'true';
    const r = await transport.call('POST', `/${post.accountId}/media`, p);
    if (!r.ok) { set({ status: 'parent_failed', error: graphErrorString(graphErrorInfo(r)) }); return { ok: false, stopped: true, stage: 'parent', error: graphErrorInfo(r), state: st.posts[post.id] }; }
    parentId = r.json && r.json.id;
    if (!parentId) { set({ status: 'parent_failed', error: 'no parent id' }); return { ok: false, stopped: true, stage: 'parent' }; }
    set({ status: 'parent_ready', parentId: String(parentId) });
  }

  // 3) poll parent
  let fin = false, last = null;
  for (let n = 0; n < 24; n++) {
    const s = await transport.call('GET', `/${parentId}`, { fields: 'status_code' });
    last = s;
    const code = s.ok && s.json && s.json.status_code;
    if (code === 'FINISHED') { fin = true; break; }
    if (['ERROR', 'EXPIRED', 'PUBLISHED'].includes(code)) break;
    await sleep(opts.pollMs == null ? 5000 : opts.pollMs);
  }
  if (!fin) { set({ status: 'parent_failed', error: 'parent not FINISHED: ' + JSON.stringify(graphErrorInfo(last || {})) }); return { ok: false, stopped: true, stage: 'parent_poll', state: st.posts[post.id] }; }

  // 4) publish (irreversible)
  if (!mediaId) {
    set({ status: 'publish_requested' });
    const r = await transport.call('POST', `/${post.accountId}/media_publish`, { creation_id: parentId });
    if (!r.ok || !r.json || !r.json.id) {
      set({ status: 'publish_uncertain', error: graphErrorString(graphErrorInfo(r)) });
      return { ok: false, stopped: true, stage: 'publish', uncertain: true, error: graphErrorInfo(r), state: st.posts[post.id] };
    }
    mediaId = String(r.json.id);
    set({ status: 'published', mediaId, permalink: null });
  }

  // 5) verify media
  let verify = null;
  const v = await transport.call('GET', `/${mediaId}`, { fields: 'id,permalink,media_type,is_ai_generated,comment_count,timestamp' });
  if (v.ok && v.json) verify = v.json;
  set({ permalink: verify ? verify.permalink : null, isAiGenerated: verify ? verify.is_ai_generated : undefined, verify: verify || null });

  // 6) first comment
  let comment = { ok: false };
  const cm = await transport.call('POST', `/${mediaId}/comments`, { message: post.firstComment });
  if (cm.ok && cm.json && cm.json.id) {
    comment = { ok: true, id: String(cm.json.id) };
    set({ commentId: comment.id, status: 'published' });
  } else {
    comment = { ok: false, error: graphErrorInfo(cm) };
    set({ commentError: graphErrorString(graphErrorInfo(cm)) });
  }
  // 7) re-read
  const v2 = await transport.call('GET', `/${mediaId}`, { fields: 'id,permalink,media_type,is_ai_generated,comment_count' });
  const verify2 = v2.ok ? v2.json : null;
  let comments = null;
  const cr = await transport.call('GET', `/${mediaId}/comments`, { fields: 'id,text,timestamp' });
  if (cr.ok && cr.json) comments = (cr.json.data || []).map(c => ({ id: c.id, text: String(c.text || '').slice(0, 200) }));

  const finalStatus = comment.ok ? 'verified' : 'published_comment_failed';
  set({ status: finalStatus, mediaId, commentId: comment.ok ? comment.id : null, verify: verify2 || verify, comments, comment });
  return {
    ok: true, stage: 'done', mediaId, parentId, children,
    permalink: (verify2 && verify2.permalink) || (verify && verify.permalink) || null,
    isAiGenerated: verify2 ? verify2.is_ai_generated : null,
    comment, verify: verify2, comments,
  };
}

// ---------------------------------------------------------------- simulate
async function simulate(postId) {
  const postsData = JSON.parse(fs.readFileSync(POSTS_FILE, 'utf8'));
  const post = attachAccount(postsData, postId);
  const { checks, allLocalOk } = makePostChecks(postsData, post);
  if (!allLocalOk) {
    const rep = { mode: 'simulate', ok: false, error: 'local checks failed', checks };
    return { code: 2, report: rep, out: writeReport('simulate', postId, rep) };
  }
  try { fs.unlinkSync(SIM_STATE_FILE); } catch (e) { /* first run */ }
  const transport = simTransport(postsData, post);
  const res = await runPipeline(post, transport, SIM_STATE_FILE, { pollMs: 0 });
  const rep = { mode: 'simulate', checkedAtKst: kstStamp(), post: postId, ok: !!(res.ok && res.stage === 'done'), result: res, callCount: transport.calls.length, calls: transport.calls.map(c => ({ method: c.method, path: c.path, paramKeys: Object.keys(c.params || {}) })), mutationCalls: transport.calls.filter(c => c.method !== 'GET').length };
  return { code: rep.ok ? 0 : 2, report: rep, out: writeReport('simulate', postId, rep) };
}

function attachAccount(postsData, postId) {
  const post = postsData.posts[postId];
  if (!post) throw new Error('unknown post: ' + postId);
  return Object.assign({ accountId: postsData.account.igUserId }, post);
}

// ---------------------------------------------------------------- live
async function live(postId) {
  const postsData = JSON.parse(fs.readFileSync(POSTS_FILE, 'utf8'));
  const post = attachAccount(postsData, postId);
  const rep = { mode: 'live', startedAtKst: kstStamp(), post: postId, ok: false };
  if (!OPTS.confirm) { rep.error = '--confirm YYYY-MM-DD 필요'; return { code: 2, report: rep }; }
  if (OPTS.confirm !== post.scheduledDate) { rep.error = `--confirm(${OPTS.confirm}) 가 예정일(${post.scheduledDate})과 다릅니다`; return { code: 2, report: rep }; }
  if (kstDate() !== post.scheduledDate) { rep.error = `오늘(KST ${kstDate()})은 예정일(${post.scheduledDate})이 아닙니다 — 미리 게시 금지`; return { code: 2, report: rep }; }
  if (!OPTS.forceTime && kstHour() < 19) { rep.error = `KST ${kstNow().toISOString().slice(11, 16)} — 게시 시각(19:00 이후) 전이라 거부`; return { code: 2, report: rep }; }

  const { checks, allLocalOk } = makePostChecks(postsData, post);
  rep.localChecks = checks;
  if (!allLocalOk) { rep.error = '로컬 체크 실패'; return { code: 2, report: rep }; }

  const urls = await checkRemoteUrls(post);
  rep.urlCheck = urls;
  if (!urls.allOk) { rep.error = '공개 이미지 URL 체크 실패'; return { code: 2, report: rep }; }

  let token;
  try { token = loadToken(); } catch (e) { rep.error = '토큰 복호화 실패: ' + String(e.message || e); return { code: 2, report: rep }; }

  // read-only preflight: account matches
  const prof = await requestJson({ method: 'GET', url: `${postsData.account.graphBase}/${postsData.account.igUserId}`, token: token.token, params: { fields: 'id,username' } });
  if (!prof.ok || !prof.json || String(prof.json.id) !== postsData.account.igUserId) {
    rep.error = '계정 확인 실패: ' + graphErrorString(graphErrorInfo(prof));
    return { code: 2, report: rep };
  }
  rep.account = { id: prof.json.id, username: prof.json.username };

  const transport = realTransport(token.token);
  const res = await runPipeline(post, transport, STATE_FILE, {});
  rep.result = res;
  rep.ok = !!(res.ok && (res.stage === 'done' || res.skipped === true));
  rep.callCount = transport.calls.length;
  rep.calls = transport.calls.map(c => ({ method: c.method, path: c.path }));
  if (res.permalink) rep.permalink = res.permalink;
  if (res.comment && res.comment.ok === false) rep.commentWarning = '첫 댓글 실패 — 인스타 앱/웹에서 수동으로 첫 댓글을 달아야 합니다';
  const out = writeReport('live', postId, rep);
  return { code: rep.ok ? 0 : 1, report: rep, out };
}

// ---------------------------------------------------------------- status / recent
function statusReport() {
  const st = loadState(STATE_FILE);
  return { mode: 'status', checkedAtKst: kstStamp(), stateFile: STATE_FILE, posts: st.posts || {} };
}
async function recentReport() {
  const postsData = JSON.parse(fs.readFileSync(POSTS_FILE, 'utf8'));
  const { token, accountId } = loadToken();
  const r = await requestJson({ method: 'GET', url: `${postsData.account.graphBase}/${accountId}/media`, token, params: { fields: 'id,permalink,media_type,caption,is_ai_generated,timestamp,comment_count', limit: '5' } });
  return { mode: 'recent', ok: r.ok, error: r.ok ? undefined : graphErrorInfo(r), items: r.ok ? (r.json.data || []).map(m => ({ id: m.id, permalink: m.permalink, media_type: m.media_type, is_ai_generated: m.is_ai_generated, timestamp: m.timestamp, comment_count: m.comment_count, captionHead: String(m.caption || '').slice(0, 40) })) : undefined };
}

// ---------------------------------------------------------------- selftest
function selftest() {
  const postsData = JSON.parse(fs.readFileSync(POSTS_FILE, 'utf8'));
  const res = [];
  const ok = (name, cond) => res.push({ name, ok: !!cond });
  // jpeg parser sanity on real file
  const first = postsData.posts.wed.images[0];
  const buf = fs.readFileSync(path.join(IMG_DIR, first.rel));
  const dim = jpegSize(buf);
  ok('jpeg 1080x1350 parsed', dim && dim.width === 1080 && dim.height === 1350);
  // validation passes on all three
  for (const id of ['wed', 'fri', 'mon']) {
    const c = makePostChecks(postsData, postsData.posts[id]);
    ok(`${id} valid`, c.allLocalOk);
  }
  // bad caption (has URL) rejected
  const bad1 = JSON.parse(JSON.stringify(postsData.posts.fri)); bad1.caption += '\nhttps://example.com';
  ok('caption URL rejected', !makePostChecks(postsData, bad1).allLocalOk);
  // long caption rejected
  const bad2 = JSON.parse(JSON.stringify(postsData.posts.fri)); bad2.caption = '가'.repeat(2201);
  ok('2201-char caption rejected', !makePostChecks(postsData, bad2).allLocalOk);
  // single image rejected
  const bad3 = JSON.parse(JSON.stringify(postsData.posts.fri)); bad3.images = bad3.images.slice(0, 1);
  ok('1-image carousel rejected', !makePostChecks(postsData, bad3).allLocalOk);
  // missing disclosure rejected
  const bad4 = JSON.parse(JSON.stringify(postsData.posts.wed)); bad4.caption = bad4.caption.replace(/^.*\n/, '');
  ok('missing disclosure rejected', !makePostChecks(postsData, bad4).allLocalOk);
  const pass = res.every(r => r.ok);
  return { mode: 'selftest', ok: pass, tests: res };
}

// ---------------------------------------------------------------- main
app.setPath('userData', PROFILE_DIR);
app.whenReady().then(async () => {
  let code = 0;
  try {
    if (OPTS.mode === 'selftest') {
      const rep = selftest();
      console.log(JSON.stringify(rep, null, 1));
      code = rep.ok ? 0 : 1;
    } else if (OPTS.mode === 'status') {
      const rep = statusReport();
      console.log(JSON.stringify(rep, null, 1));
    } else if (OPTS.mode === 'recent') {
      const rep = await recentReport();
      console.log(JSON.stringify(rep, null, 1));
    } else if (OPTS.mode === 'live') {
      if (!OPTS.post) throw new Error('--post wed|fri|mon 필요');
      const r = await live(OPTS.post);
      console.log('REPORT=' + r.out);
      console.log(JSON.stringify({ mode: 'live', ok: r.report.ok, error: r.report.error, permalink: r.report.permalink, result: r.report.result && { stage: r.report.result.stage, mediaId: r.report.result.mediaId, comment: r.report.result.comment, skipped: r.report.result.skipped, reason: r.report.result.reason } }, null, 1));
      code = r.code;
    } else if (OPTS.mode === 'simulate') {
      if (!OPTS.post) throw new Error('--post wed|fri|mon 필요');
      const r = await simulate(OPTS.post);
      console.log('REPORT=' + r.out);
      console.log(JSON.stringify({ mode: 'simulate', ok: r.report.ok, callCount: r.report.callCount, mutationCalls: r.report.mutationCalls, result: r.report.result && { stage: r.report.result.stage, mediaId: r.report.result.mediaId, permalink: r.report.result.permalink, comment: r.report.result.comment } }, null, 1));
      code = r.code;
    } else {
      const r = await dryRun(OPTS.post);
      console.log('REPORT=' + r.out);
      const brief = {};
      for (const [k, v] of Object.entries(r.report.posts)) brief[k] = { ok: v.ok, localOk: v.localOk, urlAllOk: v.urlCheck ? v.urlCheck.allOk : null, graphProfileOk: v.graphProfileOk, firstCommentApiPossible: v.firstCommentApiPossible, warnings: v.warnings, failedChecks: (v.localChecks || []).filter(c => !c.ok).map(c => c.name + ': ' + c.detail) };
      console.log(JSON.stringify({ mode: 'dry-run', ok: r.report.ok, mutationsSent: r.report.mutationsSent, graphRead: r.report.graphRead ? { profile: r.report.graphRead.profile, permissions: r.report.graphRead.permissions, limit: r.report.graphRead.publishingLimit } : null, posts: brief }, null, 1));
      code = r.code;
    }
  } catch (e) {
    console.error('FATAL ' + (e && e.stack ? e.stack : e));
    code = 1;
  }
  app.exit(code);
});

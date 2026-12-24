// node --test tests/drive-auth.cjs (Node 22+). All Google traffic and credentials are mocked.
const test = require('node:test');
const assert = require('node:assert/strict');
const { existsSync, readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const vm = require('node:vm');

const base = resolve(__dirname, '..');
const file = resolve(base, existsSync(resolve(base, 'dist/js/gdrive.js')) ? 'dist/js/gdrive.js' : 'js/gdrive.js');
const source = readFileSync(file, 'utf8').replace(/^export /gm, '');
const script = new vm.Script(source + '\nGDrive;', { filename: file });
const clientId = '123456789012-test123abc.apps.googleusercontent.com';
const user = { sub: '123456789', email: 'test@example.invalid', name: 'Test' };

function storage() {
  const data = new Map();
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: key => data.delete(key)
  };
}

function fixture(t) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 0, 1) });
  const requests = [], popups = [], localStorage = storage(), sessionStorage = storage();
  const api = {
    popups, requests, localStorage, sessionStorage,
    tick: ms => t.mock.timers.tick(ms),
    respond: (config, token) => config.callback({ access_token: token, expires_in: 3600, scope: config.scope }),
    profile: () => Response.json({user: {emailAddress:user.email, displayName:user.name}}),
    files: () => Response.json({ files: [{ id: 'Drive_123-abc', name: 'Bài tập.mindflow' }] })
  };
  const google = { accounts: { oauth2: {
    initTokenClient(config) {
      return {
        requestAccessToken(options) {
          popups.push({ ...config, ...options });
          api.respond(config, 'mock-' + popups.length);
        }
      };
    }
  } } };
  api.google = google;
  const location = new URL('https://mindflow.example.invalid/');
  const context = {
    Date, setTimeout, clearTimeout, URL, URLSearchParams, Response, Headers, TextEncoder, TextDecoder, queueMicrotask,
    localStorage, sessionStorage, google, location, window: { google, location },
    async fetch(url, options = {}) {
      const target = new URL(url);
      assert.equal(target.origin, 'https://www.googleapis.com');
      const headers = new Headers(options.headers);
      const request = {
        url: target, headers, auth: headers.get('authorization'), method: options.method || 'GET', body: options.body
      };
      requests.push(request);
      return /\/(userinfo|about)$/.test(target.pathname) ? api.profile(request) : api.files(request);
    }
  };
  const GDrive = script.runInNewContext(context);
  api.drive = new GDrive();
  api.reload = builtIn => new GDrive(builtIn);
  return api;
}

async function login({ drive }) {
  drive.setClientId(clientId);
  await drive.authorize();
  assert.ok(drive.isConnected());
}

test('invalid or missing OAuth Client ID never launches GIS or overwrites a working Client ID', async t => {
  const { drive, popups, requests, localStorage } = fixture(t);
  await assert.rejects(drive.authorize());
  drive.setClientId('  "' + clientId + '"  ');
  assert.equal(drive.clientId, clientId);
  for (const id of ['', '   ', '1234567890', 'GOCSPX-example', 'https://drive.google.com/open?id=test', clientId + '.invalid']) {
    assert.throws(() => drive.setClientId(id), undefined, id);
    assert.equal(localStorage.getItem('mindflow_gdrive_client_id'), clientId);
  }
  assert.equal(popups.length, 0);
  assert.equal(requests.length, 0);
});

test('GIS token expires on the supplied clock; next user action renews with saved identity', async t => {
  const api = fixture(t);
  const { drive, popups, tick, localStorage } = api;
  await login(api);
  assert.equal(popups[0].client_id, clientId);
  tick(30 * 60_000);
  assert.equal(await drive.ensureToken(), 'mock-1');
  tick(31 * 60_000);
  assert.equal(drive.isConnected(), false);
  assert.equal(popups.length, 1, 'no automatic popup');
  const renewed = await Promise.all([drive.ensureToken(), drive.ensureToken()]);
  assert.deepEqual(renewed, ['mock-2', 'mock-2']);
  assert.equal(popups.length, 2, 'concurrent user actions share a single renewal');
  assert.equal(popups[1].prompt, '');
  assert.ok([user.email, user.sub].includes(popups[1].login_hint || popups[1].hint));
  assert.equal((await drive.listFiles())[0].id, 'Drive_123-abc');
  assert.equal(api.requests.at(-1).auth, 'Bearer mock-2');
  assert.equal(localStorage.getItem('mindflow_gdrive_token'), null);
});

test('short GIS lifetimes survive page reload without resetting the expiry time', async t => {
  const api = fixture(t);
  api.respond = (config, token) => config.callback({ access_token: token, expires_in: 120, scope: config.scope });
  await login(api);
  api.tick(61_000);
  const drive = api.reload();
  api.tick(60_000);
  assert.equal(drive.isConnected(), false);
  assert.equal(api.popups.length, 1);
});

test('manual Drive-only token uses Drive about, expires without a popup and can be replaced', async t => {
  const api = fixture(t);
  api.profile = req => req.url.pathname.endsWith('/about')
    ? Response.json({ user: { emailAddress: user.email, displayName: user.name } })
    : Response.json({}, { status: 403 });
  const { drive, localStorage, popups } = api;
  await drive.setToken('temporary');
  assert.equal(drive.user.email, user.email);
  api.tick(61 * 60_000);
  assert.equal(drive.isConnected(), false);
  await assert.rejects(drive.listFiles());
  assert.equal(popups.length, 0);
  await drive.setToken('replacement');
  await drive.listFiles();
  assert.equal(api.requests.at(-1).auth, 'Bearer replacement');
  assert.equal(localStorage.getItem('mindflow_gdrive_token'), null);
});

test('a rejected token stops a PATCH; explicit reconnection and retry use the original Drive ID', async t => {
  const api = fixture(t);
  const { drive, popups } = api;
  await login(api);
  const writes = [];
  api.files = req => {
    writes.push([req.method, req.url.pathname, req.auth]);
    return writes.length === 1
      ? Response.json({ error: { message: 'Invalid Credentials' } }, { status: 401 })
      : Response.json({ id: 'Drive_123-abc' });
  };
  drive.setMapLink('local', { fileId: 'Drive_123-abc' });
  const save = () => drive.saveLinkedMap('local', 'Bài tập', '{"revision":2}', {});
  await assert.rejects(save(), { code: 'DRIVE_RECONNECT' });
  assert.equal(drive.isConnected(), false);
  assert.equal(drive.getMapLink('local').fileId, 'Drive_123-abc');
  assert.equal(popups.length, 1);
  await drive.ensureToken();
  await save();
  assert.deepEqual(writes, [
    ['PATCH', '/upload/drive/v3/files/Drive_123-abc', 'Bearer mock-1'],
    ['PATCH', '/upload/drive/v3/files/Drive_123-abc', 'Bearer mock-2']
  ]);
});

test('a permission denial does not invalidate authentication or retry the request', async t => {
  const api = fixture(t);
  await login(api);
  api.files = () => Response.json({ error: { message: 'Insufficient permissions' } }, { status: 403 });
  const before = api.requests.length;
  await assert.rejects(api.drive.getFileMeta('Drive_123-abc'));
  assert.equal(api.requests.length, before + 1);
  assert.equal(api.drive.isConnected(), true);
  assert.equal(api.popups.length, 1);
});

test('Drive IDs are distinguished from OAuth IDs and URLs before sending any file request', async t => {
  const api = fixture(t);
  await login(api);
  const { drive, requests } = api;
  const before = requests.length;
  for (const id of [' ', '../foo', clientId, 'https://drive.google.com/file/d/Drive_123-abc/view', 'bad?alt=media']) {
    await assert.rejects(drive.loadFile(id), undefined, id);
    await assert.rejects(drive.getFileMeta(id), undefined, id);
    await assert.rejects(drive.downloadFileText(id), undefined, id);
    await assert.rejects(drive.saveFile('Draft', '{}', id), undefined, id);
  }
  assert.equal(requests.length, before);
  api.files = () => Response.json({ name: 'Bài tập', tree: { id: 'root' } });
  assert.equal((await drive.loadFile('Drive_123-abc')).tree.id, 'root');
  await drive.getFileMeta('Drive_123-abc', 'key-123');
  assert.equal(requests.at(-1).headers.get('X-Goog-Drive-Resource-Keys'), 'Drive_123-abc/key-123');
});

test('cancelled or blocked popups settle promptly and let the user retry', async t => {
  const api = fixture(t);
  const { drive } = api;
  drive.setClientId(clientId);
  const success = api.respond;
  for (const type of ['popup_failed_to_open', 'popup_closed']) {
    let cancel;
    api.respond = config => { cancel = config.error_callback; };
    const pending = drive.authorize();
    assert.equal(typeof cancel, 'function');
    cancel({ type });
    await assert.rejects(pending, { code: type });
    assert.equal(drive.isConnected(), false);
  }
  api.respond = success;
  await drive.authorize();
  assert.equal(drive.isConnected(), true);
  assert.equal(api.popups.length, 3);
});

test('disconnect while GIS is open invalidates the late callback', async t => {
  const api = fixture(t);
  const { drive } = api;
  drive.setClientId(clientId);
  let complete;
  const success = api.respond;
  api.respond = (config, token) => { complete = () => success(config, token); };
  const pending = drive.authorize();
  drive.disconnect();
  complete();
  await assert.rejects(pending);
  assert.equal(drive.isConnected(), false);
  assert.equal(api.requests.length, 0);
});

test('invalid manual credentials leave no saved token and no active session', async t => {
  const api = fixture(t);
  const { drive, popups, localStorage, sessionStorage } = api;
  api.profile = () => Response.json({}, { status: 401 });
  await assert.rejects(drive.setToken('expired'));
  assert.equal(drive.isConnected(), false);
  assert.equal(localStorage.getItem('mindflow_gdrive_token'), null);
  assert.equal(sessionStorage.getItem('mindflow_gdrive_token'), null);
  assert.equal(popups.length, 0);
});

test('a late 401 from an old request does not invalidate the newly authorized account', async t => {
  const api = fixture(t);
  await login(api);
  let reply;
  api.files = () => new Promise(resolve => { reply = resolve; });
  const pending = api.drive.listFiles();
  await new Promise(setImmediate);
  api.drive.disconnect();
  await login(api);
  reply(Response.json({}, { status: 401 }));
  await assert.rejects(pending);
  assert.equal(api.drive.isConnected(), true);
  assert.equal(api.drive.token, 'mock-2');
});

for (const sameAccount of [true, false]) {
  test('paused autosave ' + (sameAccount ? 'resumes with the latest revision' : 'does not follow a different account'), async t => {
    const api = fixture(t);
    const { tick, drive, popups } = api;
    await login(api);
    const writes = [];
    api.files = req => {
      writes.push(req);
      return Response.json({ id: 'Drive_123-abc' });
    };
    drive.setMapLink('local', { fileId: 'Drive_123-abc' });
    drive.setAutoSaveMinutes(5);
    tick(58 * 60_000);
    drive.queueAutoSave('local', 'First', () => ({ revision: 1 }));
    tick(6 * 60_000);
    drive.queueAutoSave('local', 'Latest', () => ({ revision: 2 }));
    assert.equal(writes.length, 0);
    assert.equal(popups.length, 1);
    if (!sameAccount) api.profile = () => Response.json({ user: { emailAddress: 'other@example.invalid' } });
    await drive.ensureToken();
    tick(1);
    await new Promise(setImmediate);
    assert.equal(writes.length, sameAccount ? 1 : 0);
    if (sameAccount) {
      assert.equal(writes[0].method, 'PATCH');
      assert.equal(writes[0].url.pathname, '/upload/drive/v3/files/Drive_123-abc');
      assert.equal(writes[0].auth, 'Bearer mock-2');
      assert.match(writes[0].body, /"revision":2/);
    }
  });
}

test('an unfinished thumbnail cannot send the previous account’s map under new credentials', async t => {
  const api = fixture(t);
  await login(api);
  const { drive, requests } = api;
  drive.setMapLink('local', { fileId: 'Drive_123-abc' });
  let ready;
  const thumbnail = new Promise(resolve => { ready = resolve; });
  const pending = drive.saveLinkedMap('local', 'Draft', '{}', thumbnail);
  await new Promise(setImmediate);
  drive.disconnect();
  api.profile = () => Response.json({ user: { emailAddress: 'other@example.invalid' } });
  await drive.authorize();
  ready({});
  await assert.rejects(pending, { code: 'DRIVE_CHANGED' });
  assert.equal(requests.filter(req => req.method !== 'GET').length, 0);
});

test('incomplete GIS grants cannot appear connected or initiate Drive requests', async t => {
  const api = fixture(t);
  api.drive.setClientId(clientId);
  for (const [response, code] of [
    [{ error: 'access_denied' }, 'access_denied'],
    [{ scope: 'https://www.googleapis.com/auth/drive.file' }, 'invalid_token'],
    [{ access_token: 'mock', scope: 'openid email' }, 'insufficient_scope'],
    [{ access_token: 'mock', scope: 'https://www.googleapis.com/auth/drive.file' }, 'insufficient_scope']
  ]) {
    api.respond = config => config.callback(response);
    await assert.rejects(api.drive.authorize(), { code });
    assert.equal(api.drive.isConnected(), false);
  }
  assert.equal(api.requests.length, 0);
});

test('bad persisted client ID and missing GIS SDK report distinct recoverable errors', async t => {
  const api = fixture(t);
  api.localStorage.setItem('mindflow_gdrive_client_id', 'https://drive.google.com/open?id=test');
  const drive = api.reload();
  assert.equal(drive.hasClientId(), false);
  await assert.rejects(drive.authorize(), { code: 'DRIVE_CLIENT_ID' });
  drive.setClientId(clientId);
  const { oauth2 } = api.google.accounts;
  delete api.google.accounts.oauth2;
  await assert.rejects(drive.authorize(), { code: 'DRIVE_GIS' });
  assert.equal(api.requests.length, 0);
  api.google.accounts.oauth2 = oauth2;
  await drive.authorize();
  assert.equal(drive.isConnected(), true);
});

test('Drive search hints are UTF-8 strings and an inaccessible link never creates another file', async t => {
  const api = fixture(t);
  await login(api);
  const { drive, requests } = api;
  drive.setMapLink('m', {fileId: 'abc_123'});
  api.files = () => Response.json({}, {status:404});
  const before = requests.length;
  const text = 'Mạch điện⚡'.repeat(20000);
  await assert.rejects(drive.saveLinkedMap('m','Map','{}',{indexableText:text}), {code:'DRIVE_MISSING_FILE'});
  assert.equal(requests.length, before + 1);
  assert.equal(requests.at(-1).method, 'PATCH');
  assert.equal(drive.getMapLink('m').fileId, 'abc_123');
  const metadata = JSON.parse(requests.at(-1).body.split('\r\n\r\n')[1].split('\r\n--')[0]);
  const hint = metadata.contentHints.indexableText;
  assert.equal(typeof hint, 'string');
  assert.ok(text.startsWith(hint));
  assert.ok(Buffer.byteLength(hint) <= 128000 && Buffer.byteLength(hint) > 127996);
});

test('a saved expiry from the desktop version is not extended on migration', t => {
  const api = fixture(t);
  api.localStorage.setItem('mindflow_gdrive_token', 'legacy');
  api.localStorage.setItem('mindflow_gdrive_expires_at', String(Date.now() + 3000));
  const drive = api.reload();
  assert.ok(drive.isConnected());
  assert.equal(api.localStorage.getItem('mindflow_gdrive_expires_at'), null);
  api.tick(4000);
  assert.equal(drive.isConnected(), false);
  assert.equal(drive.needsReconnect, true);
});

test('a disabled Drive API is told apart from a missing permission', async t => {
  const api = fixture(t);
  const { drive } = api;
  drive.setClientId(clientId);
  for (const [error, code] of [
    [{ code: 403, errors: [{ reason: 'accessNotConfigured' }] }, 'DRIVE_API_DISABLED'],
    [{ code: 403, details: [{ reason: 'SERVICE_DISABLED' }] }, 'DRIVE_API_DISABLED'],
    [{ code: 403, errors: [{ reason: 'insufficientPermissions' }] }, 'insufficient_scope']
  ]) {
    api.profile = () => Response.json({ error }, { status: 403 });
    await assert.rejects(drive.authorize(), { code });
    assert.equal(drive.isConnected(), false);
  }
  assert.equal(drive.apiPageUrl(), 'https://console.cloud.google.com/apis/library/drive.googleapis.com?project=123456789012');
});

test('a slow first sign-in still connects, and a later click replaces a lost popup', async t => {
  const api = fixture(t);
  const { drive } = api;
  drive.setClientId(clientId);
  const success = api.respond;
  let complete;
  api.respond = (config, token) => { complete = () => success(config, token); };
  const slow = drive.authorize();
  api.tick(5 * 60_000);
  complete();
  await slow;
  assert.equal(drive.isConnected(), true);

  drive.disconnect();
  const lost = assert.rejects(drive.authorize(), { code: 'popup_closed' });
  api.tick(3 * 60_000);
  api.respond = success;
  await drive.authorize();
  await lost;
  assert.equal(drive.isConnected(), true);
});

test('a built-in Client ID replaces an older one saved in the browser', t => {
  const api = fixture(t);
  api.drive.setClientId(clientId);
  const builtIn = '999-builtin.apps.googleusercontent.com';
  const drive = api.reload(builtIn);
  assert.equal(drive.clientId, builtIn);
  drive.setClientId(clientId);
  assert.equal(drive.clientId, builtIn);
});

test('a save stops when the Drive file changed elsewhere, unless told to overwrite', async t => {
  const api = fixture(t);
  await login(api);
  const { drive } = api;
  let remote = 'v1', next = 'v2';
  const writes = [];
  api.files = req => {
    if (req.method === 'GET') return Response.json({ id: 'f', md5Checksum: remote });
    writes.push(req);
    remote = next;
    return Response.json({ id: 'f', md5Checksum: remote });
  };
  drive.setMapLink('m', { fileId: 'f', md5: 'v1', edited: true });
  await drive.saveLinkedMap('m', 'Map', '{}', {});
  assert.equal(drive.getMapLink('m').md5, 'v2');
  assert.equal(drive.getMapLink('m').edited, undefined);

  remote = 'other-computer';
  drive.markEdited('m');
  await assert.rejects(drive.saveLinkedMap('m', 'Map', '{}', {}), { code: 'DRIVE_CONFLICT' });
  assert.equal(writes.length, 1);
  assert.equal(drive.getMapLink('m').edited, true);

  next = 'v3';
  const saving = drive.saveLinkedMap('m', 'Map', '{}', {}, true);
  drive.markEdited('m');
  await saving;
  assert.equal(drive.getMapLink('m').md5, 'v3');
  assert.equal(drive.getMapLink('m').edited, true, 'an edit made during the upload is still unsaved');
});

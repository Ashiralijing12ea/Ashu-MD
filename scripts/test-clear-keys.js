// scripts/test-clear-keys.js — v19 .clear root-cause fix ke offline tests.
// Chalao: node scripts/test-clear-keys.js
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const ak = require('../lib/auth-keys-persist');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ashu-clear-'));
const keyName = 'app-state-sync-key-AAAA1111.json';
const verName = 'app-state-sync-version-regular_high.json';
fs.writeFileSync(path.join(dir, keyName), JSON.stringify({ keyData: 'x' }));
fs.writeFileSync(path.join(dir, verName), JSON.stringify({ version: 3 }));
fs.writeFileSync(path.join(dir, 'session-123.json'), JSON.stringify({ big: true })); // persist NAHI hona chahiye
fs.writeFileSync(path.join(dir, 'creds.json'), JSON.stringify({ registered: true }));
fs.writeFileSync(path.join(dir, 'app-state-sync-key-BAD.json'), 'not json{');

// collect: sirf app-state/pre-key, corrupt skip, encoded naam mein dot nahi
const map = ak.collectKeyFiles(dir);
assert.strictEqual(Object.keys(map).length, 2, 'collect count');
assert.ok(Object.keys(map).every(k => !k.includes('.')), 'encoded names dot-free');
assert.ok(map[ak.encodeName(keyName)], 'key collected');

// restore: missing file wapas, valid local overwrite NAHI
const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'ashu-clear2-'));
fs.writeFileSync(path.join(dir2, keyName), JSON.stringify({ keyData: 'LOCAL-NEWER' }));
const restored = ak.restoreMissingKeyFiles(dir2, map);
assert.strictEqual(restored, 1, 'sirf missing version file restore');
assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir2, keyName), 'utf8')).keyData, 'LOCAL-NEWER', 'local key overwrite nahi hui');
assert.ok(fs.existsSync(path.join(dir2, verName)), 'version file restore hui');

// path traversal / ghalat naam reject
assert.strictEqual(ak.restoreMissingKeyFiles(dir2, { '..__dot____dot__/evil': '{}', 'creds': '{}' }), 0, 'traversal reject');
assert.strictEqual(ak.isPersistableKeyFile('../app-state-sync-key-x.json'), false);

// v20: asal myAppStateKeyId base64 hota hai (+/= ke saath) aur version copy
// .1 suffix wali — dono persist + restore honi chahiyein (purana regex inhein
// chhod deta tha, yahi live C2 ki jad thi)
const b64Name = 'app-state-sync-key-Ab3+xy/Zz==.json'.replace('/', '__'); // fixFileName: / -> __
const b64VerName = 'app-state-sync-key-Ab3+xy__Zz==.1.json';
assert.strictEqual(ak.isPersistableKeyFile(b64Name), true, 'base64 +/= key file persistable');
assert.strictEqual(ak.isPersistableKeyFile(b64VerName), true, 'version copy persistable');
assert.strictEqual(ak.decodeName(ak.encodeName(b64Name)), b64Name, 'encode/decode roundtrip +/=');
assert.strictEqual(ak.decodeName(ak.encodeName(b64VerName)), b64VerName, 'encode/decode roundtrip .1');
const dir3 = fs.mkdtempSync(path.join(os.tmpdir(), 'ashu-clear3-'));
fs.writeFileSync(path.join(dir3, b64Name), JSON.stringify({ keyData: 'K' }));
fs.writeFileSync(path.join(dir3, b64VerName), JSON.stringify({ keyData: 'K0' }));
const map3 = ak.collectKeyFiles(dir3);
assert.strictEqual(Object.keys(map3).length, 2, 'base64 key files collected');
assert.ok(Object.keys(map3).every(k => !/[.+=]/.test(k)), 'encoded naam Mongo-safe');
const dir4 = fs.mkdtempSync(path.join(os.tmpdir(), 'ashu-clear4-'));
assert.strictEqual(ak.restoreMissingKeyFiles(dir4, map3), 2, 'base64 key files restored');
assert.ok(fs.existsSync(path.join(dir4, b64Name)) && fs.existsSync(path.join(dir4, b64VerName)), 'asal naam par restore');

// .clear handler mein one-by-one fallback nahi hona chahiye
const handler = fs.readFileSync(path.join(__dirname, '..', 'plugins', 'zzzz-ashu-final.js'), 'utf8');
const clearPart = handler.slice(handler.indexOf("pattern: 'clear'"));
assert.ok(!/fallback deleted|ownKeys/.test(clearPart), 'one-by-one delete fallback khatam');
assert.ok(/clear: true, lastMessages/.test(clearPart), 'clearChat patch primary hai');
assert.ok(/appStateSyncKeyRequest/.test(handler), 'phone se asal key request (APP_STATE_SYNC_KEY_REQUEST) hai');
assert.ok(/stage=/.test(handler), 'masked stage logging hai');

console.log('test-clear-keys: ALL PASS');

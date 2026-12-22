// scripts/test-pairing-fixes.js — offline checks for the pairing + auto-follow fixes.
// No WhatsApp connection, no network: sirf ye check karta hai ke
//   1) socket identity fresh pairing par Android hai (view-once ke liye),
//      purani paired session apni identity par rehti hai,
//   2) patch-baileys ke saare groups maujood hain,
//   3) agar node_modules mein Baileys installed hai to patches us par
//      asal mein lagte hain aur dobara chalane par idempotent hain.
// Chalao: npm run test:pairing
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.join(__dirname, '..');

// 1) Identity: fresh = Android (view-once), legacy paired = Ubuntu (session salamat)
const { selectSocketIdentity, ANDROID_BROWSER } = require(path.join(root, 'lib', 'socket-identity'));
assert.deepStrictEqual(selectSocketIdentity(null).browser, ANDROID_BROWSER, 'fresh pairing Android honi chahiye');
assert.strictEqual(selectSocketIdentity({ registered: true, me: { id: '1@s.whatsapp.net' } }).identity, 'ubuntu', 'legacy paired session switch nahi honi chahiye');
assert.strictEqual(selectSocketIdentity({ registered: true, me: { id: '1@s.whatsapp.net' }, ashuIdentity: 'android' }).identity, 'android', 'android stamp wali session Android hi rahe');

// 2) Patch groups
const patch = require(path.join(root, 'scripts', 'patch-baileys'));
const ids = patch.GROUPS.map(g => g.id);
for (const id of ['ack-me', 'linkcode-guard', 'companion-refresh', 'pair-nonce', 'pair-await-hello', 'pair-hello-android', 'pair-ua-android', 'mex-argo']) {
    assert.ok(ids.includes(id), `patch group missing: ${id}`);
}

for (const id of ['pair-spoof-id', 'pair-display']) {
    assert.ok(!ids.includes(id), `deviant patch group wapas aa gaya: ${id} (v6 mein hataya tha)`);
}

// 3) Installed Baileys par asal patch + idempotency (agar installed hai)
const baileysRoot = path.join(root, 'node_modules', '@whiskeysockets', 'baileys');
if (fs.existsSync(path.join(baileysRoot, 'package.json'))) {
    const first = patch.run({ root: baileysRoot, quiet: true });
    assert.deepStrictEqual(first.failed, [], `patch fail hue: ${first.failed.join(', ')}`);
    const second = patch.run({ root: baileysRoot, quiet: true });
    assert.deepStrictEqual(second.failed, [], `doosri dafa patch fail hue: ${second.failed.join(', ')}`);
    assert.deepStrictEqual(second.applied, [], 'patch idempotent hona chahiye (doosri dafa kuch naya na lage)');
    const socketJs = fs.readFileSync(path.join(baileysRoot, 'lib', 'Socket', 'socket.js'), 'utf8');
    assert.ok(socketJs.includes('ashu-patch:pair-await-hello') || socketJs.includes('sendCompanionHello'), 'companion_hello await nahi mila (patch ya native 7.3)');
    const helloJs = fs.readFileSync(path.join(baileysRoot, 'lib', 'Utils', 'companion-reg-client-utils.js'), 'utf8');
    assert.ok(helloJs.includes('ashu-patch:pair-hello-android'), 'pair-hello-android marker nahi mila');
    assert.ok(helloJs.includes('(Android)`'), 'canonical Chrome (Android) display nahi mila');
    const uaJs = fs.readFileSync(path.join(baileysRoot, 'lib', 'Utils', 'validate-connection.js'), 'utf8');
    assert.ok(uaJs.includes('ashu-patch:pair-ua-android'), 'pair-ua-android marker nahi mila');
    const mexJs = fs.readFileSync(path.join(baileysRoot, 'lib', 'Socket', 'mex.js'), 'utf8');
    assert.ok(mexJs.includes('ashu-patch:mex-argo'), 'mex-argo marker nahi mila');
    console.log('installed Baileys par patches OK + idempotent');
} else {
    console.log('node_modules nahi hai — installed-Baileys check skip (npm install ke baad chalega)');
}

console.log('pairing fixes: saare offline checks pass ✅');

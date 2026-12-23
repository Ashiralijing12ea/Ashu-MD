// scripts/test-pair-state.js — v30 already-connected bug ke offline checks.
// Koi WhatsApp connection nahi: sirf lib/pair-state.js ke pure faisle.
'use strict';
const path = require('path');
const assert = require('assert');
const { socketRegistered, socketIsConnected, decidePairReset } =
    require(path.join(__dirname, '..', 'lib', 'pair-state'));

// 1) Aadhi pairing: code manga gaya, creds.me set hai (socket.user maujood),
//    lekin registered nahi — connected NAHI ginna chahiye (asal bug yehi tha).
const halfPaired = {
    user: { id: '923001234567@s.whatsapp.net', name: '~' },
    authState: { creds: { registered: false, me: { id: '923001234567@s.whatsapp.net', name: '~' } } },
    __open: true
};
assert.strictEqual(socketRegistered(halfPaired), false);
assert.strictEqual(socketIsConnected(halfPaired), false, 'aadhi pairing connected nahi honi chahiye');

// 2) Asal connected: registered + user + connection open.
const connected = {
    user: { id: '923001234567@s.whatsapp.net' },
    authState: { creds: { registered: true, me: { id: '923001234567@s.whatsapp.net' } } },
    __open: true
};
assert.strictEqual(socketIsConnected(connected), true, 'registered+open connected hona chahiye');

// 3) Registered lekin connection band/handshake mein — online nahi.
assert.strictEqual(socketIsConnected({ ...connected, __open: false }), false);
assert.strictEqual(socketIsConnected({ ...connected, __open: undefined }), false, '__open flag na ho to connected mat mano');

// 4) Socket hi nahi / khaali.
assert.strictEqual(socketIsConnected(null), false);
assert.strictEqual(socketIsConnected(undefined), false);
assert.strictEqual(socketIsConnected({}), false);
assert.strictEqual(socketRegistered(null), false);

// 5) Pair-reset: sirf unregistered/stale saaf ho; registered kahin bhi ho to mana.
assert.strictEqual(decidePairReset({ socketRegistered: false, localRegistered: false, mongoRegistered: false }), 'reset');
assert.strictEqual(decidePairReset({}), 'reset');
assert.strictEqual(decidePairReset({ socketRegistered: true }), 'registered', 'live registered session public reset se nahi urni chahiye');
assert.strictEqual(decidePairReset({ localRegistered: true }), 'registered');
assert.strictEqual(decidePairReset({ mongoRegistered: true }), 'registered');

console.log('pair-state: saare offline checks pass ✅');

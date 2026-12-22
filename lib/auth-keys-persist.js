// lib/auth-keys-persist.js — app-state sync key files ko MongoDB mein persist
// karne ke helpers (v19 .clear root-cause fix).
//
// Masla: MongoDB mein sirf creds.json save/restore hota tha, baqi key files
// (app-state-sync-key-*.json waghera) sirf local session folder mein rehti
// theen. Redeploy par folder gayab -> creds wapas aa jate, magar
// myAppStateKeyId ki key file nahi -> clearChat app-state patch 409
// "not synchronized" par gir jata tha aur .clear one-by-one delete par
// chala jata tha.
//
// Yahan sirf wohi key files persist hoti hain jo app-state sync ke liye
// lazmi hain (app-state-sync-key, app-state-sync-version) + pre-key
// (chhoti, pairing ke baad kaam aati hain). Signal session/sender-key
// files bohat zyada hoti hain aur khud dobara ban jati hain — woh nahi.
'use strict';

const fs = require('fs');
const path = require('path');

// v20 BUG FIX: myAppStateKeyId base64 hota hai — us mein '+' aur '=' aam
// hain, aur Baileys key file ka naam usi id se banata hai
// (app-state-sync-key-<base64>.json, version copies .1/.2). Purana regex
// '+'/'=' wali key file ko persist hi nahi karta tha, magar version file
// (regular_high) persist ho jati thi — redeploy par state hai, key nahi,
// sync har dafa missing-key par girta tha aur .clear C2 deta tha.
const PERSIST_RE = /^(app-state-sync-key|app-state-sync-version|pre-key)-[A-Za-z0-9_+=\.-]+\.json$/;

const isPersistableKeyFile = (name) =>
    typeof name === 'string' && PERSIST_RE.test(name) && !name.includes('..') && !name.includes('/') && !name.includes('\\');

// MongoDB object keys mein '.' nahi chal sakta (dot notation) — encode karo.
// '+'/'=' bhi encode karo taake Mongo dot-path mein koi masla na ho.
const encodeName = (name) => String(name).replace(/\.json$/, '')
    .replace(/\./g, '__dot__').replace(/\+/g, '__plus__').replace(/=/g, '__eq__');
const decodeName = (key) => String(key)
    .replace(/__eq__/g, '=').replace(/__plus__/g, '+').replace(/__dot__/g, '.') + '.json';

// Session folder se persistable key files parho -> { encodedName: contentText }
function collectKeyFiles(dir) {
    const out = {};
    let names = [];
    try { names = fs.readdirSync(dir); } catch (_) { return out; }
    for (const name of names) {
        if (!isPersistableKeyFile(name)) continue;
        try {
            const text = fs.readFileSync(path.join(dir, name), 'utf8');
            JSON.parse(text); // corrupt file persist nahi karni
            out[encodeName(name)] = text;
        } catch (_) {}
    }
    return out;
}

// Mongo se aayi key files sirf wahan likho jahan local file missing/corrupt
// hai — valid local key ko purani Mongo copy se kabhi overwrite nahi karna.
function restoreMissingKeyFiles(dir, map) {
    let restored = 0;
    if (!map || typeof map !== 'object') return restored;
    try { fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
    for (const [key, text] of Object.entries(map)) {
        const name = decodeName(key);
        if (!isPersistableKeyFile(name) || typeof text !== 'string' || !text) continue;
        try { JSON.parse(text); } catch (_) { continue; }
        const full = path.join(dir, name);
        let localOk = false;
        try { JSON.parse(fs.readFileSync(full, 'utf8')); localOk = true; } catch (_) {}
        if (localOk) continue;
        try {
            const tmp = full + '.tmp-restore';
            fs.writeFileSync(tmp, text);
            fs.renameSync(tmp, full);
            restored++;
        } catch (_) {}
    }
    return restored;
}

module.exports = { isPersistableKeyFile, encodeName, decodeName, collectKeyFiles, restoreMissingKeyFiles };

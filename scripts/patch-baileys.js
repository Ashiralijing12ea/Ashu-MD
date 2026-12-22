// scripts/patch-baileys.js — Baileys 7.0.0-rc14 pairing fixes (Ashu-MD).
// WhatsApp ka linking flow badla aur rc14 us se match nahi karta; ye script
// installed rc14 files mein upstream PRs ke fix laga deti hai. Idempotent hai.
// Har group alag/atomic hai — ek anchor na mile to baqi lagte hain, build
// crash nahi hota (PATCH_STRICT=1 se crash karwa sakte ho).
//
//   A) ack-me / linkcode-guard / companion-refresh — companion registration
//      ke crash/refresh fixes (upstream #2749 + #2602 + #2765).
//   B) pair-nonce     — requestPairingCode link_code_pairing_nonce mein ASCII
//      '0' (0x30) bhejta hai; server ko null byte (0x00) chahiye (#2872).
//      Band: BAILEYS_NONCE_PATCH=0
//   C) pair-spoof-id  — Android identity par companion platform id 9 server
//      reject karta hai, id 1 accept karta hai; sirf pairing hello ka id
//      badalta hai, registration Android (ANDROID_PHONE) hi rehti hai taake
//      view-once aaye. Band: BAILEYS_PAIR_SPOOF_ID=0
//   E) pair-display   — Android pairing display 'Chrome (Android)' (stock
//      'Android (Chrome)' server reject karta hai). Band: BAILEYS_PAIR_DISPLAY=0
//   F) pair-ua-device — Android UA device 'Android' (stock hamesha 'Desktop').
//      Band: BAILEYS_UA_DEVICE=0
//   G) pair-await-hello — rc14 requestPairingCode companion_hello fire-and-
//      forget bhejta hai: server mana kar de (bad-request / rate-overlimit)
//      tab bhi code mil jata hai jo kabhi pair nahi hota. Upstream (7.2.x)
//      ki tarah IQ ka jawab await karo, mana ho to error throw + creds.me
//      rollback, taake mara hua code user ko na mile.
//      Band: BAILEYS_PAIR_AWAIT_HELLO=0
//   H) mex-argo — Android identity par newsletter (channel) mex ka jawab
//      JSON nahi, binary (argo) aata hai; stock JSON.parse gir jata hai
//      ("... is not valid JSON") halanke follow server par ho chuka hota
//      hai. Binary jawab mein se channel JID nikaal kar wahi result do.
//      Band: BAILEYS_MEX_ARGO=0
//
// Koi Safari/Mac/Web/dynamic identity experiment NAHI hai — fresh pairing
// pure Android hai (lib/socket-identity.js). Pair code only, QR kabhi nahi
// dikhaya jata (companion-refresh sirf internal registration event sambhalta hai).
const fs = require('fs');
const path = require('path');

const STRICT = process.env.PATCH_STRICT === '1';

function findRoot() {
    const base = path.join(__dirname, '..');
    try { return path.dirname(require.resolve('@whiskeysockets/baileys/package.json', { paths: [base] })); } catch (_) {}
    try {
        let d = path.dirname(require.resolve('@whiskeysockets/baileys', { paths: [base] }));
        for (let i = 0; i < 6; i++, d = path.dirname(d)) {
            const pj = path.join(d, 'package.json');
            if (fs.existsSync(pj) && JSON.parse(fs.readFileSync(pj, 'utf8')).name === '@whiskeysockets/baileys') return d;
        }
    } catch (_) {}
    for (const b of [process.cwd(), base]) {
        const d = path.join(b, 'node_modules', '@whiskeysockets', 'baileys');
        if (fs.existsSync(path.join(d, 'package.json'))) return d;
    }
    return null;
}

// Har group: ek file, edits = [[from, to]] ; from string ya RegExp.
// Pura group tabhi lagta hai jab SAARE anchors milen.
const GROUPS = [
    {
        id: 'ack-me', file: 'lib/Socket/messages-recv.js',
        // #2749: login se pehle aane wale notification ko ack karte waqt TypeError (creds.me undefined) na aaye
        edits: [['buildAckStanza(node, errorCode, authState.creds.me.id)', 'buildAckStanza(node, errorCode, authState.creds.me?.id) /* ashu-patch:ack-me */']],
        // NOTE: sirf 'creds.me?.id' check karna ghalat tha — wo file mein aur
        // jagah pehle se hai, is liye ye patch kabhi lagta hi nahi tha.
        doneIf: s => s.includes('buildAckStanza(node, errorCode, authState.creds.me?.id)')
    },
    {
        id: 'linkcode-guard', file: 'lib/Socket/messages-recv.js',
        // #2602/#2872: link_code_companion_reg ki wo shakal jis mein primary_identity_pub nahi => "Invalid buffer 400"
        edits: [[
            "const linkCodeCompanionReg = getBinaryNodeChild(node, 'link_code_companion_reg');",
            "const linkCodeCompanionReg = getBinaryNodeChild(node, 'link_code_companion_reg');\n                if (!linkCodeCompanionReg || !getBinaryNodeChildBuffer(linkCodeCompanionReg, 'primary_identity_pub')) { break; }"
        ]],
        doneIf: s => s.includes("'primary_identity_pub')) { break; }")
    },
    {
        id: 'companion-refresh', file: 'lib/Socket/socket.js',
        // #2765: WhatsApp purana adv secret retire kar deta hai -> naya secret banao.
        // Pairing-code flow / already paired par secret kabhi nahi badalta.
        edits: [
            ['    let qrTimer;\n', '    let qrTimer;\n    let currentPairRef;\n    let pairQrCtx;\n'],
            ['const advB64 = creds.advSecretKey;', 'const advB64 = creds.advSecretKey;\n        pairQrCtx = { noiseKeyB64, identityKeyB64 };'],
            [
                'const qr = buildPairingQRData(ref, noiseKeyB64, identityKeyB64, advB64, browser);',
                'currentPairRef = ref;\n            const qr = buildPairingQRData(ref, noiseKeyB64, identityKeyB64, creds.advSecretKey, browser);'
            ],
            [
                '    // device paired for the first time\n',
                `    ws.on('CB:notification,type:companion_reg_refresh', async () => {
        try {
            if (creds.me || !currentPairRef || !pairQrCtx) return;
            creds.advSecretKey = randomBytes(32).toString('base64');
            ev.emit('creds.update', { advSecretKey: creds.advSecretKey });
            const qr = buildPairingQRData(currentPairRef, pairQrCtx.noiseKeyB64, pairQrCtx.identityKeyB64, creds.advSecretKey, browser);
            ev.emit('connection.update', { qr });
        }
        catch (err) {
            logger.warn({ err }, 'companion_reg_refresh handling failed');
        }
    });
    // device paired for the first time
`
            ]
        ],
        doneIf: s => s.includes('CB:notification,type:companion_reg_refresh')
    },
    {
        id: 'pair-nonce', file: 'lib/Socket/socket.js',
        // #2872: nonce ASCII '0' ki jagah null byte (0x00).
        edits: [[
            /(tag:\s*['"]link_code_pairing_nonce['"]\s*,\s*attrs:\s*\{\s*\}\s*,\s*content:\s*)(['"]0['"])/,
            '$1Buffer.alloc(1) /* ashu-patch:pair-nonce */'
        ]],
        doneIf: s => /ashu-patch:pair-nonce/.test(s) ||
            /link_code_pairing_nonce['"]\s*,\s*attrs:\s*\{\s*\}\s*,\s*content:\s*(Buffer\.alloc\(1\)|new Uint8Array\(1\)|Buffer\.from\(\[\s*0\s*\]\))/.test(s),
        skip: () => process.env.BAILEYS_NONCE_PATCH === '0'
    },
    {
        id: 'pair-spoof-id', file: 'lib/Utils/companion-reg-client-utils.js',
        // Android pairing code: companion platform id 9 -> 1 (sirf Android tuple par).
        edits: [[
            "export const getCompanionPlatformId = (browser) => {\n    return getCompanionWebClientType(browser).toString();\n};",
            "export const getCompanionPlatformId = (browser) => {\n    const id = getCompanionWebClientType(browser).toString();\n    if (browser && browser[1] === 'Android' && id === '9') { return '1'; } /* ashu-patch:pair-spoof-id */\n    return id;\n};"
        ]],
        doneIf: s => /ashu-patch:pair-spoof-id/.test(s),
        skip: () => process.env.BAILEYS_PAIR_SPOOF_ID === '0'
    },
    {
        id: 'pair-display', file: 'lib/Socket/socket.js',
        // Android pairing display 'Chrome (Android)'; non-Android par kuch nahi badalta.
        edits: [[
            /content: `\$\{browser\[1\]\} \(\$\{browser\[0\]\}\)`/,
            "content: browser[1].toLocaleLowerCase().includes('android') ? `${browser[0]} (${browser[1]})` : `${browser[1]} (${browser[0]})` /* ashu-patch:pair-display */"
        ]],
        doneIf: s => /ashu-patch:pair-display/.test(s),
        skip: () => process.env.BAILEYS_PAIR_DISPLAY === '0'
    },
    {
        id: 'pair-ua-device', file: 'lib/Utils/validate-connection.js',
        // Android UA device 'Android'; non-Android par 'Desktop' hi rehta hai.
        edits: [[
            "        device: 'Desktop',",
            "        device: config.browser[1].toLocaleLowerCase().includes('android') ? 'Android' : 'Desktop', /* ashu-patch:pair-ua-device */"
        ]],
        doneIf: s => /ashu-patch:pair-ua-device/.test(s),
        skip: () => process.env.BAILEYS_UA_DEVICE === '0'
    },
    {
        id: 'pair-await-hello', file: 'lib/Socket/socket.js',
        // G) companion_hello ka jawab await karo (query), sendNode nahi.
        // Server mana kare to query throw karta hai; creds.me/pairingCode
        // rollback karo warna agli connection aadhi registration se login
        // karne ki koshish karti hai aur pairing hamesha fail hoti hai.
        edits: [
            [
                "        ev.emit('creds.update', authState.creds);\n        await sendNode({",
                "        ev.emit('creds.update', authState.creds);\n        try { /* ashu-patch:pair-await-hello */\n        await query({"
            ],
            [
                "        });\n        return authState.creds.pairingCode;",
                "        }, 20000);\n        } catch (err) {\n            authState.creds.me = undefined;\n            authState.creds.pairingCode = undefined;\n            ev.emit('creds.update', authState.creds);\n            throw err;\n        }\n        return authState.creds.pairingCode;"
            ]
        ],
        doneIf: s => /ashu-patch:pair-await-hello/.test(s),
        skip: () => process.env.BAILEYS_PAIR_AWAIT_HELLO === '0'
    },
    {
        id: 'mex-argo', file: 'lib/Socket/mex.js',
        // H) Android session par newsletter mex jawab binary (argo) hota hai.
        // JSON.parse fail ho aur jawab mein channel JID saaf nazar aaye to
        // mutation server par ho chuki hai — wahi JID result bana kar do,
        // warna asal error hi throw karo (koi error chhupaya nahi jata:
        // binary mein error ke alfaaz hon to bhi throw hota hai).
        edits: [[
            '        const data = JSON.parse(child.content.toString());',
            `        let data;
        try { data = JSON.parse(child.content.toString()); }
        catch (e) { /* ashu-patch:mex-argo */
            const raw = Buffer.isBuffer(child.content) ? child.content.toString('latin1') : String(child.content);
            const m = raw.match(/120363\\d{12}@newsletter/) || raw.match(/120363\\d{12}/);
            if (!m || !(dataPath || '').startsWith('xwa2_newsletter_') || /\\b(error|forbidden|unauthorized|invalid|not[_ ]found)\\b/i.test(raw)) throw e;
            const jid = m[0].endsWith('@newsletter') ? m[0] : m[0] + '@newsletter';
            data = { data: { [dataPath]: { id: jid } } };
        }`
        ]],
        doneIf: s => /ashu-patch:mex-argo/.test(s),
        skip: () => process.env.BAILEYS_MEX_ARGO === '0'
    }
];

function run(opts = {}) {
    const log = opts.quiet ? () => {} : (...a) => console.log('[patch-baileys]', ...a);
    const warn = (...a) => console.warn('[patch-baileys] ⚠️', ...a);
    const result = { applied: [], already: [], failed: [], root: null };
    const root = opts.root || findRoot();
    if (!root) {
        warn('@whiskeysockets/baileys install nahi mila (npm install chala?). Patch skip.');
        if (STRICT) throw new Error('baileys not found');
        return result;
    }
    result.root = root;
    let ver = '?'; try { ver = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version; } catch (_) {}
    log(`Baileys ${ver} @ ${root}`);

    const cache = {};
    const dirty = new Set();
    for (const g of GROUPS) {
        if (g.skip && g.skip()) { log(`${g.id}: env se band`); continue; }
        const file = path.join(root, g.file);
        if (!fs.existsSync(file)) { warn(`${g.id}: ${g.file} nahi mili (Baileys ka structure badla?)`); result.failed.push(g.id); continue; }
        if (cache[file] === undefined) cache[file] = fs.readFileSync(file, 'utf8');
        let src = cache[file];
        if (g.doneIf(src)) { log(`${g.id}: pehle se laga hua`); result.already.push(g.id); continue; }
        const missing = g.edits.filter(([from]) => from instanceof RegExp ? !from.test(src) : !src.includes(from));
        if (missing.length) {
            warn(`${g.id}: anchor nahi mila (${missing.length}/${g.edits.length}) — ye Baileys version alag hai ya upstream ne khud fix kar diya. Is fix ko skip kiya.`);
            result.failed.push(g.id);
            continue;
        }
        for (const [from, to] of g.edits) src = src.replace(from, to);
        cache[file] = `/* ashu-patch:${g.id} */\n` + src;
        dirty.add(file);
        result.applied.push(g.id);
        log(`${g.id}: patched`);
    }
    for (const file of dirty) {
        try { fs.writeFileSync(file, cache[file]); }
        catch (e) { warn(`${path.basename(file)} likh nahi saka (${e.message}) — node_modules read-only hai?`); result.failed.push(path.basename(file)); }
    }
    if (result.failed.length) {
        warn(`kuch fix nahi lage: ${result.failed.join(', ')}  (PATCH_STRICT=1 se build fail karwa sakte ho)`);
        if (STRICT) throw new Error('patch failed: ' + result.failed.join(', '));
    }
    log('done');
    return result;
}

module.exports = { run, GROUPS };
if (require.main === module) {
    try { run(); } catch (e) { console.error(e.message); process.exit(1); }
}

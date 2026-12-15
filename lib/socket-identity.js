'use strict';

// lib/socket-identity.js — Ashu-MD socket identity: PURE ANDROID for fresh pairing.
//
// View-once media sirf Android (phone-class) linked device ko milti hai;
// Ubuntu/Chrome (WEB class) ko WhatsApp khaali lifafa bhejta hai, is liye
// purani Browsers.ubuntu('Chrome') pairing par .vv kaam nahi karta tha.
// Nayi pairing hamesha Android registration se hoti hai (pair code only,
// koi QR nahi, koi Safari/Mac/Web ladder nahi).
//
// ⚠️ TUPLE SHAPE — Baileys rc14 mein Browsers.android('Chrome') jaan-boojh
// kar ['Chrome', 'Android', ''] hai: browser[1] platform hai ('android'
// ho to ANDROID / ANDROID_PHONE, warna WEB). ['Android', 'Chrome', ...]
// likhna GHALAT hai — platform WEB reh jata hai. Tuple ko "theek" mat karna.
// Yahan tuple seedha likha hai taake ye file bina Baileys load hue test ho sake;
// ye bilkul Browsers.android('Chrome') / Browsers.ubuntu('Chrome') jaisa hai.
//
// ⚠️ IDENTITY PAIRING PAR LOCK HOTI HAI: jo session pehle Ubuntu se pair ho
// chuki hai, usay Android par switch karne se server session gira sakta hai
// (401). Is liye:
//   - creds mein ashuIdentity stamp ho -> wahi identity hamesha.
//   - stamp na ho + genuinely paired (registered) purani session -> Ubuntu
//     (purani presentation, session salamat; view-once ke liye EK BAAR
//     dobara pair karna hoga — tab Android stamp lag jayega).
//   - stamp na ho + fresh/unregistered -> Android, aur creds par stamp.

const FIELD = 'ashuIdentity';

const ANDROID_BROWSER = ['Chrome', 'Android', ''];
const UBUNTU_BROWSER = ['Ubuntu', 'Chrome', '22.04.4'];

function isPairedCreds(creds) {
    return !!(creds && creds.registered && creds.me);
}

// creds: peek ki hui creds (local file ya Mongo restore) ya null.
// Returns { identity: 'android'|'ubuntu', browser, fresh, legacy, reason }
function selectSocketIdentity(creds) {
    const stamp = creds && creds[FIELD];
    if (stamp === 'android') {
        return { identity: 'android', browser: [...ANDROID_BROWSER], fresh: !isPairedCreds(creds), legacy: false, reason: 'creds-stamp' };
    }
    if (stamp === 'ubuntu') {
        return { identity: 'ubuntu', browser: [...UBUNTU_BROWSER], fresh: false, legacy: true, reason: 'creds-stamp' };
    }
    if (creds && creds.registered) {
        // Purani (Ubuntu zamane ki) paired session — presentation na badlo.
        return { identity: 'ubuntu', browser: [...UBUNTU_BROWSER], fresh: false, legacy: true, reason: 'legacy-paired' };
    }
    return { identity: 'android', browser: [...ANDROID_BROWSER], fresh: true, legacy: false, reason: 'fresh-android' };
}

// Fresh Android pairing par creds mein stamp lagao taake restart / Mongo
// restore par bhi wahi identity mile. Legacy paired session par stamp NAHI
// lagta (uski asal registration Ubuntu thi; stamp jhooth hota).
function stampIdentity(creds, selection) {
    if (!creds || !selection) return false;
    if (selection.identity === 'android' && creds[FIELD] !== 'android') {
        creds[FIELD] = 'android';
        return true;
    }
    return false;
}

module.exports = { FIELD, ANDROID_BROWSER, UBUNTU_BROWSER, isPairedCreds, selectSocketIdentity, stampIdentity };

'use strict';

// lib/session-safety.js — creds.json backup / corrupt-creds quarantine.
//   * backupCreds: sirf genuinely paired (registered + me) creds ka atomic
//     creds.json.bak banta hai — adhoori pairing achha backup kabhi nahi mitati.
//   * inspectSession: creds.json parho; corrupt ho to pehle .bak se restore
//     ki koshish, warna corrupt file ko quarantine (rename, delete nahi)
//     karke fresh pairing ka rasta saaf karo. Verify pehle, quarantine baad mein.

const fs = require('fs');
const path = require('path');

function readCredsFile(file) {
    try {
        const raw = fs.readFileSync(file, 'utf8');
        if (!raw.trim()) return { ok: false, corrupt: true, creds: null };
        const creds = JSON.parse(raw);
        if (!creds || typeof creds !== 'object') return { ok: false, corrupt: true, creds: null };
        return { ok: true, corrupt: false, creds };
    } catch (e) {
        if (e && e.code === 'ENOENT') return { ok: false, corrupt: false, missing: true, creds: null };
        return { ok: false, corrupt: true, creds: null, error: e };
    }
}

const isPaired = (creds) => !!(creds && creds.registered && creds.me);

// Paired creds ka atomic backup. Returns true agar backup bana/refresh hua.
async function backupCreds(sessionPath) {
    const file = path.join(sessionPath, 'creds.json');
    const { ok, creds } = readCredsFile(file);
    if (!ok || !isPaired(creds)) return false;
    const tmp = `${file}.bak.tmp-${process.pid}`;
    await fs.promises.copyFile(file, tmp);
    await fs.promises.rename(tmp, `${file}.bak`);
    return true;
}

// Session folder ki haalat check karo aur zaroorat par theek karo.
// Returns { creds|null, registered, restored, quarantined }
async function inspectSession(sessionPath, log) {
    const say = typeof log === 'function' ? log : () => {};
    const file = path.join(sessionPath, 'creds.json');
    const main = readCredsFile(file);
    if (main.ok) {
        return { creds: main.creds, registered: !!main.creds.registered, restored: false, quarantined: false };
    }
    if (main.missing) {
        return { creds: null, registered: false, restored: false, quarantined: false };
    }
    // Corrupt creds.json — pehle backup dekho.
    const bak = readCredsFile(`${file}.bak`);
    if (bak.ok && isPaired(bak.creds)) {
        try {
            const tmp = `${file}.restore.tmp-${process.pid}`;
            await fs.promises.copyFile(`${file}.bak`, tmp);
            await fs.promises.rename(tmp, file);
            say('corrupt creds.json backup (.bak) se restore ho gayi', 'warning');
            return { creds: bak.creds, registered: true, restored: true, quarantined: false };
        } catch (e) {
            say(`creds restore fail: ${e.message}`, 'warning');
        }
    }
    // Backup bhi kaam ka nahi — corrupt file quarantine karo (delete nahi),
    // taake fresh pairing saaf state se shuru ho aur saboot bacha rahe.
    try {
        const q = path.join(sessionPath, `creds.corrupt-${Date.now()}.json`);
        await fs.promises.rename(file, q);
        say(`corrupt creds.json quarantine: ${path.basename(q)}`, 'warning');
        return { creds: null, registered: false, restored: false, quarantined: true };
    } catch (e) {
        say(`creds quarantine fail: ${e.message}`, 'warning');
        return { creds: null, registered: false, restored: false, quarantined: false };
    }
}

module.exports = { readCredsFile, isPaired, backupCreds, inspectSession };

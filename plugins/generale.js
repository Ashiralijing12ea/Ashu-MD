const { cmd } = require('../arslan');
const os = require('os');

// =================================================================
// 🏓 COMMANDE PING (Style Speedtest)
// =================================================================
function fmtUptime(sec) {
    sec = Math.floor(sec);
    const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60), s2 = sec % 60;
    return [d ? d + 'd' : '', h ? h + 'h' : '', m ? m + 'm' : '', s2 + 's'].filter(Boolean).join(' ');
}

cmd({
    pattern: "ping",
    alias: ["speed", "uptime", "latency"],
    desc: "Bot ki speed (ping), uptime aur RAM check",
    category: "general",
    react: "🏓",
    use: ".ping",
    filename: __filename
},
async (conn, mek, m, ctx) => {
    const from = (ctx && ctx.from) || mek.key.remoteJid;
    const reply = (ctx && ctx.reply) || (t => conn.sendMessage(from, { text: t }, { quoted: mek }));
    try {
        const start = Date.now();
        const sent = await conn.sendMessage(from, { text: '🏓 *Pinging...*' }, { quoted: mek });
        const latency = Date.now() - start;

        const totalMem = (os.totalmem() / 1024 / 1024).toFixed(0);
        const usedMem = ((os.totalmem() - os.freemem()) / 1024 / 1024).toFixed(0);
        const botMem = (process.memoryUsage().rss / 1024 / 1024).toFixed(0);

        const pingMsg =
`*👑 ᯽𝐀𝐒𝐇𝐔-𝐌𝐃᯽ PING 👑* ⚡

🏓 *Speed:* ${latency} ms
⏱️ *Uptime:* ${fmtUptime(process.uptime())}
💾 *RAM:* ${usedMem}MB / ${totalMem}MB
🤖 *Bot RAM:* ${botMem}MB`;

        try {
            await conn.sendMessage(from, { text: pingMsg, edit: sent.key });
        } catch (_) {
            await reply(pingMsg);
        }
    } catch (e) {
        console.error('[PING] error:', e.message);
        try { await reply('❌ Ping error: ' + e.message); } catch (_) {}
    }
});

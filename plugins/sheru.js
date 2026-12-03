const fs = require('fs');
const path = require('path');
const { cmd } = require('../arslan');

// .sheru -> sends the saved voice note (data/voices/sheru.opus) as a voice message
const VOICE_FILE = path.join(__dirname, '..', 'data', 'voices', 'sheru.opus');

cmd({
    pattern: 'sheru',
    desc: 'Sheru ki voice bhejta hai',
    category: 'fun',
    react: '🦁',
    use: '.sheru',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    try {
        if (!fs.existsSync(VOICE_FILE)) return ctx.reply('❌ Voice file nahi mili: data/voices/sheru.opus');
        await conn.sendMessage(ctx.from, {
            audio: fs.readFileSync(VOICE_FILE),
            mimetype: 'audio/ogg; codecs=opus',
            ptt: true
        }, { quoted: mek });
    } catch (e) {
        console.error('sheru command error:', e);
        return ctx.reply('❌ Voice nahi bhej saka, dobara try karo.');
    }
});

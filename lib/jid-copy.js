// lib/jid-copy.js — JID ke neeche "📋 JID Copy" button bhejo.
// WhatsApp native cta_copy button: tap karte hi sirf JID copy ho jata hai,
// poora message copy karke cut nahi karna parta.
// Menu buttons wala hi tareeqa hai (biz node zaroori hai, warna WhatsApp
// interactive message dikhata hi nahi — purani .jid copy koshish isi liye fail thi).
// Button fail ho jaye to JID akela alag message mein bhej do (long-press copy asaan).
async function sendJidCopyButton(conn, from, mek, jidToCopy) {
    const jid = String(jidToCopy || '').trim();
    if (!jid) return false;
    try {
        const { proto, generateWAMessageFromContent } = require('@whiskeysockets/baileys');
        const IM = proto.Message.InteractiveMessage;
        const interactive = IM.create({
            header: IM.Header.fromObject({ title: '', subtitle: '', hasMediaAttachment: false }),
            body: IM.Body.create({ text: '👇 Neeche wale button se sirf JID copy karo' }),
            footer: IM.Footer.create({ text: '| ©Powerd By ASHU-MD' }),
            nativeFlowMessage: IM.NativeFlowMessage.fromObject({
                buttons: [{ name: 'cta_copy', buttonParamsJson: JSON.stringify({ display_text: '📋 JID Copy', id: 'copy_jid', copy_code: jid }) }]
            })
        });
        const msg = generateWAMessageFromContent(from, {
            viewOnceMessage: { message: { messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 }, interactiveMessage: interactive } }
        }, { quoted: mek, userJid: conn.user && conn.user.id });
        await conn.relayMessage(from, msg.message, {
            messageId: msg.key.id,
            additionalNodes: [{
                tag: 'biz', attrs: {},
                content: [{ tag: 'interactive', attrs: { type: 'native_flow', v: '1' },
                    content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }] }]
            }]
        });
        return true;
    } catch (e) {
        console.error('[JID-COPY] button fail, JID akela bhej raha hun:', e && e.message);
        try { await conn.sendMessage(from, { text: jid }, { quoted: mek }); return true; } catch (_) { return false; }
    }
}

module.exports = { sendJidCopyButton };

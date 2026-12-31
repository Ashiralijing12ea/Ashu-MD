// Ashu-MD entry — health endpoint pehle, bot baad mein.
// Railway healthcheck (/api/health) tab bhi jawab de jab main.js ke
// 92 plugins load honay mein waqt lage; warna healthcheck fail hokar
// purani deployment live reh jati thi aur naya code kabhi nahi aata tha.
try { require('./scripts/patch-baileys').run(); } catch (e) { console.log('[patch-baileys] skipped:', e.message); }
const express = require('express');
const app = express();
const port = process.env.PORT || 8000;
const bodyParser = require('body-parser');
const cors = require('cors');

const BUILD_MARKER = 'ashu-fix-v49-panel-tracked-connected';
let botState = 'loading';
let botError = null;

app.use(cors());
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

app.get('/api/health', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({
        ok: true,
        service: 'ASHU-MD Bot',
        build: BUILD_MARKER,
        bot: botState,
        botError: botError ? String(botError.message || botError).slice(0, 300) : null,
        timestamp: new Date().toISOString()
    });
});

app.listen(port, () => {
    console.log(`Server running on port ${port} build=${BUILD_MARKER}`);
    try {
        const pairRouter = require('./main');
        app.use('/', pairRouter);
        botState = 'loaded';
        console.log(`[boot] main.js loaded build=${BUILD_MARKER}`);
    } catch (e) {
        botState = 'error';
        botError = e;
        console.error('[boot] main.js load failed:', e && e.stack || e);
    }
});

module.exports = app;

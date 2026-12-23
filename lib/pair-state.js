// lib/pair-state.js — pairing state ke pure checks (offline testable).
//
// v30 BUG: requestPairingCode() code mangte hi creds.me set kar deta hai,
// is liye sirf socket.user dekhna "already connected" ka ghalat signal tha:
// aadhi pairing (code manga, phone par link nahi hua) bhi connected ginni
// jati thi, pending code dobara nahi milta tha aur stale session saaf nahi
// hota tha. Asal connected sirf woh hai jo registered ho AUR connection
// open ho.
'use strict';

function socketCreds(socket) {
    return (socket && socket.authState && socket.authState.creds) || null;
}

function socketRegistered(socket) {
    const creds = socketCreds(socket);
    return !!(creds && creds.registered);
}

// socket.__open main.js connection.update par set karta hai (open=true,
// close=false). Flag na ho (purana socket) to connected mat mano.
function socketIsConnected(socket) {
    return !!(socket && socket.user && socketRegistered(socket) && socket.__open === true);
}

// Public pair-reset ka faisla: sirf unregistered/stale (aadhi pairing)
// saaf ho sakti hai. Kahin bhi registered session mile to mana karo —
// public rasta kisi ka asal session disconnect nahi kar sakta.
function decidePairReset(state) {
    const s = state || {};
    if (s.socketRegistered || s.localRegistered || s.mongoRegistered) return 'registered';
    return 'reset';
}

module.exports = { socketCreds, socketRegistered, socketIsConnected, decidePairReset };

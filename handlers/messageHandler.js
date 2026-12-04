const delay = require('../utils/delay');
const settings = require('../config/settings');
const isAdmin = require('../utils/isAdmin');
const isFamily = require('../utils/isFamily');
const isNonblock = require('../utils/isNonblock');
const getStatus = require('../utils/getStatus');
const getLaporan = require('../utils/getLaporan');

// Batas spam
const WINDOW = 3 * 60 * 1000;
const LIMIT = {
    link: 3,
    document: 20,
    audio: 30
};

// Penyimpanan hitungan spam
const spamData = new Map();
const pendingAction = new Set();

// Penyimpanan deteksi raid per grup
const raidData = new Map();

function isUserJid(jid) {
    if (!jid || typeof jid !== 'string') return false;

    return (
        jid.endsWith('@s.whatsapp.net') ||
        jid.endsWith('@lid')
    );
}

function isIgnoredJid(jid) {
    if (!jid) return true;

    return (
        jid.endsWith('@newsletter') ||
        jid.endsWith('@broadcast') ||
        jid.endsWith('@status')
    );
}

// Deteksi virtex konservatif
function isVirtex(text) {
    if (!text || typeof text !== 'string') return false;

    // Teks normal tidak langsung dianggap virtex
    if (text.length < 1500) return false;

    // Karakter kontrol dan invisible berlebihan
    const invisible = (
        text.match(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g) || []
    ).length;

    if (invisible >= 120) return true;

    // Satu karakter diulang sangat banyak
    if (/(.)\1{499,}/s.test(text)) return true;

    // Pola pendek berulang sangat banyak
    for (let size = 2; size <= 8; size++) {
        const pattern = new RegExp(
            `(.{${size}})\\1{199,}`,
            's'
        );

        if (pattern.test(text)) return true;
    }

    return false;
}

// Deteksi link
function hasLink(text, message) {
    if (/https?:\/\/|www\.|chat\.whatsapp\.com\/|wa\.me\//i.test(text)) {
        return true;
    }

    const context = message?.message?.extendedTextMessage?.contextInfo;

    if (context?.externalAdReply?.sourceUrl) return true;

    return false;
}

// Deteksi dokumen
function hasDocument(message) {
    const m = message?.message || {};

    return Boolean(
        m.documentMessage ||
        m.documentWithCaptionMessage?.message?.documentMessage
    );
}

// Deteksi audio / VN
function hasAudio(message) {
    const m = message?.message || {};

    return Boolean(
        m.audioMessage ||
        m.ptvMessage
    );
}

// Hitung spam berdasarkan pengirim, chat, dan jenis pesan
function countSpam(from, sender, type) {
    const key = `${from}:${sender}:${type}`;
    const now = Date.now();

    let data = spamData.get(key);

    if (!data || now - data.startedAt > WINDOW) {
        data = {
            count: 0,
            startedAt: now
        };
    }

    data.count++;
    spamData.set(key, data);

    return data.count;
}

// Deteksi beberapa nomor melakukan serangan di grup
function detectRaid(from, sender) {
    const now = Date.now();

    let data = raidData.get(from);

    if (!data || now - data.startedAt > WINDOW) {
        data = {
            startedAt: now,
            senders: new Set()
        };
    }

    data.senders.add(sender);
    raidData.set(from, data);

    return data.senders.size >= 3;
}

async function deleteMessage(sock, msg, from) {
    try {
        await sock.sendMessage(from, {
            delete: msg.key
        });
    } catch (error) {
        console.error('[DELETE ERROR]', error.message);
    }
}

async function sendReport(sender, from, reason, action) {
    const laporanId = getLaporan();

    if (!laporanId) return;

    try {
        await global.sock?.sendMessage(laporanId, {
            text:
                `🚨 *LAPORAN BODYGUARD ANGGA*\n\n` +
                `Nomor: ${sender.split('@')[0]}\n` +
                `Chat: ${from}\n` +
                `Alasan: ${reason}\n` +
                `Aksi: ${action}`
        });
    } catch (error) {
        console.error('[REPORT ERROR]', error.message);
    }
}

async function punish(
    sock,
    msg,
    sender,
    from,
    isGroup,
    reason,
    shouldBlock = true
) {
    if (!isUserJid(sender)) return;

    const actionKey = `${from}:${sender}`;

    if (pendingAction.has(actionKey)) return;

    pendingAction.add(actionKey);

    try {
        await deleteMessage(sock, msg, from);

        let action = 'Pesan dihapus';

        if (isGroup) {
            try {
                await sock.groupParticipantsUpdate(
                    from,
                    [sender],
                    'remove'
                );

                action += ', dikeluarkan dari grup';
            } catch (error) {
                console.error('[KICK ERROR]', error.message);
            }
        }

        if (shouldBlock) {
            try {
                await sock.updateBlockStatus(sender, 'block');
                action += ', nomor diblokir';
            } catch (error) {
                console.error('[BLOCK ERROR]', error.message);
            }
        }

        const laporanId = getLaporan();

        if (laporanId) {
            await sock.sendMessage(laporanId, {
                text:
                    `🚨 *LAPORAN PELANGGARAN BODYGUARD ANGGA*\n\n` +
                    `Nomor: ${sender.split('@')[0]}\n` +
                    `Grup/Chat: ${from}\n` +
                    `Alasan: ${reason}\n` +
                    `Aksi: ${action}`
            }).catch(() => {});
        }

    } finally {
        pendingAction.delete(actionKey);
    }
}

module.exports = async (sock, msg, sender, text) => {
    if (!msg || !msg.message || !msg.key) return;

    const from = msg.key.remoteJid;

    if (!from || !sender) return;

    // Abaikan channel, newsletter, broadcast, dan status
    if (isIgnoredJid(from) || isIgnoredJid(sender)) return;

    // Hanya proses pesan dari pengguna
    if (!isUserJid(sender)) return;

    const isGroup = from.endsWith('@g.us');

    // Jangan proses pesan bot sendiri
    if (msg.key.fromMe) return;

    // Pengecualian admin, keluarga, dan nonblock
    if (isAdmin(sender, msg.key.fromMe)) return;
    if (isFamily(sender)) return;
    if (isNonblock(from)) return;
    if (isNonblock(sender)) return;

    const status = getStatus() || {};

    text = String(text || '');

    const actionKey = `${from}:${sender}`;

    if (pendingAction.has(actionKey)) return;

    // =====================================
    // ANTI VIRTEX
    // =====================================

    if (status.antispam && isVirtex(text)) {
        await punish(
            sock,
            msg,
            sender,
            from,
            isGroup,
            'Virtex / Teks berbahaya',
            true
        );

        // Catat pengirim unik untuk deteksi raid grup
        if (isGroup) {
            const raid = detectRaid(from, sender);

            if (raid) {
                console.log(
                    `[ANTI RAID] Terdeteksi beberapa pengirim virtex di ${from}`
                );
            }
        }

        return;
    }

    // =====================================
    // ANTI LINK
    // =====================================

    if (status.antigrup && hasLink(text, msg)) {
        const count = countSpam(from, sender, 'link');

        if (count >= LIMIT.link) {
            await punish(
                sock,
                msg,
                sender,
                from,
                isGroup,
                'Spam Link (3 kali / 3 menit)',
                true
            );
        }

        return;
    }

    // =====================================
    // ANTI DOKUMEN
    // =====================================

    if (status.antispam && hasDocument(msg)) {
        const count = countSpam(from, sender, 'document');

        if (count >= LIMIT.document) {
            await punish(
                sock,
                msg,
                sender,
                from,
                isGroup,
                'Spam Dokumen (20 kali / 3 menit)',
                true
            );
        }

        return;
    }

    // =====================================
    // ANTI AUDIO / VOICE NOTE
    // =====================================

    if (status.antispam && hasAudio(msg)) {
        const count = countSpam(from, sender, 'audio');

        if (count >= LIMIT.audio) {
            await punish(
                sock,
                msg,
                sender,
                from,
                isGroup,
                'Spam Audio / VN (30 kali / 3 menit)',
                true
            );
        }

        return;
    }
};
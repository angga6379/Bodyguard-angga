
const isFamily = require('../utils/isFamily');
const isNonblock = require('../utils/isNonblock');
const getLaporan = require('../utils/getLaporan');
const settings = require('../config/settings');

const callData = new Map();
const pending = new Set();

module.exports = async (sock, incoming) => {
    const calls = Array.isArray(incoming)
        ? incoming
        : [incoming];

    for (const call of calls) {
        if (!call) continue;

        // Hanya hitung panggilan masuk.
        if (call.status && call.status !== 'offer') continue;

        const sender =
            call.from ||
            call.participant ||
            call.caller;

        if (!sender || sender.endsWith('@g.us')) continue;

        // Nonblock kebal total.
        if (isNonblock(sender)) continue;

        // Keluarga tetap dikecualikan.
        if (isFamily(sender)) continue;

        if (pending.has(sender)) continue;

        const now = Date.now();
        const reset = Number(settings.spamResetTime) || 180000;
        const limit = Number(settings.maxSpamCount) || 3;

        let data = callData.get(sender);

        if (!data || now - data.lastSeen > reset) {
            data = {
                count: 0,
                lastSeen: now
            };
        }

        data.count++;
        data.lastSeen = now;

        callData.set(sender, data);

        console.log(
            `📞 Panggilan dari ${sender}: ${data.count}/${limit}`
        );

        if (data.count < limit) continue;

        callData.delete(sender);
        pending.add(sender);

        try {
            let blocked = false;

            try {
                await sock.updateBlockStatus(sender, 'block');
                blocked = true;
            } catch (e) {
                console.error('Gagal blokir penelepon:', e.message);
            }

            const type = call.isVideo
                ? 'Video Call'
                : 'Telepon suara';

            const reportId = getLaporan();

            if (reportId) {
                await sock.sendMessage(reportId, {
                    text: [
                        '🚨 *LAPORAN ANTI SPAM PANGGILAN*',
                        '',
                        `👤 Nomor: ${sender.split('@')[0]}`,
                        `📞 Jenis: ${type}`,
                        `🔢 Jumlah: ${limit} kali`,
                        `🚫 Blokir: ${blocked ? 'Berhasil' : 'Gagal'}`,
                        `🕒 ${new Date().toLocaleString('id-ID', {
                            timeZone: 'Asia/Jakarta'
                        })}`
                    ].join('\n'),
                    mentions: [sender]
                }).catch(() => {});
            }

        } finally {
            pending.delete(sender);
        }
    }
};

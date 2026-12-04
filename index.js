'use strict';

const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestWaWebVersion
} = require('@whiskeysockets/baileys');

const pino = require('pino');
const cron = require('node-cron');
const fs = require('fs');

require('dotenv').config();

// HANDLERS
const messageHandler = require('./handlers/messageHandler');
const stickerHandler = require('./handlers/stickerHandler');
const callHandler = require('./handlers/callHandler');

// COMMANDS
const menuCommand = require('./commands/menu');
const cekIdCommand = require('./commands/cekid');
const settingsCommand = require('./commands/settings');

// DATABASE
const getLaporan = require('./utils/getLaporan');


async function startBot() {
    console.log('🚀 Memulai Bodyguard Angga...');

    const { version } = await fetchLatestWaWebVersion();

    const { state, saveCreds } = await useMultiFileAuthState('session');

    const sock = makeWASocket({
        logger: pino({ level: 'silent' }),
        printQRInTerminal: false,
        auth: state,
        version: version,
        browser: ['Mac OS', 'Chrome', '120.0.6099.144'],
        connectTimeoutMs: 60000,
        defaultQueryTimeoutMs: 60000
    });


    // =====================================
    // PAIRING CODE
    // =====================================

    if (!sock.authState.creds.registered) {
        let pairingRequested = false;

        sock.ev.on('connection.update', async (update) => {
            const { connection } = update;

            if (
                connection === 'connecting' &&
                !pairingRequested
            ) {
                pairingRequested = true;

                setTimeout(async () => {
                    let phoneNumber = process.env.PHONE_NUMBER;

                    if (!phoneNumber) {
                        console.log('PHONE_NUMBER belum diisi di .env');
                        return;
                    }

                    phoneNumber = phoneNumber.replace(/[^0-9]/g, '');

                    if (phoneNumber.startsWith('0')) {
                        phoneNumber = '62' + phoneNumber.slice(1);
                    }

                    try {
                        const code = await sock.requestPairingCode(phoneNumber);

                        console.log('\n================================');
                        console.log('⚠️ KODE PAIRING BODYGUARD ANGGA');
                        console.log(`   ${code}`);
                        console.log('================================\n');

                    } catch (err) {
                        console.log('Gagal meminta kode pairing:', err.message);
                        pairingRequested = false;
                    }
                }, 5000);
            }
        });
    }


    // =====================================
    // SAVE SESSION
    // =====================================

    sock.ev.on('creds.update', saveCreds);


    // =====================================
    // CONNECTION UPDATE
    // =====================================

    sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect } = update;

        if (connection === 'close') {
            const statusCode = lastDisconnect?.error?.output?.statusCode;

            console.log('❌ Koneksi WhatsApp terputus.');

            // RESTART REQUIRED
            if (statusCode === 515) {
                console.log('🔄 Restart koneksi...');
                setTimeout(() => startBot(), 3000);
                return;
            }

            if (!sock.authState.creds.registered) return;

            // LOGGED OUT
            if (statusCode === DisconnectReason.loggedOut) {
                console.log('⚠️ Session logout. Menghapus session...');

                fs.rmSync('./session', {
                    recursive: true,
                    force: true
                });

                setTimeout(() => startBot(), 3000);
                return;
            }

            // RECONNECT
            const laporanId = getLaporan();

            if (laporanId) {
                await sock.sendMessage(laporanId, {
                    text:
                        '🔄 *SISTEM BODYGUARD ANGGA*\n\n' +
                        'Koneksi terputus. Bot sedang mencoba menyambungkan ulang...'
                }).catch(() => {});
            }

            setTimeout(() => startBot(), 3000);
        }

        if (connection === 'open') {
            console.log('✅ BODYGUARD ANGGA ONLINE!');

            await sock.sendPresenceUpdate('unavailable');

            const laporanId = getLaporan();

            if (laporanId) {
                await sock.sendMessage(laporanId, {
                    text:
                        '✅ *SISTEM BODYGUARD ANGGA*\n\n' +
                        'Bot berhasil terhubung dan siap beroperasi.'
                }).catch(() => {});
            }
        }
    });


    // =====================================
    // CRON JOB JAM 00:00
    // =====================================

    cron.schedule('0 0 * * *', async () => {
        const laporanId = getLaporan();

        if (laporanId) {
            await sock.sendMessage(laporanId, {
                text:
                    '🧹 *LAPORAN SISTEM*\n\n' +
                    'Pembersihan otomatis database panel telah dijalankan pada 00:00.'
            }).catch(() => {});
        }
    });


    // =====================================
    // MESSAGE HANDLER
    // =====================================

    sock.ev.on('messages.upsert', async (m) => {
        if (!m.messages || !Array.isArray(m.messages)) return;

        for (const msg of m.messages) {
            try {
                if (!msg || !msg.message) continue;

                const text =
                    msg.message.conversation ||
                    msg.message.extendedTextMessage?.text ||
                    msg.message.imageMessage?.caption ||
                    msg.message.videoMessage?.caption ||
                    '';

                const sender =
                    msg.key.participant ||
                    msg.key.remoteJid;

                if (!sender) continue;

                // Pesan bot sendiri hanya diproses jika command
                if (msg.key.fromMe && !text.startsWith('.')) {
                    continue;
                }

                // STICKER HANDLER
                if (msg.message.stickerMessage) {
                    if (
                        msg.message.stickerMessage.isAnimated ||
                        msg.message.stickerMessage.seconds > 0
                    ) {
                        await stickerHandler(sock, msg, sender);
                    }

                    continue;
                }

                // COMMAND HANDLER
                await menuCommand(sock, msg, sender, text);
                await cekIdCommand(sock, msg, sender, text);
                await settingsCommand(sock, msg, sender, text);

                // ANTI-SPAM HANDLER
                await messageHandler(sock, msg, sender, text);

            } catch (error) {
                console.error('[MESSAGE HANDLER ERROR]', error);
            }
        }
    });


    // =====================================
    // CALL / VIDEO CALL HANDLER
    // =====================================

    sock.ev.on('call', async (calls) => {
        try {
            if (!Array.isArray(calls)) return;

            for (const call of calls) {
                try {
                    await callHandler(sock, call);
                } catch (error) {
                    console.error('[CALL HANDLER ERROR]', error);
                }
            }
        } catch (error) {
            console.error('[CALL EVENT ERROR]', error);
        }
    });

}


// =====================================
// START BOT
// =====================================

startBot().catch(error => {
    console.error('[START BOT ERROR]', error);
});
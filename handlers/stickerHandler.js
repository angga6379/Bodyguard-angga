const axios = require('axios');
const fs = require('fs');
const path = require('path');
const ffmpeg = require('fluent-ffmpeg');
const ffmpegPath = require('ffmpeg-static');
const delay = require('../utils/delay');
const settings = require('../config/settings');
const isAdmin = require('../utils/isAdmin');
const isFamily = require('../utils/isFamily');
const isNonblock = require('../utils/isNonblock'); // IMPORT NONBLOCK
const getLaporan = require('../utils/getLaporan');

ffmpeg.setFfmpegPath(ffmpegPath);

module.exports = async (sock, m, sender) => {
    const from = m.key.remoteJid;

    // 1. CEK ZONA AMAN (NONBLOCK)
    if (isNonblock(from)) return;

    // 2. CEK ADMIN & KELUARGA
    if (isFamily(sender) || isAdmin(sender, m.key.fromMe)) return; 

    try {
        // Download stiker & convert ke audio
        const buffer = await sock.downloadMediaMessage(m);
        const tempWebp = path.join(__dirname, `../temp_${Date.now()}.webp`);
        const tempWav = path.join(__dirname, `../temp_${Date.now()}.wav`);
        fs.writeFileSync(tempWebp, buffer);

        await new Promise((resolve, reject) => {
            ffmpeg(tempWebp).toFormat('wav').on('end', resolve).on('error', reject).save(tempWav);
        });

        // Kirim ke API AI
        const audioBuffer = fs.readFileSync(tempWav);
        const response = await axios.post(
            "https://api-inference.huggingface.co/models/litagin/anime_speech_emotion_classification",
            audioBuffer,
            { headers: { Authorization: `Bearer ${process.env.HF_TOKEN}`, "Content-Type": "audio/wav" } }
        );

        const predictions = response.data;
        let isDesah = false;

        // Cek hasil deteksi
        for (let pred of predictions) {
            if ((pred.label === 'Sexual1' || pred.label === 'Sexual2') && pred.score > 0.6) {
                isDesah = true;
                break;
            }
        }

        // Hapus file temp
        fs.unlinkSync(tempWebp);
        fs.unlinkSync(tempWav);

        // Kalau terdeteksi desah, eksekusi
        if (isDesah) {
            // Muncul (Online)
            await sock.sendPresenceUpdate('available', from);
            await sock.sendMessage(from, { text: settings.warningText }, { quoted: m });
            await delay(settings.delayTime);
            
            // Hukuman
            if (from.endsWith('@g.us')) {
                await sock.groupParticipantsUpdate(from, [sender], "remove");
            } else {
                await sock.updateBlockStatus(sender, "block");
            }

            // Kirim Laporan
            const laporanId = getLaporan();
            if (laporanId) {
                await sock.sendMessage(laporanId, { 
                    text: `🚨 *LAPORAN DESAH*\n\nNomor: ${sender.split('@')[0]}\nAksi: Kick & Blokir\nWaktu: ${new Date().toLocaleString('id-ID')}` 
                }).catch(() => {});
            }

            // Balik Offline
            await sock.sendPresenceUpdate('unavailable', from);
        }

    } catch (error) {
        // Diem aja kalau API error atau FFmpeg gagal (Console tetep bersih)
    }
};
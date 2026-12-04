const isAdmin = require('../utils/isAdmin');

module.exports = async (sock, m, sender, text) => {
    const from = m.key.remoteJid;
    // Tambahin m.key.fromMe biar bisa dibaca dari HP sendiri
    if (!isAdmin(sender, m.key.fromMe)) return;

    if (text.trim() === '.menu') {
        const menuText = `🤖 *MENU BODYGUARD BOT* 🤖\n_Hanya untuk Admin_\n\n🛡️ *Fitur Keamanan:*\n⚪ .antigrup link\n⚪ .antidesah\n⚪ .antispam\n\n⚙️ *Fitur Sistem:*\n⚪ .cekid\n⚪ .addantiblok\n⚪ .laporangrup [id]\n⚪ .testlaporan\n\n👨‍👩‍👧‍👦 *Manajemen Keluarga (Kebal):*\n⚪ .addkeluarga [nomor]\n⚪ .listkeluarga\n⚪ .delkeluarga [nomor]\n\n🔇 *Zona Aman (Bebas Spam):*\n⚪ .nonblock\n⚪ .aktifblock`;
        
        // Bot Online sebentar, kirim menu, terus Offline lagi
        await sock.sendPresenceUpdate('available', from);
        await sock.sendMessage(from, { text: menuText }, { quoted: m });
        await sock.sendPresenceUpdate('unavailable', from);
    }
};
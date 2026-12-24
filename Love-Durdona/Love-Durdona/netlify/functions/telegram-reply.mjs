import { getStore } from "@netlify/blobs";
import { createHash } from "node:crypto";

const KEYBOARD = {
  keyboard: [
    [{ text: "🔒 Qulflash" }, { text: "✅ Ochish" }],
    [{ text: "⏰ 00:00 da ochish" }, { text: "ℹ️ Holat" }],
    [{ text: "📖 Yordam" }]
  ],
  resize_keyboard: true,
  is_persistent: true
};

const COMMANDS = [
  { command: "lock", description: "Saytni qulflash" },
  { command: "open", description: "Saytni ochish" },
  { command: "settime", description: "Belgilangan vaqtda ochish: /settime 2026-12-31 00:00" },
  { command: "status", description: "Sayt holati" },
  { command: "help", description: "Qo'llanma" }
];

const HELP = [
  "📖 <b>Qo'llanma</b>",
  "",
  "🔒 /lock — saytni qulflash (faqat siz ochasiz)",
  "✅ /open — saytni hoziroq ochish",
  "⏰ /settime 23:30 — eng yaqin 23:30 da ochilsin",
  "📅 /settime 2026-12-31 00:00 — aniq sanada ochilsin",
  "ℹ️ /status — sayt holati",
  "",
  "Vaqt Toshkent bo'yicha."
].join("\n");

const json = (data, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

const escapeHtml = (s) =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const store = () => getStore({ name: "durdona-site-config", consistency: "strong" });

// Boshlang'ich holat: sayt qulflangan
async function readState() {
  const saved = await store().get("state", { type: "json" });
  return saved || { open: false, unlockAt: null };
}

const writeState = (state) => store().setJSON("state", state);

const isOpen = (s) => s.open || Boolean(s.unlockAt && Date.now() >= Date.parse(s.unlockAt));

const formatTime = (iso) =>
  new Date(Date.parse(iso) + 5 * 3600000).toISOString().slice(0, 16).replace("T", " ");

// "23:30" yoki "2026-12-31 00:00" (Toshkent vaqti)
function parseTime(text) {
  const m = /^(?:(\d{4}-\d{2}-\d{2})[ T])?(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!m || Number(m[2]) > 23 || Number(m[3]) > 59) return null;
  const today = new Date(Date.now() + 5 * 3600000).toISOString().slice(0, 10);
  let ms = Date.parse(`${m[1] || today}T${m[2].padStart(2, "0")}:${m[3]}:00+05:00`);
  if (Number.isNaN(ms)) return null;
  if (ms <= Date.now()) {
    if (m[1]) return null;
    ms += 86400000;
  }
  return new Date(ms).toISOString();
}

export default async (req) => {
  const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
  const CHAT_ID = process.env.TELEGRAM_CHAT_ID;
  if (!TOKEN || !CHAT_ID) {
    return json({ error: "TELEGRAM_BOT_TOKEN yoki TELEGRAM_CHAT_ID sozlanmagan" }, 500);
  }

  // Telegramdan kelgan so'rovni tekshirish uchun maxfiy kalit
  const secret = createHash("sha256").update("webhook:" + TOKEN).digest("hex");

  const api = async (method, body) => {
    const isForm = body instanceof FormData;
    const res = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, {
      method: "POST",
      headers: isForm ? undefined : { "Content-Type": "application/json" },
      body: isForm ? body : JSON.stringify(body)
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.description || "Telegram xatosi");
    return data;
  };
  const say = (text) =>
    api("sendMessage", { chat_id: CHAT_ID, text, parse_mode: "HTML", reply_markup: KEYBOARD });

  const url = new URL(req.url);

  try {
    if (req.method === "GET") {
      if (url.searchParams.get("setup") === "webhook") {
        const base = process.env.URL || url.origin;
        await api("setWebhook", {
          url: `${base}/.netlify/functions/telegram-reply`,
          secret_token: secret,
          allowed_updates: ["message"]
        });
        await api("setMyCommands", { commands: COMMANDS });
        return json({ ok: true, message: "Bot ulandi" });
      }
      const state = await readState();
      return json({ isOpen: isOpen(state), unlockAt: state.unlockAt });
    }

    if (req.method !== "POST") return json({ error: "Faqat GET va POST" }, 405);

    const body = await req.json();

    // 1. Telegram bot buyruqlari
    if (body.update_id !== undefined) {
      if (req.headers.get("x-telegram-bot-api-secret-token") !== secret) {
        return json({ error: "Ruxsat yo'q" }, 403);
      }
      const msg = body.message;
      if (!msg || String(msg.chat.id) !== String(CHAT_ID)) return json({ ok: true });
      const text = (msg.text || "").trim();

      if (text === "/lock" || text === "🔒 Qulflash") {
        await writeState({ open: false, unlockAt: null });
        await say("🔒 <b>Sayt qulflandi.</b> Siz ochmaguningizcha yopiq turadi.");
      } else if (text === "/open" || text === "✅ Ochish") {
        await writeState({ open: true, unlockAt: null });
        await say("✅ <b>Sayt ochildi!</b>");
      } else if (text === "⏰ 00:00 da ochish" || text.startsWith("/settime")) {
        const unlockAt = parseTime(text.startsWith("/settime") ? text.slice(8) : "00:00");
        if (!unlockAt) {
          await say("❌ Format: <code>/settime 23:30</code> yoki <code>/settime 2026-12-31 00:00</code> (kelajakdagi vaqt)");
        } else {
          await writeState({ open: false, unlockAt });
          await say(`⏰ Sayt qulflandi va <b>${formatTime(unlockAt)}</b> da o'zi ochiladi.`);
        }
      } else if (text === "/status" || text === "ℹ️ Holat") {
        const s = await readState();
        await say(
          isOpen(s) ? "✅ Sayt <b>ochiq</b>"
            : s.unlockAt ? `⏰ Qulflangan, <b>${formatTime(s.unlockAt)}</b> da ochiladi`
              : "🔒 Sayt <b>qulflangan</b>"
        );
      } else {
        await say(HELP);
      }
      return json({ ok: true });
    }

    // 2. Saytdan keladigan xabarlar (faqat sayt ochiq bo'lsa)
    if (!isOpen(await readState())) return json({ error: "Sayt qulflangan" }, 403);

    if (body.type === "opened") {
      await say("✨ <b>Durdona syurprizni ochdi!</b>\nHozir maktubni o'qiyapti... 🌹");
    } else if (body.type === "yes") {
      await say("💍 <b>DURDONA «HA, SEVAMAN!» DEB JAVOB BERDI!</b> 🌹✨");
    } else if (body.type === "dreams") {
      const list = (body.dreams || []).map((d, i) => `${i + 1}. ${escapeHtml(d)}`).join("\n");
      await say(`🌙 <b>Durdona tanlagan orzular:</b>\n\n${list || "Hech biri tanlanmadi"}`);
    } else {
      const message = String(body.message || "").trim();
      if (!message && !body.photoBase64) return json({ error: "Xabar yoki rasm bo'sh" }, 400);
      if (message) await say(`💌 <b>Durdonadan javob:</b>\n\n«${escapeHtml(message)}»`);
      if (body.photoBase64) {
        const form = new FormData();
        form.append("chat_id", String(CHAT_ID));
        form.append("caption", "📸 Durdonadan rasm 🌹");
        form.append(
          "photo",
          new Blob([Buffer.from(body.photoBase64, "base64")], { type: body.photoMime || "image/jpeg" }),
          body.photoName || "rasm.jpg"
        );
        await api("sendPhoto", form);
      }
    }
    return json({ ok: true });
  } catch (err) {
    console.error(err);
    return json({ error: "Server xatosi" }, 500);
  }
};

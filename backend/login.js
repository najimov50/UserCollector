const readline = require("readline");
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const dotenv = require("dotenv");
const { TelegramClient, Api } = require("telegram");
const { StringSession } = require("telegram/sessions");

dotenv.config();

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = (query) => new Promise((resolve) => rl.question(query, resolve));

async function main() {
  console.log("=========================================");
  console.log("   TELEGRAM HISOBIGA KIRISH (LOGIN)     ");
  console.log("=========================================");

  const apiId = parseInt(process.env.TELEGRAM_API_ID);
  const apiHash = process.env.TELEGRAM_API_HASH;

  if (!apiId || !apiHash) {
    console.error("XATOLIK: .env faylida TELEGRAM_API_ID yoki TELEGRAM_API_HASH topilmadi!");
    process.exit(1);
  }

  console.log("Telegram serverlariga ulanilmoqda...");
  const client = new TelegramClient(new StringSession(""), apiId, apiHash, { connectionRetries: 3 });
  await client.connect();

  const phone = await ask("\nTelefon raqamingizni kiriting (masalan, +998901234567): ");
  console.log("Kod yuborilmoqda...");
  const { phoneCodeHash } = await client.sendCode({ apiId, apiHash }, phone.trim());
  console.log("Tasdiqlash kodi Telegram ilovangizga yuborildi!");

  const code = await ask("Telegramdan kelgan kodni kiriting: ");

  try {
    await client.invoke(
      new Api.auth.SignIn({
        phoneNumber: phone.trim(),
        phoneCodeHash,
        phoneCode: code.trim(),
      })
    );
  } catch (err) {
    if (err.errorMessage === "SESSION_PASSWORD_NEEDED") {
      const password = await ask("Hisobingizda 2FA yoqilgan. Ikki bosqichli parolingizni kiriting: ");
      await client.signInWithPassword({ apiId, apiHash }, { password: async () => password.trim() });
    } else {
      throw err;
    }
  }

  const sessionString = client.session.save();
  const me = await client.getMe();
  const userName = me.username ? `@${me.username}` : `${me.firstName || ""} ${me.lastName || ""}`.trim();
  console.log(`\nTabriklaymiz! ${userName} hisobiga muvaffaqiyatli ulandingiz!`);

  // .env fayliga saqlash
  const envPath = path.join(__dirname, ".env");
  if (fs.existsSync(envPath)) {
    let envContent = fs.readFileSync(envPath, "utf-8");
    if (envContent.includes("TELEGRAM_SESSION=")) {
      envContent = envContent.replace(/TELEGRAM_SESSION=.*/, `TELEGRAM_SESSION=${sessionString}`);
    } else {
      envContent += `\nTELEGRAM_SESSION=${sessionString}`;
    }
    fs.writeFileSync(envPath, envContent, "utf-8");
    console.log("OK: .env fayliga TELEGRAM_SESSION saqlandi.");
  }

  // MongoDB bazasiga saqlash
  try {
    const mongoUri = process.env.MONGODB_URI;
    if (mongoUri) {
      await mongoose.connect(mongoUri);
      const SessionSchema = new mongoose.Schema({ key: String, sessionString: String, telegramUserId: String });
      const TelegramSession = mongoose.models.TelegramSession || mongoose.model("TelegramSession", SessionSchema);
      const Group = mongoose.models.Group || mongoose.model("Group", new mongoose.Schema({}, { strict: false }));
      const Member = mongoose.models.Member || mongoose.model("Member", new mongoose.Schema({}, { strict: false }));

      // Yangi hisob ulanganda eski hisob guruh va a'zolari tozalanishi kerak
      await Group.deleteMany({});
      await Member.deleteMany({});

      await TelegramSession.findOneAndUpdate(
        { key: "telegram_session" },
        { sessionString, telegramUserId: me.id.toString() },
        { upsert: true, new: true }
      );
      console.log("OK: MongoDB bazasiga yangi sessiya saqlandi va eski hisob ma'lumotlari tozalandi.");
      await mongoose.disconnect();
    }
  } catch (e) {
    console.warn("MongoDB-ga saqlashda xatolik (muammo emas):", e.message);
  }

  console.log("\nEndi serveringiz to'liq real rejimda ishlaydi!");
  rl.close();
  process.exit(0);
}

main().catch((err) => {
  console.error("\nXatolik yuz berdi:", err.message);
  rl.close();
  process.exit(1);
});

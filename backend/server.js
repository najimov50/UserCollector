const express = require("express");
const cors = require("cors");
const dotenv = require("dotenv");
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const PDFDocument = require("pdfkit");
const { TelegramClient, Api } = require("telegram");
const { StringSession } = require("telegram/sessions");

dotenv.config();

process.on("unhandledRejection", (reason) => {
  if (
    reason &&
    reason.message &&
    (reason.message.includes("TIMEOUT") || reason.message.includes("Disconnecting"))
  ) {
    return;
  }
  console.warn("Unhandled Rejection:", reason?.message || reason);
});

const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Qurilmani aniqlash middleware: Har bir brauzer/qurilma o'zining x-device-id sarlavhasini yuboradi
app.use((req, res, next) => {
  const devId =
    req.headers["x-device-id"] ||
    req.query.deviceId ||
    req.body?.deviceId ||
    "default_device";
  req.deviceId = String(devId).trim() || "default_device";
  next();
});

const PORT = process.env.PORT || 4000;
const MONGODB_URI =
  process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/telegram_group_manager";

// ========================================================
// 1. MONGODB ULANISHI VA MODELLAR
// ========================================================
let isDbConnected = false;

mongoose
  .connect(MONGODB_URI)
  .then(async () => {
    isDbConnected = true;
    console.log("OK: MongoDB bazasiga muvaffaqiyatli ulandi");
    await initDbMigration();
    autoEnrichRegionGroups().catch((e) => console.warn("AutoEnrich xatosi:", e.message));
    // Tizim har safar ishga tushganda saqlangan Telegram sessiyalarini tekshirish
    verifyAllActiveSessions().catch((e) =>
      console.warn("Startup sessiya tekshiruv xatosi:", e.message)
    );
  })
  .catch((err) => {
    isDbConnected = false;
    console.warn("MongoDB ulanish xatosi:", err.message);
  });

mongoose.connection.on("connected", () => (isDbConnected = true));
mongoose.connection.on("disconnected", () => (isDbConnected = false));

// A'zolar modeli (Har bir a'zo qurilma va hisob uchun mustaqil saqlanadi)
const MemberSchema = new mongoose.Schema(
  {
    deviceId: { type: String, required: true, default: "default_device", index: true },
    userId: { type: String, required: true, index: true },
    groupId: { type: String, required: true, index: true },
    groupIds: { type: [String], default: [], index: true },
    telegramUserId: { type: String, default: "", index: true },
    groupTitle: { type: String, default: "" },
    groupTitles: { type: [String], default: [] },
    firstName: { type: String, default: "" },
    lastName: { type: String, default: "" },
    username: { type: String, default: null, index: true },
    phone: { type: String, default: null, index: true },
    category: {
      type: String,
      enum: ["username", "phone", "hidden"],
      required: true,
      index: true,
    },
    isBot: { type: Boolean, default: false },
    scrapedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);
MemberSchema.index({ deviceId: 1, userId: 1, telegramUserId: 1 }, { unique: true });
const Member = mongoose.models.Member || mongoose.model("Member", MemberSchema);

// Guruhlar modeli (Har bir guruh qurilma va hisob uchun mustaqil saqlanadi)
const GroupSchema = new mongoose.Schema(
  {
    deviceId: { type: String, required: true, default: "default_device", index: true },
    telegramId: { type: String, required: true, index: true },
    telegramUserId: { type: String, default: "", index: true },
    name: { type: String, required: true },
    type: { type: String, default: "supergroup" },
    memberVisibility: { type: String, default: "visible" },
    membersCount: { type: Number, default: 0 },
    collectedCount: { type: Number, default: 0 },
    lastSyncedAt: { type: Date, default: null },
    limitationMessage: { type: String, default: null },
  },
  { timestamps: true }
);
GroupSchema.index({ deviceId: 1, telegramId: 1, telegramUserId: 1 }, { unique: true });
const Group = mongoose.models.Group || mongoose.model("Group", GroupSchema);

// Telegram Hisoblar modeli (Har bir qurilmaning Telegram hisobi alohida muhitda saqlanadi)
const TelegramAccountSchema = new mongoose.Schema(
  {
    deviceId: { type: String, required: true, default: "default_device", index: true },
    telegramUserId: { type: String, required: true, index: true },
    phone: { type: String, default: "" },
    accountName: { type: String, default: "" },
    sessionString: { type: String, required: true },
    lastConnectedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);
TelegramAccountSchema.index({ deviceId: 1, telegramUserId: 1 }, { unique: true });
const TelegramAccount =
  mongoose.models.TelegramAccount || mongoose.model("TelegramAccount", TelegramAccountSchema);

// Qurilma Bog'lanishi modeli (Qaysi qurilma qaysi Telegram hisobiga ulangan)
const DeviceSessionSchema = new mongoose.Schema(
  {
    deviceId: { type: String, required: true, unique: true, index: true },
    telegramUserId: { type: String, default: "", index: true },
  },
  { timestamps: true }
);
const DeviceSession =
  mongoose.models.DeviceSession || mongoose.model("DeviceSession", DeviceSessionSchema);

// Eski Sessiya modeli (Migratsiya va moslik uchun)
const SessionSchema = new mongoose.Schema({
  key: { type: String, unique: true, default: "telegram_session" },
  sessionString: { type: String, required: true },
  telegramUserId: { type: String, default: "" },
});
const TelegramSession =
  mongoose.models.TelegramSession || mongoose.model("TelegramSession", SessionSchema);

// MongoDB ulanishini kutish yordamchisi
async function waitForDb() {
  if (isDbConnected) return;
  return new Promise((resolve) => {
    if (isDbConnected) return resolve();
    mongoose.connection.once("connected", resolve);
    setTimeout(resolve, 4000);
  });
}

// Bazani eski yagona indekslardan tozalash va hisobga migratsiya qilish
async function initDbMigration() {
  try {
    try {
      await Group.collection.dropIndex("telegramId_1");
    } catch {}
    try {
      await Group.collection.dropIndex("telegramId_1_telegramUserId_1");
    } catch {}
    try {
      await Group.collection.createIndex({ deviceId: 1, telegramId: 1, telegramUserId: 1 }, { unique: true });
    } catch {}
    try {
      await Member.collection.dropIndex("userId_1_groupId_1");
    } catch {}
    try {
      await Member.collection.dropIndex("userId_1_groupId_1_telegramUserId_1");
    } catch {}
    try {
      await Member.collection.dropIndex("userId_1");
    } catch {}
    try {
      await Member.collection.dropIndex("userId_1_telegramUserId_1");
    } catch {}
    try {
      await Member.collection.createIndex({ deviceId: 1, userId: 1, telegramUserId: 1 }, { unique: true });
    } catch {}
    try {
      await TelegramAccount.collection.dropIndex("telegramUserId_1");
    } catch {}
    try {
      await TelegramAccount.collection.createIndex({ deviceId: 1, telegramUserId: 1 }, { unique: true });
    } catch {}

    // Mavjud hujjatlarga default_device qo'yish
    await TelegramAccount.updateMany(
      { $or: [{ deviceId: { $exists: false } }, { deviceId: "" }, { deviceId: null }] },
      { $set: { deviceId: "default_device" } }
    );
    await Group.updateMany(
      { $or: [{ deviceId: { $exists: false } }, { deviceId: "" }, { deviceId: null }] },
      { $set: { deviceId: "default_device" } }
    );
    await Member.updateMany(
      { $or: [{ deviceId: { $exists: false } }, { deviceId: "" }, { deviceId: null }] },
      { $set: { deviceId: "default_device" } }
    );

    const legacySession = await TelegramSession.findOne({ key: "telegram_session" });
    if (legacySession && legacySession.sessionString) {
      const legacyUserId = legacySession.telegramUserId || "default_user";
      await TelegramAccount.findOneAndUpdate(
        { deviceId: "default_device", telegramUserId: legacyUserId },
        {
          deviceId: "default_device",
          telegramUserId: legacyUserId,
          sessionString: legacySession.sessionString,
          accountName: "Asosiy hisob",
          lastConnectedAt: new Date(),
        },
        { upsert: true }
      );
      await DeviceSession.findOneAndUpdate(
        { deviceId: "default_device" },
        { deviceId: "default_device", telegramUserId: legacyUserId },
        { upsert: true }
      );
      await Group.updateMany(
        { $or: [{ telegramUserId: { $exists: false } }, { telegramUserId: "" }, { telegramUserId: null }] },
        { $set: { telegramUserId: legacyUserId, deviceId: "default_device" } }
      );
      await Member.updateMany(
        { $or: [{ telegramUserId: { $exists: false } }, { telegramUserId: "" }, { telegramUserId: null }] },
        { $set: { telegramUserId: legacyUserId, deviceId: "default_device" } }
      );
    }
  } catch (err) {
    console.warn("initDbMigration ogohlantirish:", err.message);
  }
}

// Har bir qurilma va hisob uchun a'zolar unikal ID-lari keshi (cacheKey: `${deviceId}:${telegramUserId}`)
const accountUserIdsCache = new Map();

function getUserIdsCache(deviceId, telegramUserId) {
  if (!telegramUserId) return new Set();
  const cacheKey = `${deviceId || "default_device"}:${telegramUserId}`;
  let set = accountUserIdsCache.get(cacheKey);
  if (!set) {
    set = new Set();
    accountUserIdsCache.set(cacheKey, set);
  }
  return set;
}

async function ensureUserIdsCache(deviceId, telegramUserId) {
  if (!telegramUserId) return;
  if (!isDbConnected) await waitForDb();
  try {
    const devId = deviceId || "default_device";
    const cacheKey = `${devId}:${telegramUserId}`;
    const docs = await Member.find({ deviceId: devId, telegramUserId }, { userId: 1, _id: 0 }).lean();
    const set = new Set();
    for (const d of docs) {
      if (d.userId) set.add(d.userId);
    }
    accountUserIdsCache.set(cacheKey, set);
    console.log(`OK: [Device: ${devId}, Akkount: ${telegramUserId}] Xotiraga ${set.size} ta a'zoning unikal ID-lari yuklandi.`);
  } catch (err) {
    console.warn(`ensureUserIdsCache (${deviceId}, ${telegramUserId}) ogohlantirish:`, err.message);
  }
}

// ========================================================
// 2. MULTI-DEVICE & MULTI-ACCOUNT CLIENT POOL
// ========================================================
// deviceId:telegramUserId -> TelegramClient
const clientPool = new Map();
// deviceId:telegramUserId -> oxirgi muvaffaqiyatli tekshirilgan vaqt (ms)
const sessionVerifiedAt = new Map();
// deviceId -> { client, phone, phoneCodeHash }
const pendingAuthMap = new Map();

const SESSION_RECHECK_INTERVAL_MS = 15000;

function isSessionRevokedError(err) {
  if (!err) return false;
  const msg = String(err.errorMessage || err.message || err).toUpperCase();
  return (
    msg.includes("AUTH_KEY_UNREGISTERED") ||
    msg.includes("AUTH_KEY_INVALID") ||
    msg.includes("AUTH_KEY_PERM_EMPTY") ||
    msg.includes("AUTH_KEY_DUPLICATED") ||
    msg.includes("SESSION_REVOKED") ||
    msg.includes("SESSION_EXPIRED") ||
    msg.includes("USER_DEACTIVATED") ||
    msg.includes("UNAUTHORIZED") ||
    err.code === 401
  );
}

async function invalidateDeadSession(deviceId, telegramUserId) {
  if (!deviceId || !telegramUserId) return;
  const poolKey = `${deviceId}:${telegramUserId}`;
  sessionVerifiedAt.delete(poolKey);
  const client = clientPool.get(poolKey);
  if (client) {
    try {
      await client.disconnect();
    } catch {}
    clientPool.delete(poolKey);
  }
  if (!isDbConnected) return;
  try {
    await DeviceSession.updateMany(
      { deviceId, telegramUserId },
      { $set: { telegramUserId: "" } }
    );
    await TelegramAccount.deleteOne({ deviceId, telegramUserId });
    console.log(
      `⚠️ [Device: ${deviceId}, Akkount: ${telegramUserId}] Sessiya bekor qilingan (chiqarib yuborilgan) — bazadan tozalandi.`
    );
  } catch (err) {
    console.warn("invalidateDeadSession xatosi:", err.message);
  }
}

async function getDeviceTelegramUserId(deviceId = "default_device") {
  if (!isDbConnected) await waitForDb();
  if (!isDbConnected) return null;

  try {
    const devSession = await DeviceSession.findOne({ deviceId });
    const telegramUserId = devSession?.telegramUserId;
    if (telegramUserId && telegramUserId.trim()) {
      return telegramUserId.trim();
    }
    return null;
  } catch {
    return null;
  }
}

async function getClientForAccount(account, deviceId = "default_device") {
  if (!account || !account.sessionString) return null;
  const apiId = parseInt(process.env.TELEGRAM_API_ID);
  const apiHash = process.env.TELEGRAM_API_HASH;
  if (!apiId || !apiHash) return null;

  const devId = deviceId || account.deviceId || "default_device";
  const poolKey = `${devId}:${account.telegramUserId}`;
  const existing = clientPool.get(poolKey);
  if (existing && existing.connected) {
    return existing;
  }

  try {
    const session = new StringSession(account.sessionString);
    const client = new TelegramClient(session, apiId, apiHash, { connectionRetries: 3 });
    await client.connect();
    clientPool.set(poolKey, client);
    return client;
  } catch (err) {
    console.warn(`[Device: ${devId}, Akkount: ${account.telegramUserId}] TelegramClient ulanish xatosi:`, err.message);
    clientPool.delete(poolKey);
    if (isSessionRevokedError(err)) {
      await invalidateDeadSession(devId, account.telegramUserId);
    }
    return null;
  }
}

async function verifyAccountSession(account, deviceId = "default_device", { force = false } = {}) {
  if (!account || !account.sessionString) {
    return { valid: false, revoked: true, client: null, me: null };
  }
  const devId = deviceId || account.deviceId || "default_device";
  const poolKey = `${devId}:${account.telegramUserId}`;
  const lastVerified = sessionVerifiedAt.get(poolKey) || 0;
  const existingClient = clientPool.get(poolKey);

  if (!force && existingClient && existingClient.connected && Date.now() - lastVerified < SESSION_RECHECK_INTERVAL_MS) {
    return { valid: true, revoked: false, client: existingClient, me: null };
  }

  const client = await getClientForAccount(account, devId);
  if (!client) {
    const stillExists = await TelegramAccount.exists({ deviceId: devId, telegramUserId: account.telegramUserId }).catch(() => true);
    return { valid: false, revoked: !stillExists, client: null, me: null };
  }

  try {
    const isAuthed = await client.isUserAuthorized();
    if (!isAuthed) {
      await invalidateDeadSession(devId, account.telegramUserId);
      return { valid: false, revoked: true, client: null, me: null };
    }
  } catch (authErr) {
    console.warn(`[${devId}] isUserAuthorized xato:`, authErr.message);
    if (isSessionRevokedError(authErr)) {
      await invalidateDeadSession(devId, account.telegramUserId);
      return { valid: false, revoked: true, client: null, me: null };
    }
    sessionVerifiedAt.delete(poolKey);
    return { valid: false, revoked: false, client: null, me: null };
  }

  try {
    const me = await client.getMe();
    if (!me) {
      await invalidateDeadSession(devId, account.telegramUserId);
      return { valid: false, revoked: true, client: null, me: null };
    }
    sessionVerifiedAt.set(poolKey, Date.now());
    return { valid: true, revoked: false, client, me };
  } catch (meErr) {
    console.warn(`[${devId}] getMe xato:`, meErr.message);
    if (isSessionRevokedError(meErr)) {
      await invalidateDeadSession(devId, account.telegramUserId);
      return { valid: false, revoked: true, client: null, me: null };
    }
    sessionVerifiedAt.delete(poolKey);
    return { valid: false, revoked: false, client: null, me: null };
  }
}

// Server har safar ishga tushganda barcha ulanilgan Telegram hisoblarni real tekshirish
async function verifyAllActiveSessions() {
  if (!isDbConnected) return;
  try {
    const accounts = await TelegramAccount.find({});
    console.log(`🔍 [Startup Check] ${accounts.length} ta saqlangan Telegram sessiya tekshirilmoqda...`);

    for (const acc of accounts) {
      const devId = acc.deviceId || "default_device";
      const res = await verifyAccountSession(acc, devId, { force: true });
      if (res.valid) {
        console.log(`✅ [Startup Check] [${devId}] ${acc.accountName || acc.telegramUserId} ulangan.`);
      } else {
        console.log(`❌ [Startup Check] [${devId}] ${acc.accountName || acc.telegramUserId} uzilgan/chiqarilgan.`);
      }
    }

    // Ortiqcha yoki mavjud bo'lmagan hisobga bog'langan DeviceSession larni tozalash
    const deviceSessions = await DeviceSession.find({ telegramUserId: { $ne: "" } });
    for (const ds of deviceSessions) {
      if (!ds.telegramUserId) continue;
      const exists = await TelegramAccount.exists({
        deviceId: ds.deviceId,
        telegramUserId: ds.telegramUserId,
      });
      if (!exists) {
        await DeviceSession.updateOne({ _id: ds._id }, { $set: { telegramUserId: "" } });
        console.log(`🧹 [Startup Check] [${ds.deviceId}] Yaroqsiz DeviceSession tozalandi.`);
      }
    }

    // Faqat guruhlar saqlanishi uchun oldin yig'ilib qolgan kanallarni tozalash
    await RegionGroup.deleteMany({ type: "channel" }).catch(() => {});
  } catch (err) {
    console.warn("verifyAllActiveSessions xatosi:", err.message);
  }
}

async function getClientForDevice(deviceId = "default_device") {
  const telegramUserId = await getDeviceTelegramUserId(deviceId);
  if (!telegramUserId) return null;

  try {
    const account = await TelegramAccount.findOne({ deviceId, telegramUserId });
    if (!account || !account.sessionString) return null;

    const client = await getClientForAccount(account, deviceId);
    if (!client) return null;

    return { client, telegramUserId, account };
  } catch (err) {
    console.warn(`[Device: ${deviceId}] getClientForDevice xatosi:`, err.message);
    return null;
  }
}

async function checkUserbotStatus(deviceId = "default_device") {
  try {
    const telegramUserId = await getDeviceTelegramUserId(deviceId);
    if (!telegramUserId) {
      return { status: "disconnected", accountName: null, telegramUserId: null, error: null };
    }

    const account = await TelegramAccount.findOne({ deviceId, telegramUserId });
    if (!account || !account.sessionString) {
      await DeviceSession.updateMany(
        { deviceId, telegramUserId },
        { $set: { telegramUserId: "" } }
      ).catch(() => {});
      return { status: "disconnected", accountName: null, telegramUserId: null, error: null };
    }

    const verify = await verifyAccountSession(account, deviceId);
    if (!verify.valid) {
      return {
        status: "disconnected",
        accountName: null,
        telegramUserId: null,
        phone: "",
        error: null,
      };
    }

    let name = account.accountName || "Telegram Foydalanuvchisi";
    if (verify.me) {
      name = verify.me.username
        ? `@${verify.me.username}`
        : [verify.me.firstName, verify.me.lastName].filter(Boolean).join(" ") || "Telegram Foydalanuvchisi";

      await TelegramAccount.updateOne(
        { deviceId, telegramUserId },
        { accountName: name, lastConnectedAt: new Date() }
      );
    }

    return {
      status: "connected",
      accountName: name,
      telegramUserId,
      phone: account.phone || verify.me?.phone || "",
      lastConnectedAt: (account.lastConnectedAt || new Date()).toISOString(),
      error: null,
    };
  } catch (err) {
    return { status: "error", accountName: null, telegramUserId: null, error: err.message };
  }
}

// ========================================================
// 3. API ROUTER VA ASOSIY FUNKSIYALAR
// ========================================================
const router = express.Router();

// Helper: Guruh identifikatorini (MongoDB _id yoki Telegram ID yoki nomini) bazadagi barcha mumkin bo'lgan ID larga o'tkazish
async function resolveGroupTargetIds(groupId, telegramUserId = "", deviceId = "") {
  if (!groupId || groupId === "all") return null;
  const raw = String(groupId).trim();
  if (!raw || raw === "all") return null;

  const idSet = new Set([raw]);
  try {
    const scope = {};
    if (deviceId) scope.deviceId = deviceId;
    if (telegramUserId) scope.telegramUserId = telegramUserId;

    if (mongoose.Types.ObjectId.isValid(raw)) {
      const grp = await Group.findOne({ ...scope, _id: raw }).lean();
      if (grp && grp.telegramId) {
        idSet.add(String(grp.telegramId));
      }
    }
    const grpByTg = await Group.findOne({ ...scope, telegramId: raw }).lean();
    if (grpByTg && grpByTg._id) {
      idSet.add(grpByTg._id.toString());
    }
    if (raw.startsWith("-100")) {
      idSet.add(raw.slice(4));
    } else if (/^\d+$/.test(raw)) {
      idSet.add("-100" + raw);
    }
  } catch (err) {
    // continue
  }

  return Array.from(idSet);
}

// Helper: Mongo so'rovini hisob va parametrlar bo'yicha filtrlash
function buildQuery(targetGroupIds, filterType, search, telegramUserId = "", deviceId = "") {
  const q = {};
  if (deviceId) {
    q.deviceId = deviceId;
  }
  if (telegramUserId) {
    q.telegramUserId = telegramUserId;
  }
  if (targetGroupIds) {
    const list = Array.isArray(targetGroupIds) ? targetGroupIds : [targetGroupIds];
    const validList = list.filter((id) => id && id !== "all");
    if (validList.length > 0) {
      q.$or = [
        { groupId: { $in: validList } },
        { groupIds: { $in: validList } },
      ];
    }
  }
  if (filterType === "username") {
    q.category = "username";
  } else if (filterType === "phone") {
    q.category = "phone";
  } else if (filterType === "hidden") {
    q.category = "hidden";
  }
  if (search && search.trim()) {
    const s = search.trim();
    const searchConditions = [
      { firstName: { $regex: s, $options: "i" } },
      { lastName: { $regex: s, $options: "i" } },
      { username: { $regex: s, $options: "i" } },
      { phone: { $regex: s, $options: "i" } },
      { userId: { $regex: s, $options: "i" } },
    ];
    if (q.$or) {
      q.$and = [{ $or: q.$or }, { $or: searchConditions }];
      delete q.$or;
    } else {
      q.$or = searchConditions;
    }
  }
  return q;
}

// ----------------- TELEGRAM STATUS & STATS -----------------
router.get("/telegram/status", async (req, res) => {
  const userbot = await checkUserbotStatus(req.deviceId);
  res.json({ userbot });
});

router.post("/telegram/userbot/connect", async (req, res) => {
  const status = await checkUserbotStatus(req.deviceId);
  if (status.status === "connected") {
    return res.json({ message: "Telegram hisobingiz allaqachon ulangan!", status: "connected" });
  }
  res.json({
    message: "Telegram hisobiga kirish sahifasi ochilmoqda...",
    authUrl: `http://localhost:4000/auth?deviceId=${encodeURIComponent(req.deviceId)}`,
    status: "disconnected",
  });
});

// Hisobdan to'liq chiqish:
// Telegram sessiyasini bekor qiladi (qurilmalar ro'yxatidan ham o'chiriladi) va bazadan sessiya o'chiriladi.
// Yig'ilgan a'zolar va guruhlar bazada saqlanib qoladi!
router.post("/telegram/userbot/disconnect", async (req, res) => {
  try {
    const deviceId = req.deviceId;
    if (isDbConnected) {
      const activeUserId = await getDeviceTelegramUserId(deviceId);
      if (activeUserId) {
        const poolKey = `${deviceId}:${activeUserId}`;
        sessionVerifiedAt.delete(poolKey);
        const client = clientPool.get(poolKey);
        if (client) {
          try {
            // Telegram serveridan sessiyani bekor qilish (qurilmalar ro'yxatidan o'chirish)
            await client.invoke(new Api.auth.LogOut());
          } catch (logoutErr) {
            console.warn(`[${deviceId}] auth.LogOut xatosi:`, logoutErr.message);
          }
          try {
            await client.disconnect();
          } catch {}
          clientPool.delete(poolKey);
        }
        // Bazadan sessiya ma'lumotlarini o'chirish (qayta kirish uchun yangi kod kerak bo'ladi)
        try {
          await TelegramAccount.deleteOne({ deviceId, telegramUserId: activeUserId });
        } catch {}
      }
      await DeviceSession.findOneAndUpdate(
        { deviceId },
        { telegramUserId: "" },
        { upsert: true }
      );
    }
    res.json({
      success: true,
      message: "Telegram hisobidan to'liq chiqildi. Sessiya qurilmalar ro'yxatidan o'chirildi. To'plangan a'zolar bazada saqlanib qoldi.",
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Faqat JORIY QURILMAGA tegishli Telegram hisoblari ro'yxati (har birining real sessiyasini tekshirgan holda)
router.get("/telegram/accounts", async (req, res) => {
  try {
    if (!isDbConnected) await waitForDb();
    if (!isDbConnected) return res.json({ accounts: [] });

    const deviceId = req.deviceId;

    // Faqat shu qurilmada ulanilgan hisoblarni topamiz
    const accounts = await TelegramAccount.find({ deviceId }).sort({ lastConnectedAt: -1 });

    // Har bir hisobning sessiyasi Telegramda hali ham aktivmi tekshiramiz
    const verifiedList = [];
    for (const acc of accounts) {
      const verifyRes = await verifyAccountSession(acc, deviceId, { force: true });
      if (verifyRes.revoked) {
        // Chiqarib yuborilgan / yaroqsiz sessiya bazadan allaqachon tozalandi — ro'yxatda ko'rsatmaymiz
        continue;
      }
      verifiedList.push({ acc, isConnected: verifyRes.valid });
    }

    const activeUserId = await getDeviceTelegramUserId(deviceId);

    const enhanced = await Promise.all(
      verifiedList.map(async ({ acc, isConnected }) => {
        const [membersCount, groupsCount] = await Promise.all([
          Member.countDocuments({ deviceId, telegramUserId: acc.telegramUserId }),
          Group.countDocuments({ deviceId, telegramUserId: acc.telegramUserId, type: { $ne: "channel" } }),
        ]);
        return {
          telegramUserId: acc.telegramUserId,
          phone: acc.phone || "",
          accountName: acc.accountName || "Telegram Foydalanuvchisi",
          lastConnectedAt: acc.lastConnectedAt ? acc.lastConnectedAt.toISOString() : null,
          isActive: Boolean(isConnected && acc.telegramUserId === activeUserId),
          membersCount,
          groupsCount,
        };
      })
    );

    res.json({ accounts: enhanced });
  } catch (err) {
    res.status(500).json({ error: err.message, accounts: [] });
  }
});

// Avval saqlangan hisobga darhol o'tish (SMS kodi so'ramasdan)
// DIQQAT: Faqat joriy qurilmada saqlangan hisoblarni almashtirishga ruxsat beriladi
router.post("/telegram/switch-account", async (req, res) => {
  try {
    const { telegramUserId } = req.body;
    const deviceId = req.deviceId;

    if (!telegramUserId) {
      return res.status(400).json({ success: false, error: "Hisob ID ko'rsatilmadi" });
    }

    if (!isDbConnected) await waitForDb();

    // Faqat JORIY QURILMAGA tegishli hisobni qidirish
    const account = await TelegramAccount.findOne({ deviceId, telegramUserId });
    if (!account || !account.sessionString) {
      return res.status(404).json({ success: false, error: "Tanlangan hisob bu qurilmada topilmadi. Avval telefon raqam orqali kiring." });
    }

    const verifyRes = await verifyAccountSession(account, deviceId, { force: true });
    if (!verifyRes.valid || !verifyRes.client) {
      return res.status(401).json({
        success: false,
        error: "Sessiya muddati tugagan yoki chiqarib yuborilgan. Iltimos, telefon raqami orqali qayta kiring.",
      });
    }

    const client = verifyRes.client;

    // Qurilmani ushbu hisobga bog'lash
    await DeviceSession.findOneAndUpdate(
      { deviceId },
      { deviceId, telegramUserId },
      { upsert: true }
    );

    // Keshni xotiraga tayyorlash
    ensureUserIdsCache(deviceId, telegramUserId).catch(() => {});

    // Guruhlarni fonda yangilash
    syncGroupsList(client, telegramUserId, deviceId).catch(() => {});

    res.json({
      success: true,
      message: `${account.accountName || "Hisob"} ga muvaffaqiyatli ulandi!`,
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ushbu qurilmadan saqlangan hisobni o'chirish
router.delete("/telegram/accounts/:telegramUserId", async (req, res) => {
  try {
    const { telegramUserId } = req.params;
    const deviceId = req.deviceId;

    if (!telegramUserId) {
      return res.status(400).json({ success: false, error: "Hisob ID ko'rsatilmadi" });
    }

    if (!isDbConnected) await waitForDb();
    await TelegramAccount.deleteOne({ deviceId, telegramUserId });

    const activeUserId = await getDeviceTelegramUserId(deviceId);
    if (activeUserId === telegramUserId) {
      await DeviceSession.findOneAndUpdate(
        { deviceId },
        { telegramUserId: "" },
        { upsert: true }
      );
      const poolKey = `${deviceId}:${telegramUserId}`;
      const client = clientPool.get(poolKey);
      if (client) {
        try {
          await client.disconnect();
        } catch {}
        clientPool.delete(poolKey);
      }
    }

    res.json({ success: true, message: "Hisob ushbu qurilmadan o'chirildi" });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.get("/dashboard/stats", async (req, res) => {
  const telegramUserId = await getDeviceTelegramUserId(req.deviceId);
  let userbot = { status: "disconnected", accountName: null, telegramUserId: null };
  let groupsCount = 0;
  let membersCount = 0;
  let lastSyncAt = null;

  if (telegramUserId) {
    const account = await TelegramAccount.findOne({ deviceId: req.deviceId, telegramUserId });
    userbot = await checkUserbotStatus(req.deviceId);
    if (account && !userbot.accountName) {
      userbot.accountName = account.accountName;
    }
  }

  // AGAR hisob ulanmagan yoki uzilgan bo'lsa, statistika 0 bo'lib turadi
  if (userbot.status === "connected" && telegramUserId && isDbConnected) {
    groupsCount = await Group.countDocuments({
      deviceId: req.deviceId,
      telegramUserId,
      type: { $ne: "channel" },
    });
    membersCount = await Member.countDocuments({ deviceId: req.deviceId, telegramUserId });
    const last = await Group.findOne({
      deviceId: req.deviceId,
      telegramUserId,
      lastSyncedAt: { $ne: null },
      type: { $ne: "channel" },
    }).sort({ lastSyncedAt: -1 });
    if (last) lastSyncAt = last.lastSyncedAt?.toISOString() || null;
  }

  res.json({
    userbotStatus: userbot.status,
    groupsCount,
    membersCount,
    lastSyncAt,
    userbotAccount: userbot.status === "connected" ? userbot.accountName : null,
  });
});

// ----------------- AUTH (Frontend uchun) -----------------
router.post("/auth/login", (req, res) => res.json({ ok: true }));
router.get("/auth/me", (req, res) => res.json({ authenticated: false }));
router.post("/auth/logout", (req, res) => res.json({ ok: true, loggedOut: true }));

// ========================================================
// 4. TELEGRAM GURUHLAR RO'YXATI VA HISOB IZOLYATSIYASI
// ========================================================
const activeJobs = new Map();

// FAQAT joriy qurilma va hisob uchun guruhlarni olish va yangilash
async function syncGroupsList(client, telegramUserId, deviceId = "default_device") {
  if (!client || !telegramUserId) return [];
  await waitForDb();
  if (!isDbConnected) return [];

  const devId = deviceId || "default_device";

  try {
    const dialogs = await client.getDialogs({ limit: 100 });
    const currentDialogIds = [];

    for (const d of dialogs) {
      if (d.isGroup) {
        const title = d.title || "Nomsiz guruh";
        const telegramId = d.id.toString();
        currentDialogIds.push(telegramId);

        const isHidden = Boolean(d.entity?.participantsHidden);
        const participantsCount = d.entity?.participantsCount || 0;

        await Group.findOneAndUpdate(
          { deviceId: devId, telegramId, telegramUserId },
          {
            deviceId: devId,
            telegramId,
            telegramUserId,
            name: title,
            type: d.isChannel ? "supergroup" : "group",
            memberVisibility: isHidden ? "hidden" : "visible",
            limitationMessage: isHidden
              ? "Guruh a'zolari ro'yxati yashiringan (xabarlar tarixi orqali yig'iladi)"
              : null,
            ...(participantsCount ? { membersCount: participantsCount } : {}),
          },
          { upsert: true, returnDocument: "after" }
        );
      }
    }

    // Faqat USHBU qurilma va hisob uchun endi a'zo bo'lmagan guruhlarni tozalash
    if (currentDialogIds.length > 0) {
      await Group.deleteMany({
        deviceId: devId,
        telegramUserId,
        $or: [{ telegramId: { $nin: currentDialogIds } }, { type: "channel" }],
      });
    }

    console.log(`OK: [Device: ${devId}, Hisob: ${telegramUserId}] uchun ${currentDialogIds.length} ta guruh sinxronlandi.`);
    return currentDialogIds;
  } catch (err) {
    console.warn("Guruhlar ro'yxatini sinxronlashda ogohlantirish:", err.message);
    return [];
  }
}

router.get("/groups", async (req, res) => {
  try {
    const telegramUserId = await getDeviceTelegramUserId(req.deviceId);
    const userbot = await checkUserbotStatus(req.deviceId);
    if (!telegramUserId || userbot.status !== "connected") {
      return res.json({ items: [], total: 0, page: 1, limit: 100 });
    }

    const { search = "", page = 1, limit = 100, refresh } = req.query;

    const count = isDbConnected
      ? await Group.countDocuments({ deviceId: req.deviceId, telegramUserId, type: { $ne: "channel" } })
      : 0;

    if (count === 0 || refresh === "true") {
      const clientData = await getClientForDevice(req.deviceId);
      if (clientData && clientData.client && (await clientData.client.isUserAuthorized())) {
        await syncGroupsList(clientData.client, telegramUserId, req.deviceId);
      }
    }

    if (!isDbConnected) {
      return res.json({ items: [], total: 0, page: 1, limit: 100 });
    }

    // Har bir guruh uchun yig'ilgan a'zolar sonini hisoblash (Faqat joriy qurilma va hisob uchun!)
    const memberCounts = await Member.aggregate([
      { $match: { deviceId: req.deviceId, telegramUserId } },
      { $group: { _id: "$groupId", count: { $sum: 1 } } },
    ]);
    const countMap = {};
    memberCounts.forEach((c) => {
      if (c._id) countMap[c._id] = c.count;
    });

    const q = { deviceId: req.deviceId, telegramUserId, type: { $ne: "channel" } };
    if (search && search.trim()) {
      q.name = { $regex: search.trim(), $options: "i" };
    }

    const groups = await Group.find(q)
      .sort({ updatedAt: -1 })
      .skip((page - 1) * limit)
      .limit(parseInt(limit));

    const total = await Group.countDocuments(q);

    res.json({
      items: groups.map((g) => {
        const collected = countMap[g.telegramId] || g.collectedCount || 0;
        const totalMembers = g.membersCount || collected || 0;
        return {
          id: g._id.toString(),
          name: g.name,
          telegramId: g.telegramId,
          type: g.type,
          memberVisibility: g.memberVisibility,
          membersCount: totalMembers,
          collectedCount: collected,
          lastSyncedAt: g.lastSyncedAt ? g.lastSyncedAt.toISOString() : null,
          limitationMessage: g.limitationMessage || null,
        };
      }),
      total,
      page: parseInt(page),
      limit: parseInt(limit),
    });
  } catch (err) {
    res.status(500).json({ error: err.message, items: [], total: 0 });
  }
});

// ========================================================
// 5. GURUHDAGI A'ZOLARNI CHUQUR VA TO'LIQ YIG'ISH MOTOR (HARVESTER)
// ========================================================
let isManualSyncAllRunning = false;
const activeSyncAll = new Map(); // telegramUserId -> { running: boolean, cancelRequested: boolean, currentJobId: string }

// Jarayonni to'xtatish imkonini beruvchi xavfsiz kutish yordamchisi
async function sleepCancellable(ms, isCancelled) {
  const step = 50;
  let elapsed = 0;
  while (elapsed < ms) {
    if (isCancelled && isCancelled()) return false;
    const toWait = Math.min(step, ms - elapsed);
    await new Promise((r) => setTimeout(r, toWait));
    elapsed += toWait;
  }
  return true;
}

// O'zbekiston telefon raqamini matn ichidan ajratib olish (e'lonlar va taksi guruhlari uchun)
function extractPhoneFromText(text) {
  if (!text || typeof text !== "string") return null;
  const cleaned = text.replace(/[\(\)\-\.\,]/g, " ");
  const match = cleaned.match(
    /(?:\+?998\s*)?(9[01345789]|88|77|33|50|55|20)\s*(\d{3})\s*(\d{2})\s*(\d{2})\b/
  );
  if (match) {
    return `998${match[1]}${match[2]}${match[3]}${match[4]}`;
  }
  return null;
}

// Yig'ilgan a'zolar paketini MongoDB ga xavfsiz yozish (har bir hisob uchun mustaqil saqlanadi)
async function saveUsersBatchToDb(usersList, telegramId, groupTitle, telegramUserId = "") {
  if (!isDbConnected || !usersList || usersList.length === 0 || !telegramUserId) return 0;

  const bulkOps = usersList.map((u) => {
    let category = "hidden";
    if (u.phone && String(u.phone).trim().length > 0) category = "phone";
    else if (u.username && String(u.username).trim().length > 0) category = "username";

    return {
      updateOne: {
        filter: { userId: u.id.toString(), telegramUserId }, // Ushbu hisob uchun unikal
        update: {
          $setOnInsert: {
            userId: u.id.toString(),
            telegramUserId,
            groupId: telegramId,
            groupTitle: groupTitle,
            firstName: u.firstName || "",
            lastName: u.lastName || "",
            username: u.username || null,
            phone: u.phone || null,
            category,
            isBot: Boolean(u.bot),
            scrapedAt: new Date(),
          },
          $addToSet: {
            groupIds: telegramId,
            groupTitles: groupTitle,
          },
        },
        upsert: true,
      },
    };
  });

  if (bulkOps.length > 0) {
    await Member.bulkWrite(bulkOps, { ordered: false });
    const userCache = getUserIdsCache(telegramUserId);
    for (const u of usersList) {
      if (u.id) userCache.add(u.id.toString());
    }
  }
  return bulkOps.length;
}

// Barcha usullar (Adminlar + Alifbo + Chuqur xabarlar tarixi) bilan a'zolarni to'liq yig'ish (har bir a'zo faqat 1 marta olinadi)
async function harvestAllGroupMembers(
  client,
  groupDocOrId,
  telegramUserId,
  onProgress = () => {},
  isCancelled = () => false
) {
  await waitForDb();
  await ensureUserIdsCache(telegramUserId);
  const collectedUserIdsCache = getUserIdsCache(telegramUserId);

  let telegramId = typeof groupDocOrId === "string" ? groupDocOrId : groupDocOrId.telegramId;
  let groupName = "Guruh";

  let grp = null;
  if (isDbConnected) {
    if (typeof groupDocOrId === "object" && groupDocOrId._id) {
      grp = groupDocOrId;
      telegramId = grp.telegramId;
      groupName = grp.name;
    } else if (mongoose.Types.ObjectId.isValid(telegramId)) {
      grp = await Group.findOne({ _id: telegramId, telegramUserId });
      if (grp) {
        telegramId = grp.telegramId;
        groupName = grp.name;
      }
    } else {
      grp = await Group.findOne({ telegramId, telegramUserId });
      if (grp) groupName = grp.name;
    }
  }

  console.log(`[${groupName}] [Akkount: ${telegramUserId}] Bazada mavjud a'zolar: ${collectedUserIdsCache.size} ta`);

  const collectedUsers = new Map();
  const unsavedUsers = [];
  const pendingPhoneEnrichments = [];

  async function flushUnsaved() {
    if (unsavedUsers.length > 0) {
      const chunk = unsavedUsers.splice(0, unsavedUsers.length);
      await saveUsersBatchToDb(chunk, telegramId, groupName, telegramUserId);
    }
    if (pendingPhoneEnrichments.length > 0) {
      const enrichments = pendingPhoneEnrichments.splice(0, pendingPhoneEnrichments.length);
      const enrichOps = enrichments.map((item) => ({
        updateOne: {
          filter: { userId: item.userId, telegramUserId, $or: [{ phone: null }, { phone: "" }] },
          update: { $set: { phone: item.phone, category: "phone" } },
        },
      }));
      try {
        await Member.bulkWrite(enrichOps, { ordered: false });
      } catch (err) {}
    }
    if (isDbConnected) {
      const groupCount = await Member.countDocuments({ groupId: telegramId, telegramUserId });
      await Group.updateOne(
        { telegramId, telegramUserId },
        { collectedCount: groupCount, lastSyncedAt: new Date() }
      );
    }
  }

  const handleCancel = async (currentStepProgress = 10) => {
    console.log(`🛑 [${groupName}] Yig'ish foydalanuvchi tomonidan darhol to'xtatildi.`);
    await flushUnsaved();
    let newCount = collectedUsers.size;
    if (isDbConnected) {
      const groupCount = await Member.countDocuments({ groupId: telegramId, telegramUserId });
      await Group.updateOne(
        { telegramId, telegramUserId },
        { collectedCount: groupCount, lastSyncedAt: new Date() }
      );
    }
    onProgress({
      progress: Math.min(99, Math.max(5, currentStepProgress)),
      status: "cancelled",
      message: newCount > 0
        ? `Yig'ish to'xtatildi (${newCount} ta yangi a'zo saqlandi)`
        : `Yig'ish to'xtatildi (yangi a'zo yo'q)`,
    });
    return { total: newCount, cancelled: true };
  };

  const finishEarly = async (reason = "Barcha a'zolar to'liq yig'ildi") => {
    await flushUnsaved();
    let newCount = collectedUsers.size;
    let groupMemberCount = newCount;
    if (isDbConnected) {
      groupMemberCount = await Member.countDocuments({ groupId: telegramId, telegramUserId });
      await Group.updateOne(
        { telegramId, telegramUserId },
        { collectedCount: groupMemberCount, lastSyncedAt: new Date() }
      );
    }
    console.log(`✅ [${groupName}] ${reason} (Jami bazada: ${groupMemberCount} ta a'zo)`);
    onProgress({
      progress: 100,
      status: "completed",
      message: newCount > 0
        ? `${newCount} nafar yangi a'zo muvaffaqiyatli yig'ildi (Jami: ${groupMemberCount} ta)`
        : `Barcha a'zolar to'liq yig'ilgan (${groupMemberCount} ta)`,
    });
    return { total: newCount, completed: true };
  };

  const isAllMembersCollected = async () => {
    let currentInDb = 0;
    if (isDbConnected) {
      currentInDb = await Member.countDocuments({ groupId: telegramId, telegramUserId });
    } else {
      currentInDb = collectedUsers.size;
    }
    if (totalMembersCount > 0) {
      if (currentInDb >= totalMembersCount) return true;
      if (totalMembersCount <= 50 && currentInDb >= totalMembersCount - 1) return true;
      if (totalMembersCount > 50 && totalMembersCount <= 200 && currentInDb >= totalMembersCount - 3) return true;
      if (totalMembersCount > 200 && currentInDb >= Math.floor(totalMembersCount * 0.98)) return true;
    }
    return false;
  };

  if (isCancelled && isCancelled()) return await handleCancel(5);

  let entity;
  try {
    entity = await client.getEntity(telegramId);
  } catch {
    const cleanId = telegramId.startsWith("-100") ? telegramId.slice(4) : telegramId.replace(/^-/, "");
    entity = await client.getEntity(cleanId);
  }

  groupName = entity.title || groupName;

  let isParticipantsHidden = false;
  let totalMembersCount = grp?.membersCount || 0;

  try {
    const full = await client.invoke(new Api.channels.GetFullChannel({ channel: entity }));
    if (full && full.fullChat) {
      isParticipantsHidden = Boolean(full.fullChat.participantsHidden);
      if (full.fullChat.participantsCount) {
        totalMembersCount = full.fullChat.participantsCount;
      }
    }
  } catch (fullErr) {
    try {
      const fullChat = await client.invoke(new Api.messages.GetFullChat({ chatId: entity.id }));
      if (fullChat && fullChat.fullChat) {
        if (fullChat.fullChat.participants && fullChat.fullChat.participants.participants) {
          totalMembersCount = fullChat.fullChat.participants.participants.length;
        }
        if (fullChat.users && fullChat.users.length > 0) {
          for (const u of fullChat.users) registerUser(u);
        }
      }
    } catch (chatErr) {}
  }

  if (!totalMembersCount && entity.participantsCount) {
    totalMembersCount = entity.participantsCount;
  }

  if (isDbConnected) {
    await Group.findOneAndUpdate(
      { telegramId, telegramUserId },
      {
        telegramId,
        telegramUserId,
        name: groupName,
        membersCount: totalMembersCount,
        memberVisibility: isParticipantsHidden ? "hidden" : "visible",
        limitationMessage: isParticipantsHidden
          ? "Guruh a'zolari ro'yxati yashiringan (xabarlar tarixi orqali to'liq yig'ilmoqda)"
          : null,
      },
      { upsert: true }
    );
  }

  if (isCancelled && isCancelled()) return await handleCancel(5);

  onProgress({ progress: 5, message: `"${groupName}" dan a'zolar tekshirilmoqda...` });

  function registerUser(u, phoneFromText = null) {
    if (!u || !u.id) return;
    if (u.bot) return;
    const uid = u.id.toString();

    // 1 ta user 2 marta qo'shilmasligi kerak:
    // Agar bu user avval yig'ilgan bo'lsa (boshqa guruhda yoki oldingi safar), uni yangi a'zo sifatida qayta olmaymiz!
    if (collectedUserIdsCache.has(uid) || collectedUsers.has(uid)) {
      if (phoneFromText) {
        pendingPhoneEnrichments.push({
          userId: uid,
          phone: phoneFromText,
        });
      }
      return;
    }

    const userObj = {
      id: uid,
      firstName: u.firstName || "",
      lastName: u.lastName || "",
      username: u.username || null,
      phone: u.phone || phoneFromText || null,
      bot: Boolean(u.bot),
    };
    collectedUsers.set(uid, userObj);
    unsavedUsers.push(userObj);
    collectedUserIdsCache.add(uid);
  }

  // 1-BOSQICH: Adminlar va Yaratuvchini olish
  try {
    const admins = await client.getParticipants(entity, {
      filter: new Api.ChannelParticipantsAdmins(),
      limit: 200,
    });
    if (admins && admins.length > 0) {
      for (const a of admins) registerUser(a);
      await flushUnsaved();
      console.log(`[${groupName}] Adminlar orasidan yangi topilganlar: ${collectedUsers.size} nafar.`);
    }
  } catch (err) {
    console.warn(`[${groupName}] Adminlarni olishda:`, err.message);
  }

  if (isCancelled && isCancelled()) return await handleCancel(10);
  if (await isAllMembersCollected()) {
    return await finishEarly("Barcha a'zolar adminlar ro'yxatidan yig'ildi");
  }

  // 2-BOSQICH: Standart ro'yxat va Alifbo qidiruvi (faqat ro'yxat yashirin bo'lmaganda)
  let allRecentParticipantsFetched = false;
  if (!isParticipantsHidden) {
    try {
      let offset = 0;
      while (offset < 10000) {
        if (isCancelled && isCancelled()) return await handleCancel(12);
        const res = await client.invoke(
          new Api.channels.GetParticipants({
            channel: entity,
            filter: new Api.ChannelParticipantsRecent(),
            offset,
            limit: 200,
            hash: 0,
          })
        );
        if (!res.users || res.users.length === 0) {
          allRecentParticipantsFetched = true;
          break;
        }
        for (const u of res.users) registerUser(u);

        // Agar Telegram 200 tadan kam a'zo qaytargan bo'lsa, demak ro'yxat shu yerda tugadi!
        if (res.users.length < 200) {
          allRecentParticipantsFetched = true;
          break;
        }
        offset += res.users.length;
        const sleepOk = await sleepCancellable(100, isCancelled);
        if (!sleepOk) return await handleCancel(12);
      }
      await flushUnsaved();
    } catch (pErr) {
      // ignore
    }

    if (isCancelled && isCancelled()) return await handleCancel(15);

    // AGAR barcha a'zolar yig'ib bo'lingan bo'lsa:
    // 1) Bazadagi a'zolar soni guruhning umumiy a'zolar soniga yetgan bo'lsa
    // 2) Telegram ro'yxati to'liq olingan bo'lsa (masalan guruhda 30 ta odam bo'lsa, 30 < 200)
    if (
      (await isAllMembersCollected()) ||
      (allRecentParticipantsFetched && (totalMembersCount <= 200 || (await isAllMembersCollected())))
    ) {
      return await finishEarly("Barcha a'zolar to'liq yig'ildi");
    }

    // Alifbo orqali qidiruv (faqat katta guruhlar uchun)
    const searchAlphabet = [
      "a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m",
      "n", "o", "p", "q", "r", "s", "t", "u", "v", "w", "x", "y", "z",
      "а", "б", "в", "г", "д", "е", "ж", "з", "и", "й", "к", "л",
      "м", "н", "о", "п", "р", "с", "т", "у", "ф", "х", "ц", "ч", "ш",
      "э", "ю", "я", "ў", "қ", "ғ", "ҳ",
    ];

    let consecutiveLettersNoNew = 0;
    for (let i = 0; i < searchAlphabet.length; i++) {
      if (isCancelled && isCancelled()) return await handleCancel(15);
      if (await isAllMembersCollected()) {
        return await finishEarly("Guruhning barcha a'zolari to'liq yig'ildi");
      }
      const char = searchAlphabet[i];
      const countBefore = collectedUsers.size;
      try {
        const res = await client.getParticipants(entity, { search: char, limit: 100 });
        if (res && res.length > 0) {
          for (const u of res) registerUser(u);
        }
        if (collectedUsers.size === countBefore) {
          consecutiveLettersNoNew++;
          if (consecutiveLettersNoNew >= 8 && i > 25) {
            console.log(`[${groupName}] Alifbo qidiruvida yangi a'zolar topilmadi, to'xtatilmoqda.`);
            break;
          }
        } else {
          consecutiveLettersNoNew = 0;
        }
        if (unsavedUsers.length >= 40) {
          await flushUnsaved();
          onProgress({
            progress: Math.min(30, 15 + Math.round((i / searchAlphabet.length) * 15)),
            message: `${collectedUsers.size} nafar yangi a'zo aniqlandi...`,
          });
        }
        const sleepOk = await sleepCancellable(60, isCancelled);
        if (!sleepOk) return await handleCancel(15);
      } catch (e) {
        if (e.message && e.message.includes("FLOOD_WAIT")) {
          const sec = e.seconds || 5;
          const waitOk = await sleepCancellable((sec + 1) * 1000, isCancelled);
          if (!waitOk) return await handleCancel(15);
        }
        break;
      }
    }
    await flushUnsaved();

    if (await isAllMembersCollected()) {
      return await finishEarly("Alifbo qidiruvidan so'ng barcha a'zolar yig'ildi");
    }
  } else {
    console.log(`[${groupName}] Guruh a'zolari ro'yxati yashirilgan. To'g'ridan-to'g'ri xabarlar tarixi tahliliga o'tilmoqda...`);
  }

  if (isCancelled && isCancelled()) return await handleCancel(20);

  // 3-BOSQICH: XABARLAR TARIXIDAN CHUQUR VA CHEKLOVSIZ YIG'ISH (DEEP MESSAGE HARVESTING)
  // Agar barcha a'zolar allaqachon yig'ilgan bo'lsa yoki ochiq guruhda 95%+ yig'ilgan bo'lsa, xabarlar tarixini tekshirishga hojat yo'q!
  if (await isAllMembersCollected()) {
    return await finishEarly("Barcha a'zolar to'liq yig'ildi");
  }

  if (!isParticipantsHidden && totalMembersCount > 0) {
    const currentCount = isDbConnected
      ? await Member.countDocuments({ groupId: telegramId, telegramUserId })
      : collectedUsers.size;
    if (currentCount >= totalMembersCount * 0.95) {
      return await finishEarly("Guruh a'zolarining deyarli barchasi (95%+) yig'ildi");
    }
  }

  console.log(`[${groupName}] Xabarlar tarixidan a'zolar yig'ilmoqda (yangi topilganlar: ${collectedUsers.size} ta)...`);
  onProgress({ progress: 25, message: `Xabarlar tarixidan yangi a'zolar qidirilmoqda (${collectedUsers.size} ta)...` });

  let offsetId = 0;
  const maxMessageBatches = isParticipantsHidden ? 200 : 80;
  let emptyBatchesCount = 0;
  let consecutiveBatchesNoNew = 0;
  const missingUserIds = new Set();

  for (let b = 0; b < maxMessageBatches; b++) {
    if (isCancelled && isCancelled()) {
      return await handleCancel(Math.min(95, 25 + Math.round((b / maxMessageBatches) * 70)));
    }
    if (await isAllMembersCollected()) {
      return await finishEarly("Xabarlar tarixidan so'ng barcha a'zolar to'liq yig'ildi");
    }

    const countBeforeBatch = collectedUsers.size;
    try {
      const history = await client.invoke(
        new Api.messages.GetHistory({
          peer: entity,
          offsetId: offsetId,
          offsetDate: 0,
          addOffset: 0,
          limit: 100,
          maxId: 0,
          minId: 0,
          hash: 0,
        })
      );

      if (!history.messages || history.messages.length === 0) {
        emptyBatchesCount++;
        if (emptyBatchesCount >= 2) break;
        continue;
      }

      offsetId = history.messages[history.messages.length - 1].id;

      // 1. Telegram yuborgan barcha foydalanuvchi obyektlarini olish
      if (history.users && history.users.length > 0) {
        for (const u of history.users) {
          registerUser(u);
        }
      }

      // 2. Xabarlar ichidan jo'natuvchilar, forward qilinganlar va telefon raqamlarni aniqlash
      for (const m of history.messages) {
        let senderId = null;
        if (m.fromId && m.fromId.userId) {
          senderId = m.fromId.userId.toString();
          if (!collectedUsers.has(senderId) && !collectedUserIdsCache.has(senderId)) {
            missingUserIds.add(senderId);
          }
        }
        if (m.fwdFrom && m.fwdFrom.fromId && m.fwdFrom.fromId.userId) {
          const fwdId = m.fwdFrom.fromId.userId.toString();
          if (!collectedUsers.has(fwdId) && !collectedUserIdsCache.has(fwdId)) {
            missingUserIds.add(fwdId);
          }
        }
        if (senderId) {
          const phoneInText = extractPhoneFromText(m.message);
          if (phoneInText) {
            const existing = collectedUsers.get(senderId);
            if (existing && !existing.phone) {
              existing.phone = phoneInText;
              unsavedUsers.push(existing);
            } else if (collectedUserIdsCache.has(senderId)) {
              pendingPhoneEnrichments.push({
                userId: senderId,
                phone: phoneInText,
              });
            }
          }
        }
      }

      // 3. Agar ro'yxatda to'liq obyekti bo'lmagan foydalanuvchilar to'plansa, ularni Telegramdan tortib olamiz
      if (missingUserIds.size >= 80) {
        const idsToFetch = Array.from(missingUserIds).slice(0, 80);
        idsToFetch.forEach((id) => missingUserIds.delete(id));
        try {
          const resolvedUsers = await client.invoke(new Api.users.GetUsers({ id: idsToFetch }));
          if (resolvedUsers && resolvedUsers.length > 0) {
            for (const u of resolvedUsers) registerUser(u);
          }
        } catch {}
      }

      // Ketma-ket yangi a'zo chiqmasa tekshirish
      if (collectedUsers.size === countBeforeBatch && missingUserIds.size === 0) {
        consecutiveBatchesNoNew++;
        if (consecutiveBatchesNoNew >= 5) {
          console.log(`[${groupName}] Ketma-ket 500 ta xabarda yangi a'zo topilmadi, xabarlar tahlili yakunlandi.`);
          break;
        }
      } else {
        consecutiveBatchesNoNew = 0;
      }

      // Har 4 ta paketda yoki 40 ta yangi a'zo yig'ilganda saqlash
      if (unsavedUsers.length >= 40 || b % 4 === 0) {
        await flushUnsaved();
        const progressPct = Math.min(95, 25 + Math.round((b / maxMessageBatches) * 70));
        onProgress({
          progress: progressPct,
          message: `${collectedUsers.size} nafar yangi a'zo yig'ildi (${(b + 1) * 100} ta xabar ko'rildi)...`,
        });
      }

      const sleepOk = await sleepCancellable(50, isCancelled);
      if (!sleepOk) {
        return await handleCancel(Math.min(95, 25 + Math.round((b / maxMessageBatches) * 70)));
      }
    } catch (msgErr) {
      if (msgErr.message && msgErr.message.includes("FLOOD_WAIT")) {
        const sec = msgErr.seconds || 5;
        console.warn(`[${groupName}] Telegram FloodWait (${sec}s) kutmoqda...`);
        const waitOk = await sleepCancellable((sec + 1) * 1000, isCancelled);
        if (!waitOk) {
          return await handleCancel(Math.min(95, 25 + Math.round((b / maxMessageBatches) * 70)));
        }
        continue;
      }
      console.warn(`[${groupName}] Xabarlar paketida ogohlantirish:`, msgErr.message);
      break;
    }
  }

  if (isCancelled && isCancelled()) return await handleCancel(95);

  // Qolgan missing foydalanuvchilarni olish
  if (missingUserIds.size > 0) {
    const idsToFetch = Array.from(missingUserIds).slice(0, 100);
    try {
      const resolvedUsers = await client.invoke(new Api.users.GetUsers({ id: idsToFetch }));
      if (resolvedUsers && resolvedUsers.length > 0) {
        for (const u of resolvedUsers) registerUser(u);
      }
    } catch {}
  }

  return await finishEarly("A'zolarni yig'ish muvaffaqiyatli yakunlandi");
}

// Barcha guruhlardagi a'zolarni ketma-ket sinxronlash (har bir guruh alohida kuzatiladi va to'xtatilishi mumkin)
async function scrapeAllGroupsMembers(client, telegramUserId, deviceId = "default_device") {
  const existingSync = activeSyncAll.get(telegramUserId);
  if (existingSync && existingSync.running && !existingSync.cancelRequested) {
    return { status: "already_running" };
  }
  await waitForDb();
  if (!client || !(await client.isUserAuthorized())) return { status: "not_authorized" };

  const syncState = { running: true, cancelRequested: false, currentJobId: null };
  activeSyncAll.set(telegramUserId, syncState);
  isManualSyncAllRunning = true;
  console.log(`🔘 Foydalanuvchi (${telegramUserId}) buyrug'i bilan barcha guruhlardan a'zolarni yig'ish boshlandi...`);

  (async () => {
    try {
      await waitForDb();
      const groups = await Group.find({ telegramUserId, type: { $ne: "channel" } });
      console.log(`OK: ${groups.length} ta guruhdan a'zolar navbat bilan yig'ilmoqda...`);

      for (let idx = 0; idx < groups.length; idx++) {
        if (syncState.cancelRequested || !isManualSyncAllRunning) {
          console.log(`🛑 [syncAll] Barcha guruhlarni sinxronlash to'xtatildi.`);
          break;
        }

        const grp = groups[idx];
        const jobId = "job_all_" + grp.telegramId + "_" + Date.now();
        const job = {
          id: jobId,
          groupId: grp._id.toString(),
          telegramId: grp.telegramId,
          groupName: grp.name,
          telegramUserId,
          deviceId,
          status: "running",
          progress: 5,
          message: `[${idx + 1}/${groups.length}] ${grp.name} a'zolari yig'ilmoqda...`,
          cancelRequested: false,
          startedAt: new Date(),
          updatedAt: new Date(),
        };
        activeJobs.set(jobId, job);
        syncState.currentJobId = jobId;

        const isCancelled = () =>
          Boolean(syncState.cancelRequested || job.cancelRequested || !isManualSyncAllRunning);

        try {
          const harvestRes = await harvestAllGroupMembers(
            client,
            grp,
            telegramUserId,
            (p) => {
              job.status = p.status || (isCancelled() ? "cancelled" : "running");
              if (typeof p.progress === "number") job.progress = p.progress;
              if (p.message) job.message = p.message;
              job.updatedAt = new Date();
            },
            isCancelled
          );
          if (harvestRes?.completed || job.progress === 100) {
            job.status = "completed";
            job.progress = 100;
          }
        } catch (grpErr) {
          console.warn(`"${grp.name}" a'zolarini yig'ishda xatolik:`, grpErr.message);
          job.status = "failed";
          job.message = grpErr.message;
          job.updatedAt = new Date();
        } finally {
          if (job.status === "running") {
            job.status = isCancelled() ? "cancelled" : "completed";
            job.progress = 100;
          }
          job.updatedAt = new Date();
        }

        if (syncState.cancelRequested || !isManualSyncAllRunning) break;
        const sleepOk = await sleepCancellable(800, () => syncState.cancelRequested || !isManualSyncAllRunning);
        if (!sleepOk) break;
      }

      console.log("🏁 BARCHA GURUHLARNI YIG'ISH TUGATILDI!");
    } catch (err) {
      console.error("A'zolarni yig'ishda xatolik:", err.message);
    } finally {
      syncState.running = false;
      activeSyncAll.delete(telegramUserId);
      isManualSyncAllRunning = false;
    }
  })();

  return { status: "started" };
}

// Barcha guruhlarni foydalanuvchi tugma bosganda sinxronlash
router.post("/groups/sync-all", async (req, res) => {
  const clientData = await getClientForDevice(req.deviceId);
  if (!clientData || !clientData.client) {
    return res.status(400).json({ success: false, error: "Telegram hisobiga ulanilmagan" });
  }
  const result = await scrapeAllGroupsMembers(clientData.client, clientData.telegramUserId, req.deviceId);
  res.json({ success: true, message: "Barcha guruhlardan a'zolarni yig'ish boshlandi!", ...result });
});

// Barcha yig'ish jarayonlarini darhol to'xtatish (bitta bitta yoki umumiy bo'lishidan qat'i nazar)
router.post("/groups/stop-all", async (req, res) => {
  const clientData = await getClientForDevice(req.deviceId);
  const telegramUserId = clientData?.telegramUserId;

  // 1. Umumiy yig'ish (sync-all) ni to'xtatish
  if (telegramUserId && activeSyncAll.has(telegramUserId)) {
    const sa = activeSyncAll.get(telegramUserId);
    sa.cancelRequested = true;
    sa.running = false;
  }
  for (const [, sa] of activeSyncAll.entries()) {
    sa.cancelRequested = true;
    sa.running = false;
  }
  isManualSyncAllRunning = false;

  // 2. Barcha faol joblarni bekor qilish
  let stoppedCount = 0;
  for (const [, j] of activeJobs.entries()) {
    if (j.status === "running") {
      j.cancelRequested = true;
      j.status = "cancelled";
      j.message = "Yig'ish foydalanuvchi tomonidan to'xtatildi";
      j.updatedAt = new Date();
      stoppedCount++;
    }
  }

  console.log(`🛑 Barcha yig'ish jarayonlari to'xtatildi (${stoppedCount} ta faol guruh)`);
  res.json({
    success: true,
    stoppedCount,
    message: "Barcha guruhlardan a'zolarni yig'ish darhol to'xtatildi",
  });
});

// Alohida bitta guruhdan yig'ishni darhol to'xtatish
router.post("/groups/:id/stop", async (req, res) => {
  const { id } = req.params;
  let stoppedCount = 0;
  for (const [, j] of activeJobs.entries()) {
    if ((j.groupId === id || j.telegramId === id || j.id === id) && j.status === "running") {
      j.cancelRequested = true;
      j.status = "cancelled";
      j.message = "Yig'ish to'xtatildi";
      j.updatedAt = new Date();
      stoppedCount++;
    }
  }
  res.json({
    success: true,
    stoppedCount,
    message: stoppedCount > 0 ? "Guruhdan a'zolarni yig'ish to'xtatildi" : "Faol jarayon topilmadi",
  });
});

// Alohida guruhdan a'zolarni yig'ishni boshlash
router.post("/groups/:id/sync", async (req, res) => {
  const { id } = req.params;
  const clientData = await getClientForDevice(req.deviceId);
  if (!clientData || !clientData.client || !(await clientData.client.isUserAuthorized())) {
    return res.status(400).json({ error: "Telegram hisobiga ulanilmagan! Avval hisobingizga kiring." });
  }

  // Agar allaqachon shu guruh bo'yicha yig'ish davom etayotgan bo'lsa, mavjud job ID sini qaytarish
  for (const [existingId, j] of activeJobs.entries()) {
    if ((j.groupId === id || j.telegramId === id) && j.status === "running") {
      return res.json({ jobId: existingId });
    }
  }

  const jobId = "job_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6);
  const job = {
    id: jobId,
    groupId: id,
    telegramId: id,
    telegramUserId: clientData.telegramUserId,
    deviceId: req.deviceId,
    status: "running",
    progress: 5,
    message: "A'zolar yig'ilmoqda...",
    cancelRequested: false,
    startedAt: new Date(),
    updatedAt: new Date(),
  };
  activeJobs.set(jobId, job);

  const isCancelled = () => job.cancelRequested;

  (async () => {
    try {
      const harvestRes = await harvestAllGroupMembers(
        clientData.client,
        id,
        clientData.telegramUserId,
        (p) => {
          job.status = p.status || (job.cancelRequested ? "cancelled" : "running");
          if (typeof p.progress === "number") job.progress = p.progress;
          if (p.message) job.message = p.message;
          job.updatedAt = new Date();
        },
        isCancelled
      );
      if (harvestRes?.completed || job.progress === 100) {
        job.status = "completed";
        job.progress = 100;
      }
    } catch (err) {
      console.error("Sinxronlash xatosi:", err.message);
      job.status = "failed";
      job.message = err.message;
      job.updatedAt = new Date();
    } finally {
      if (job.status === "running") {
        job.status = job.cancelRequested ? "cancelled" : "completed";
        job.progress = 100;
      }
      job.updatedAt = new Date();
    }
  })();

  res.json({ jobId });
});

// Jobni bekor qilish / to'xtatish endpointi
const handleJobCancel = (req, res) => {
  const { id } = req.params;
  const job = activeJobs.get(id);
  if (job) {
    job.cancelRequested = true;
    job.status = "cancelled";
    job.message = "Yig'ish to'xtatildi";
    job.updatedAt = new Date();
    return res.json({ success: true, message: "Jarayon to'xtatildi" });
  }
  for (const [, j] of activeJobs.entries()) {
    if ((j.groupId === id || j.telegramId === id) && j.status === "running") {
      j.cancelRequested = true;
      j.status = "cancelled";
      j.message = "Yig'ish to'xtatildi";
      j.updatedAt = new Date();
    }
  }
  res.json({ success: true, message: "Jarayon to'xtatildi" });
};
router.post("/jobs/:id/cancel", handleJobCancel);
router.post("/jobs/:id/stop", handleJobCancel);

// Hozirgi barcha faol yig'ish jarayonlarini olish
router.get("/jobs/active", async (req, res) => {
  const clientData = await getClientForDevice(req.deviceId);
  const telegramUserId = clientData?.telegramUserId;
  if (!telegramUserId) {
    return res.json({ jobs: [], isSyncAllRunning: false, activeCount: 0 });
  }

  const isSyncAll = Boolean(
    activeSyncAll.get(telegramUserId)?.running &&
    !activeSyncAll.get(telegramUserId)?.cancelRequested
  );

  const jobs = [];
  const now = Date.now();
  for (const [, j] of activeJobs.entries()) {
    if (j.telegramUserId === telegramUserId || j.deviceId === req.deviceId) {
      const isRecentTerminal =
        ["completed", "failed", "cancelled"].includes(j.status) &&
        now - new Date(j.updatedAt || j.startedAt).getTime() < 12000;
      if (j.status === "running" || isRecentTerminal) {
        jobs.push({
          id: j.id,
          groupId: j.groupId,
          telegramId: j.telegramId,
          groupName: j.groupName,
          status: j.status,
          progress: j.progress,
          message: j.message,
        });
      }
    }
  }

  res.json({
    jobs,
    isSyncAllRunning: isSyncAll || isManualSyncAllRunning,
    activeCount: jobs.filter((j) => j.status === "running").length,
  });
});

// Alohida job holatini olish
router.get("/jobs/:id", (req, res) => {
  const job = activeJobs.get(req.params.id) || {
    id: req.params.id,
    status: "completed",
    progress: 100,
    message: "Tayyor",
  };
  res.json(job);
});

// Eski joblarni xotiradan tozalash (10 daqiqadan oshgan tugallangan joblar)
setInterval(() => {
  const now = Date.now();
  for (const [id, j] of activeJobs.entries()) {
    if (["completed", "failed", "cancelled"].includes(j.status)) {
      const updated = new Date(j.updatedAt || j.startedAt).getTime();
      if (now - updated > 10 * 60 * 1000) {
        activeJobs.delete(id);
      }
    }
  }
}, 60 * 1000);

// ========================================================
// 6. A'ZOLARNI ALOHIDA FILTRLAB BERISH (USERNAME / PHONE / HIDDEN)
// ========================================================
router.get("/members", async (req, res) => {
  try {
    const telegramUserId = await getDeviceTelegramUserId(req.deviceId);
    const userbot = await checkUserbotStatus(req.deviceId);
    if (!telegramUserId || userbot.status !== "connected") {
      return res.json({
        items: [],
        total: 0,
        page: 1,
        limit: 20,
        stats: { total: 0, withUsername: 0, withPhone: 0, hidden: 0 },
      });
    }

    const { filter = "all", groupId, search = "", page = 1, limit = 20 } = req.query;

    if (!isDbConnected) {
      return res.json({ items: [], total: 0, page: 1, limit: parseInt(limit) });
    }

    const targetGroupIds = await resolveGroupTargetIds(groupId, telegramUserId);
    const query = buildQuery(targetGroupIds, filter, search, telegramUserId);
    const groupScope = {
      telegramUserId,
      ...(targetGroupIds && targetGroupIds.length > 0
        ? { $or: [{ groupId: { $in: targetGroupIds } }, { groupIds: { $in: targetGroupIds } }] }
        : {}),
    };

    const [docs, total, totalAll, withUsername, withPhone, hidden] = await Promise.all([
      Member.find(query)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(parseInt(limit)),
      Member.countDocuments(query),
      Member.countDocuments(groupScope),
      Member.countDocuments({ ...groupScope, category: "username" }),
      Member.countDocuments({ ...groupScope, category: "phone" }),
      Member.countDocuments({ ...groupScope, category: "hidden" }),
    ]);

    const items = docs.map((m) => ({
      id: m._id.toString(),
      telegramUserId: m.userId,
      firstName: m.firstName || null,
      lastName: m.lastName || null,
      username: m.username || null,
      phone: m.phone || null,
      category: m.category,
      sourceGroup: { id: m.groupId, name: m.groupTitle },
      collectedAt: m.scrapedAt ? m.scrapedAt.toISOString() : new Date().toISOString(),
    }));

    res.json({
      items,
      total,
      page: parseInt(page),
      limit: parseInt(limit),
      stats: {
        total: totalAll,
        withUsername,
        withPhone,
        hidden,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message, items: [], total: 0 });
  }
});

// ========================================================
// 7. ULARNI PDF / CSV QILADIGAN FUNKSIYA
// ========================================================
router.get("/members/pdf", async (req, res) => generatePdf(req, res));
router.get("/members/export", async (req, res) => {
  if (req.query.format === "csv") return generateCsv(req, res);
  return generatePdf(req, res);
});

async function generatePdf(req, res) {
  try {
    if (!isDbConnected) return res.status(503).json({ error: "MongoDB-ga ulanmagan" });
    const telegramUserId = await getDeviceTelegramUserId(req.deviceId);
    const userbot = await checkUserbotStatus(req.deviceId);
    if (!telegramUserId || userbot.status !== "connected") {
      return res.status(400).json({ error: "Telegram hisob ulanmagan" });
    }

    const { filter = "all", groupId, search = "" } = req.query;
    const targetGroupIds = await resolveGroupTargetIds(groupId, telegramUserId);
    const query = buildQuery(targetGroupIds, filter, search, telegramUserId);
    const members = await Member.find(query).sort({ createdAt: -1 });

    if (members.length === 0) {
      return res.status(404).json({ error: "Filtr bo'yicha a'zolar topilmadi" });
    }

    let filterTitle = "Barcha a'zolar";
    if (filter === "username") filterTitle = "Faqat username mavjud bo'lgan a'zolar";
    if (filter === "phone") filterTitle = "Faqat telefon raqami mavjud bo'lgan a'zolar";
    if (filter === "hidden") filterTitle = "Ma'lumotlari yashirilgan a'zolar";

    const groupTitle = members[0]?.groupTitle || "Telegram Guruh";

    const doc = new PDFDocument({ margin: 40, size: "A4" });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="telegram-members-${filter}-${Date.now()}.pdf"`);
    doc.pipe(res);

    doc.fontSize(18).fillColor("#1e293b").text("TELEGRAM GURUH A'ZOLARI RO'YXATI", { align: "center", bold: true });
    doc.moveDown(0.4);

    doc.fontSize(10).fillColor("#475569");
    doc.text(`Guruh: ${groupTitle}`);
    doc.text(`Toifasi: ${filterTitle}`);
    doc.text(`Jami a'zolar soni: ${members.length} nafar`);
    doc.text(`Sana: ${new Date().toLocaleString("uz-UZ")}`);
    doc.moveDown(0.8);

    doc.strokeColor("#cbd5e1").lineWidth(1).moveTo(40, doc.y).lineTo(555, doc.y).stroke();
    doc.moveDown(0.5);

    let currentY = doc.y;

    function renderHeader(y) {
      doc.rect(40, y, 515, 22).fill("#2563eb");
      doc.fillColor("#ffffff").fontSize(9).font("Helvetica-Bold");
      doc.text("№", 45, y + 6, { width: 30 });
      doc.text("Ism va Familiya", 75, y + 6, { width: 155 });
      doc.text("Username", 230, y + 6, { width: 120 });
      doc.text("Telefon", 350, y + 6, { width: 95 });
      doc.text("Toifasi", 445, y + 6, { width: 105 });
      doc.font("Helvetica").fillColor("#0f172a");
      return y + 24;
    }

    currentY = renderHeader(currentY);

    members.forEach((m, idx) => {
      if (currentY > 740) {
        doc.addPage();
        currentY = renderHeader(40);
      }

      if (idx % 2 === 1) {
        doc.rect(40, currentY, 515, 20).fill("#f8fafc");
      }

      doc.fillColor("#0f172a").fontSize(8.5);
      const fullName = [m.firstName, m.lastName].filter(Boolean).join(" ") || "Noma'lum";
      const usernameText = m.username ? `@${m.username}` : "-";
      const phoneText = m.phone ? `+${m.phone}` : "Yashirilgan";

      let status = "Yashirilgan";
      if (m.category === "phone" || m.phone) status = "Telefon bor";
      else if (m.category === "username" || m.username) status = "Username bor";

      doc.text((idx + 1).toString(), 45, currentY + 5, { width: 30 });
      doc.text(fullName.slice(0, 26), 75, currentY + 5, { width: 155 });
      doc.text(usernameText, 230, currentY + 5, { width: 120 });
      doc.text(phoneText, 350, currentY + 5, { width: 95 });
      doc.text(status, 445, currentY + 5, { width: 105 });

      doc.strokeColor("#e2e8f0").lineWidth(0.5).moveTo(40, currentY + 20).lineTo(555, currentY + 20).stroke();
      currentY += 21;
    });

    doc.end();
  } catch (err) {
    console.error("PDF xatolik:", err.message);
    if (!res.headersSent) res.status(500).json({ error: err.message });
  }
}

async function generateCsv(req, res) {
  try {
    if (!isDbConnected) return res.status(503).json({ error: "MongoDB-ga ulanmagan" });
    const telegramUserId = await getDeviceTelegramUserId(req.deviceId);
    const userbot = await checkUserbotStatus(req.deviceId);
    if (!telegramUserId || userbot.status !== "connected") {
      return res.status(400).json({ error: "Telegram hisob ulanmagan" });
    }

    const { filter = "all", groupId, search = "" } = req.query;
    const targetGroupIds = await resolveGroupTargetIds(groupId, telegramUserId);
    const query = buildQuery(targetGroupIds, filter, search, telegramUserId);
    const members = await Member.find(query).sort({ createdAt: -1 });

    const header = "№,Telegram ID,Ism,Familiya,Username,Telefon,Toifasi,Guruh,Sana\n";
    const rows = members
      .map((m, idx) => {
        const fn = (m.firstName || "").replace(/"/g, '""');
        const ln = (m.lastName || "").replace(/"/g, '""');
        const un = m.username ? `@${m.username}` : "";
        const ph = m.phone ? `+${m.phone}` : "";
        const gt = (m.groupTitle || "").replace(/"/g, '""');
        const cat = m.category === "phone" ? "Telefon bor" : m.category === "username" ? "Username bor" : "Yashirilgan";
        const dt = m.scrapedAt ? m.scrapedAt.toISOString() : "";
        return `${idx + 1},"${m.userId}","${fn}","${ln}","${un}","${ph}","${cat}","${gt}","${dt}"`;
      })
      .join("\n");

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="members-${filter}-${Date.now()}.csv"`);
    res.send("\uFEFF" + header + rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// ========================================================
// 8. USERLARNI O'CHIRADIGAN FUNKSIYA
// ========================================================
router.delete("/members/:id", async (req, res) => {
  try {
    if (!isDbConnected) return res.status(503).json({ error: "MongoDB-ga ulanmagan" });
    const telegramUserId = await getDeviceTelegramUserId(req.deviceId);
    if (!telegramUserId) return res.status(400).json({ error: "Telegram hisob ulanmagan" });
    const { id } = req.params;

    let deleted = null;
    if (mongoose.Types.ObjectId.isValid(id)) {
      deleted = await Member.findOneAndDelete({ _id: id, telegramUserId });
    }
    if (!deleted) {
      deleted = await Member.findOneAndDelete({ userId: id, telegramUserId });
    }

    if (deleted) {
      const userCache = getUserIdsCache(telegramUserId);
      if (deleted.userId) userCache.delete(deleted.userId);
      if (deleted.groupId) {
        const count = await Member.countDocuments({ groupId: deleted.groupId, telegramUserId });
        await Group.updateOne({ telegramId: deleted.groupId, telegramUserId }, { collectedCount: count });
      }
    }

    res.json({ success: true, message: "Foydalanuvchi muvaffaqiyatli o'chirildi" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete("/members", async (req, res) => {
  try {
    if (!isDbConnected) return res.status(503).json({ error: "MongoDB-ga ulanmagan" });
    const telegramUserId = await getDeviceTelegramUserId(req.deviceId);
    if (!telegramUserId) return res.status(400).json({ error: "Telegram hisob ulanmagan" });

    const { groupId, filter } = req.query;
    const targetGroupIds = await resolveGroupTargetIds(groupId, telegramUserId);
    const query = buildQuery(targetGroupIds, filter, "", telegramUserId);
    const result = await Member.deleteMany(query);

    // Keshni va guruhlar hisobini yangilash
    accountUserIdsCache.delete(telegramUserId);
    await ensureUserIdsCache(telegramUserId);

    if (targetGroupIds && targetGroupIds.length > 0) {
      const count = await Member.countDocuments({
        $or: [{ groupId: { $in: targetGroupIds } }, { groupIds: { $in: targetGroupIds } }],
        telegramUserId,
      });
      const validObjIds = targetGroupIds.filter((id) => mongoose.Types.ObjectId.isValid(id));
      await Group.updateMany(
        {
          $or: [
            { telegramId: { $in: targetGroupIds } },
            ...(validObjIds.length > 0 ? [{ _id: { $in: validObjIds } }] : []),
          ],
          telegramUserId,
        },
        { collectedCount: count }
      );
    } else {
      await Group.updateMany({ telegramUserId }, { collectedCount: 0 });
    }

    res.json({ success: true, count: result.deletedCount, message: `${result.deletedCount} nafar foydalanuvchi o'chirildi` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ========================================================
// 11. VILOYAT VA TUMAN GURUHLARI QIDIRISH TIZIMI
// ========================================================
const RegionGroupSchema = new mongoose.Schema(
  {
    regionKey: { type: String, required: true, index: true },
    districtKey: { type: String, default: null, index: true },
    telegramId: { type: String, required: true },
    name: { type: String, required: true },
    username: { type: String, default: null },
    link: { type: String, default: null },
    type: { type: String, default: "group" },
    membersCount: { type: Number, default: 0 },
    canSendMessages: { type: Boolean, default: true, index: true },
    about: { type: String, default: "" },
    searchQuery: { type: String, default: "" },
    lastCheckedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);
RegionGroupSchema.index({ regionKey: 1, telegramId: 1 }, { unique: true });
const RegionGroup =
  mongoose.models.RegionGroup || mongoose.model("RegionGroup", RegionGroupSchema);

const UZBEKISTAN_REGIONS = [
  {
    key: "toshkent_shahar",
    name: "Toshkent shahri",
    queries: ["toshkent", "tashkent", "ташкент"],
    districts: [
      { key: "bektemir", name: "Bektemir", queries: ["bektemir"] },
      { key: "chilonzor", name: "Chilonzor", queries: ["chilonzor", "чиланзар"] },
      { key: "mirobod", name: "Mirobod", queries: ["mirobod", "мирабад"] },
      { key: "mirzo_ulugbek", name: "Mirzo Ulug'bek", queries: ["mirzo ulugbek"] },
      { key: "olmazor", name: "Olmazor / Qoraqamish", queries: ["olmazor", "алмазар", "qoraqamish", "қорақамиш"] },
      { key: "sergeli", name: "Sergeli", queries: ["sergeli", "сергели"] },
      { key: "shayxontohur", name: "Shayxontohur", queries: ["shayxontohur"] },
      { key: "uchtepa", name: "Uchtepa", queries: ["uchtepa", "учтепа"] },
      { key: "yakkasaroy", name: "Yakkasaroy", queries: ["yakkasaroy", "яккасарай"] },
      { key: "yunusobod", name: "Yunusobod", queries: ["yunusobod", "юнусабад"] },
      { key: "yashnobod", name: "Yashnobod", queries: ["yashnobod"] },
    ],
  },
  {
    key: "toshkent_viloyati",
    name: "Toshkent viloyati",
    queries: ["toshkent viloyat", "тошкент вилоят"],
    districts: [
      { key: "angren", name: "Angren", queries: ["angren", "ангрен"] },
      { key: "bekobod", name: "Bekobod", queries: ["bekobod", "бекабад"] },
      { key: "olmaliq", name: "Olmaliq", queries: ["olmaliq", "алмалык"] },
      { key: "chirchiq", name: "Chirchiq", queries: ["chirchiq", "чирчик"] },
      { key: "ohangaron", name: "Ohangaron", queries: ["ohangaron", "ахангаран"] },
      { key: "bostonliq", name: "Bo'stonliq", queries: ["bostonliq", "бостанлык"] },
      { key: "chinoz", name: "Chinoz", queries: ["chinoz", "чиноз"] },
      { key: "qibray", name: "Qibray", queries: ["qibray", "кибрай"] },
      { key: "parkent", name: "Parkent", queries: ["parkent", "паркент"] },
      { key: "piskent", name: "Piskent", queries: ["piskent", "пскент"] },
      { key: "zangiota", name: "Zangiota", queries: ["zangiota", "зангиата"] },
    ],
  },
  {
    key: "andijon",
    name: "Andijon viloyati",
    queries: ["andijon", "андижан", "andijan"],
    districts: [
      { key: "asaka", name: "Asaka", queries: ["asaka", "асака"] },
      { key: "baliqchi", name: "Baliqchi", queries: ["baliqchi"] },
      { key: "buloqboshi", name: "Buloqboshi", queries: ["buloqboshi"] },
      { key: "jalaquduq", name: "Jalaquduq", queries: ["jalaquduq"] },
      { key: "izboskan", name: "Izboskan", queries: ["izboskan"] },
      { key: "marhamat", name: "Marhamat", queries: ["marhamat"] },
      { key: "oltinkoʻl", name: "Oltinko'l", queries: ["oltinkol"] },
      { key: "shahrixon", name: "Shahrixon", queries: ["shahrixon", "шахрихан"] },
      { key: "xoʻjaobod", name: "Xo'jaobod", queries: ["xojaobod"] },
      { key: "qorgʻontepa", name: "Qo'rg'ontepa", queries: ["qorgontepa"] },
      { key: "paxtaobod", name: "Paxtaobod", queries: ["paxtaobod"] },
    ],
  },
  {
    key: "buxoro",
    name: "Buxoro viloyati",
    queries: ["buxoro", "bukhara", "бухара", "бухоро"],
    districts: [
      { key: "gʻijduvon", name: "G'ijduvon", queries: ["gijduvon", "гиждуван"] },
      { key: "jondor", name: "Jondor", queries: ["jondor"] },
      { key: "kogon", name: "Kogon", queries: ["kogon", "каган"] },
      { key: "olot", name: "Olot", queries: ["olot"] },
      { key: "peshku", name: "Peshku", queries: ["peshku"] },
      { key: "qorakul", name: "Qorakul", queries: ["qorakul"] },
      { key: "romitan", name: "Romitan", queries: ["romitan"] },
      { key: "shofirkon", name: "Shofirkon", queries: ["shofirkon"] },
      { key: "vobkent", name: "Vobkent", queries: ["vobkent"] },
    ],
  },
  {
    key: "fargʻona",
    name: "Farg'ona viloyati",
    queries: ["fargona", "fergana", "фергана", "фарғона"],
    districts: [
      { key: "margʻilon", name: "Marg'ilon", queries: ["margilon", "маргилан"] },
      { key: "quva", name: "Quva", queries: ["quva", "кува"] },
      { key: "quvasoy", name: "Quvasoy", queries: ["quvasoy", "кувасай"] },
      { key: "rishton", name: "Rishton", queries: ["rishton", "риштан"] },
      { key: "soʻx", name: "So'x", queries: ["sox", "сох"] },
      { key: "beshariq", name: "Beshariq", queries: ["beshariq", "бешарык"] },
      { key: "buvayda", name: "Buvayda", queries: ["buvayda"] },
      { key: "dangʻara", name: "Dang'ara", queries: ["dangara", "дангара"] },
      { key: "furqat", name: "Furqat", queries: ["furqat"] },
      { key: "uchkoprik", name: "Uchko'prik", queries: ["uchkoprik"] },
      { key: "yozyovon", name: "Yozyovon", queries: ["yozyovon"] },
      { key: "bagdod", name: "Bag'dod", queries: ["bagdod"] },
      { key: "toshloq", name: "Toshloq", queries: ["toshloq"] },
    ],
  },
  {
    key: "jizzax",
    name: "Jizzax viloyati",
    queries: ["jizzax", "jizzakh", "джизак", "жиззах"],
    districts: [
      { key: "arnasoy", name: "Arnasoy", queries: ["arnasoy"] },
      { key: "baxmal", name: "Baxmal", queries: ["baxmal"] },
      { key: "dostlik", name: "Do'stlik", queries: ["dostlik"] },
      { key: "forish", name: "Forish", queries: ["forish"] },
      { key: "gallaorol", name: "G'allaorol", queries: ["gallaorol"] },
      { key: "mirzachul", name: "Mirzacho'l", queries: ["mirzachul"] },
      { key: "paxtakor", name: "Paxtakor", queries: ["paxtakor"] },
      { key: "zafarobod", name: "Zafarobod", queries: ["zafarobod"] },
      { key: "zarbdor", name: "Zarbdor", queries: ["zarbdor"] },
      { key: "yangiobod", name: "Yangiobod", queries: ["yangiobod"] },
    ],
  },
  {
    key: "xorazm",
    name: "Xorazm viloyati",
    queries: ["xorazm", "khorezm", "хорезм", "хоразм"],
    districts: [
      { key: "urganch", name: "Urganch", queries: ["urganch", "ургенч"] },
      { key: "xiva", name: "Xiva", queries: ["xiva", "khiva", "хива"] },
      { key: "bogot", name: "Bog'ot", queries: ["bogot"] },
      { key: "gurlan", name: "Gurlan", queries: ["gurlan", "гурлен"] },
      { key: "qoshkopir", name: "Qo'shko'pir", queries: ["qoshkopir"] },
      { key: "shovot", name: "Shovot", queries: ["shovot"] },
      { key: "tuproqqala", name: "Tuproqqal'a", queries: ["tuproqqala"] },
      { key: "xonqa", name: "Xonqa", queries: ["xonqa"] },
      { key: "hazorasp", name: "Hazorasp", queries: ["hazorasp", "хазарасп"] },
      { key: "yangiariq", name: "Yangiariq", queries: ["yangiariq"] },
    ],
  },
  {
    key: "namangan",
    name: "Namangan viloyati",
    queries: ["namangan", "наманган"],
    districts: [
      { key: "chortoq", name: "Chortoq", queries: ["chortoq"] },
      { key: "chust", name: "Chust", queries: ["chust", "чуст"] },
      { key: "kosonsoy", name: "Kosonsoy", queries: ["kosonsoy"] },
      { key: "mingbuloq", name: "Mingbuloq", queries: ["mingbuloq"] },
      { key: "norin", name: "Norin", queries: ["norin"] },
      { key: "pop", name: "Pop", queries: ["pop tumani"] },
      { key: "toraqorgon", name: "To'raqo'rg'on", queries: ["toraqorgon"] },
      { key: "uchqorgon", name: "Uchqo'rg'on", queries: ["uchqorgon"] },
      { key: "yangiqorgon", name: "Yangiqo'rg'on", queries: ["yangiqorgon"] },
    ],
  },
  {
    key: "navoiy",
    name: "Navoiy viloyati",
    queries: ["navoiy", "navoi", "навоий", "навои"],
    districts: [
      { key: "zarafshon", name: "Zarafshon", queries: ["zarafshon", "зарафшан"] },
      { key: "konimex", name: "Konimex", queries: ["konimex"] },
      { key: "navbahor", name: "Navbahor", queries: ["navbahor"] },
      { key: "nurota", name: "Nurota", queries: ["nurota", "нурата"] },
      { key: "qiziltepa", name: "Qiziltepa", queries: ["qiziltepa"] },
      { key: "tomdi", name: "Tomdi", queries: ["tomdi"] },
      { key: "xatirchi", name: "Xatirchi", queries: ["xatirchi"] },
      { key: "karmana", name: "Karmana", queries: ["karmana"] },
      { key: "uchquduq", name: "Uchquduq", queries: ["uchquduq"] },
    ],
  },
  {
    key: "qashqadaryo",
    name: "Qashqadaryo viloyati",
    queries: ["qashqadaryo", "kashkadarya", "кашкадарья", "қашқадарё"],
    districts: [
      { key: "qarshi", name: "Qarshi", queries: ["qarshi", "карши"] },
      { key: "shahrisabz", name: "Shahrisabz", queries: ["shahrisabz", "шахрисабз"] },
      { key: "kitob", name: "Kitob", queries: ["kitob", "китаб"] },
      { key: "guzor", name: "G'uzor", queries: ["guzor"] },
      { key: "dehqonobod", name: "Dehqonobod", queries: ["dehqonobod"] },
      { key: "kasbi", name: "Kasbi", queries: ["kasbi"] },
      { key: "koson", name: "Koson", queries: ["koson"] },
      { key: "muborak", name: "Muborak", queries: ["muborak"] },
      { key: "nishon", name: "Nishon", queries: ["nishon"] },
      { key: "chiroqchi", name: "Chiroqchi", queries: ["chiroqchi"] },
      { key: "yakkabog", name: "Yakkabog'", queries: ["yakkabog"] },
      { key: "qamashi", name: "Qamashi", queries: ["qamashi"] },
      { key: "mirishkor", name: "Mirishkor", queries: ["mirishkor"] },
    ],
  },
  {
    key: "qoraqalpogiston",
    name: "Qoraqalpog'iston Respublikasi",
    queries: ["qoraqalpogiston", "karakalpakstan", "каракалпакстан", "қорақалпоғистон"],
    districts: [
      { key: "nukus", name: "Nukus", queries: ["nukus", "нукус"] },
      { key: "amudaryo", name: "Amudaryo", queries: ["amudaryo"] },
      { key: "beruniy", name: "Beruniy", queries: ["beruniy"] },
      { key: "chimboy", name: "Chimboy", queries: ["chimboy"] },
      { key: "ellikqala", name: "Ellikqal'a", queries: ["ellikqala"] },
      { key: "kegeyli", name: "Kegeyli", queries: ["kegeyli"] },
      { key: "moynoq", name: "Mo'ynoq", queries: ["moynoq", "муйнак"] },
      { key: "qongirot", name: "Qo'ng'irot", queries: ["qongirot", "кунград"] },
      { key: "tortko'l", name: "To'rtko'l", queries: ["tortkol", "турткуль"] },
      { key: "xojayli", name: "Xo'jayli", queries: ["xojayli", "ходжейли"] },
      { key: "taxiatosh", name: "Taxiatosh", queries: ["taxiatosh"] },
      { key: "shumanay", name: "Shumanay", queries: ["shumanay"] },
    ],
  },
  {
    key: "samarqand",
    name: "Samarqand viloyati",
    queries: ["samarqand", "samarkand", "самарканд", "самарқанд"],
    districts: [
      { key: "bulungur", name: "Bulung'ur", queries: ["bulungur"] },
      { key: "ishtixon", name: "Ishtixon", queries: ["ishtixon", "иштыхан"] },
      { key: "jomboy", name: "Jomboy", queries: ["jomboy"] },
      { key: "kattaqorgon", name: "Kattaqo'rg'on", queries: ["kattaqorgon", "каттакурган"] },
      { key: "narpay", name: "Narpay", queries: ["narpay", "нарпай"] },
      { key: "nurobod", name: "Nurobod", queries: ["nurobod"] },
      { key: "oqdaryo", name: "Oqdaryo", queries: ["oqdaryo"] },
      { key: "pastdargom", name: "Pastdarg'om", queries: ["pastdargom"] },
      { key: "payariq", name: "Payariq", queries: ["payariq"] },
      { key: "paxtachi", name: "Paxtachi", queries: ["paxtachi"] },
      { key: "qoshrabot", name: "Qo'shrabot", queries: ["qoshrabot"] },
      { key: "toyloq", name: "Toyloq", queries: ["toyloq"] },
      { key: "urgut", name: "Urgut", queries: ["urgut", "ургут"] },
    ],
  },
  {
    key: "sirdaryo",
    name: "Sirdaryo viloyati",
    queries: ["sirdaryo", "syrdarya", "сырдарья", "сирдарё"],
    districts: [
      { key: "guliston", name: "Guliston", queries: ["guliston", "гулистан"] },
      { key: "boyovut", name: "Boyovut", queries: ["boyovut"] },
      { key: "hovos", name: "Hovos", queries: ["hovos"] },
      { key: "mirzaobod", name: "Mirzaobod", queries: ["mirzaobod"] },
      { key: "oqoltin", name: "Oqoltin", queries: ["oqoltin"] },
      { key: "sardoba", name: "Sardoba", queries: ["sardoba"] },
      { key: "sayxunobod", name: "Sayxunobod", queries: ["sayxunobod"] },
    ],
  },
  {
    key: "surxondaryo",
    name: "Surxondaryo viloyati",
    queries: ["surxondaryo", "surkhandarya", "сурхандарья", "сурхондарё"],
    districts: [
      { key: "termiz", name: "Termiz", queries: ["termiz", "термез"] },
      { key: "angor", name: "Angor", queries: ["angor"] },
      { key: "boysun", name: "Boysun", queries: ["boysun", "байсун"] },
      { key: "denov", name: "Denov", queries: ["denov", "денау"] },
      { key: "jarqorgon", name: "Jarqo'rg'on", queries: ["jarqorgon"] },
      { key: "kumqorgon", name: "Kumqo'rg'on", queries: ["kumqorgon"] },
      { key: "muzrabot", name: "Muzrabot", queries: ["muzrabot"] },
      { key: "oltinsoy", name: "Oltinsoy", queries: ["oltinsoy"] },
      { key: "qiziriq", name: "Qiziriq", queries: ["qiziriq"] },
      { key: "sariosiyo", name: "Sariosiyo", queries: ["sariosiyo"] },
      { key: "sherobod", name: "Sherobod", queries: ["sherobod", "шерабад"] },
      { key: "shurchi", name: "Sho'rchi", queries: ["shurchi"] },
      { key: "bandixon", name: "Bandixon", queries: ["bandixon"] },
    ],
  },
];

const REGION_SUFFIXES_DEEP = [
  "",
  "_tongi", "da_nimagap", "_oqshomi", "_uz",
  // Ta'lim
  " maktab", " maktabi", " school", " litsey", " litseychilar", " kollej", " universitet", " talabalar", " abituriyent", " ota_ona",
  // Kasb-hunar
  " ish", " ishchilar", " kasb", " mutaxassis", " texnik", " muhandis", " programist", " it", " dizayner",
  // Tibbiyot
  " shifokor", " tibbiyot", " dorixona", " klinika", " salomatlik",
  // Savdo / Iqtisod
  " bozor", " savdo", " do'kon", " mahsulot", " narx", " elon", " sotish", " sotib_olish", " business",
  // Transport
  " taksi", " avtobus", " poyezd", " transport", " haydovchi",
  // Oziq-ovqat
  " kafe", " restoran", " ovqat", " taomnoma", " oshxona",
  // Uy-joy / Ko'chmas mulk
  " kvartira", " uy", " ijara", " kommunal", " uylar",
  // Yangiliklar / Axborot
  " yangilik", " xabar", " news", " guruh", " chat", " kanal",
  // Sport
  " sport", " futbol", " tennis", " sport_zali",
  // Diniy / Madaniy
  " masjid", " diniy", " madaniyat",
  // Boshqa
  " fermer", " qishloq", " mehnat",
];

const REGION_SUFFIXES_QUICK = [
  "",
  "_tongi", "da_nimagap", "_oqshomi", "_uz",
  " maktab", " bozor", " savdo", " ish", " kafe", " yangilik", " guruh", " chat",
];

// Viloyat/tuman bo'yicha kengaytirilgan Telegram qidiruv vazifalarini tuzish
function buildRegionSearchTasks(regionKey = "all", districtKey = null, category = null) {
  const tasks = [];
  const seenQueryKeys = new Set();

  const addTask = (query, rKey, dKey, label) => {
    const q = String(query || "").trim();
    if (!q) return;
    const dedupKey = `${rKey}:${dKey || ""}:${q.toLowerCase()}`;
    if (seenQueryKeys.has(dedupKey)) return;
    seenQueryKeys.add(dedupKey);
    tasks.push({ query: q, regionKey: rKey, districtKey: dKey || null, label });
  };

  const targetRegions =
    regionKey && regionKey !== "all"
      ? UZBEKISTAN_REGIONS.filter((r) => r.key === regionKey)
      : UZBEKISTAN_REGIONS;

  const isSingleRegion = regionKey && regionKey !== "all";
  const suffixes = isSingleRegion ? REGION_SUFFIXES_DEEP : REGION_SUFFIXES_QUICK;

  for (const reg of targetRegions) {
    if (!districtKey || districtKey === "all") {
      // Viloyatning asosiy so'zlari bilan suffikslar
      const primaryLatin = reg.queries[0];
      if (primaryLatin && !primaryLatin.includes(" ")) {
        for (const s of suffixes) {
          addTask(`${primaryLatin}${s}`, reg.key, null, reg.name);
        }
      }
      for (const q of reg.queries) {
        addTask(q, reg.key, null, reg.name);
      }

      // Tumanlar bo'yicha ham yig'ish (har biriga o'z districtKey bilan)
      for (const dist of reg.districts) {
        const distPrimary = dist.queries[0];
        if (distPrimary && !distPrimary.includes(" ")) {
          const distSuffixes = isSingleRegion
            ? ["", "_oqshomi", "_tongi", "_uz", "da_nimagap", " bozor"]
            : ["", "_oqshomi", "_uz"];
          for (const s of distSuffixes) {
            addTask(`${distPrimary}${s}`, reg.key, dist.key, `${reg.name} · ${dist.name}`);
          }
        }
        for (const dq of dist.queries) {
          addTask(dq, reg.key, dist.key, `${reg.name} · ${dist.name}`);
        }
      }
    } else {
      const dist = reg.districts.find((d) => d.key === districtKey);
      if (dist) {
        for (const dq of dist.queries) {
          if (!dq.includes(" ")) {
            for (const s of REGION_SUFFIXES_DEEP) {
              addTask(`${dq}${s}`, reg.key, dist.key, `${reg.name} · ${dist.name}`);
            }
          } else {
            addTask(dq, reg.key, dist.key, `${reg.name} · ${dist.name}`);
          }
        }
      }
    }
  }

  // Soha bo'yicha kengaytirilgan global so'rovlar (viloyat bilan birga)
  const ALL_TOPIC_CATEGORIES = {
    maktab:      ["maktab", "school", "litsey", "ota_ona", "boshlangich", "maktabchilar", "o'quvchilar"],
    litsey:      ["litsey", "kollej", "texnikum", "akademik litsey", "kasb-hunar"],
    universitet: ["universitet", "oliy ta'lim", "talabalar", "akademiya", "instituti", "DTM", "abituriyent"],
    talabalar:   ["talabalar", "studentlar", "yotoqxona", "stipendiya"],
    kurs:        ["kurs", "repetitor", "english", "IELTS", "matematika", "fizika", "kimyo", "chet tili", "ona tili", "biologiya", "tarix"],
    it:          ["dasturchi", "programmer", "frontend", "backend", "python", "javascript", "flutter", "android", "ios", "it", "dizayner", "freelancer", "startup"],
    ish:         ["ish", "vakansiya", "ishchilar", "xodimlar", "mehnat"],
    biznes:      ["biznes", "tadbirkorlar", "startup", "investitsiya", "moliya", "bank"],
    tibbiyot:    ["shifokor", "tibbiyot", "doktor", "klinika", "dorixona", "farmatsevt", "stomatolog", "jarrohlık", "pediatr", "ginekolog", "psixolog"],
    kafe:        ["kafe", "restoran", "oshxona", "fast food", "taom", "pizza", "sushi", "dostavka", "ovqat yetkazish"],
    savdo:       ["savdo", "do'kon", "elon", "sotish", "mahsulot", "optom", "market", "tovar", "narxlar"],
    bozor:       ["bozor", "bazar", "market", "dehqon bozori", "yarmarka"],
    kvartira:    ["kvartira", "uy sotish", "ijara", "ko'chmas mulk", "qurilish", "remontchilar", "mebel"],
    transport:   ["taksi", "haydovchi", "avtobus", "marshrutka", "poyezd", "yuk tashish", "logistika"],
    sport:       ["futbol", "sport", "gym", "sport zali", "tennis", "boks", "kurash", "fitnes"],
    fermer:      ["fermer", "qishloq xo'jaligi", "meva", "sabzavot", "chorva", "bog' uyi", "dehqonchilik"],
    diniy:       ["masjid", "islom", "quron", "dars", "ustoz", "diniy"],
    yangilik:    ["yangiliklar", "xabarlar", "news", "axborot", "press", "media"],
    madaniyat:   ["madaniyat", "san'at", "kino", "teatr", "musiqa", "kitob"],
    mahalla:     ["mahalla", "qo'shnilar", "kooperativ", "kommunal"],
    bolalar:     ["bolalar", "ota-ona", "bola", "maktabgacha", "bog'cha", "kindergarten"],
  };

  // Agar category tanlangan bo'lsa, faqat shu soha so'rovlarini ishlat; aks holda barcha sohalar
  const topicEntries = category && category !== "all" && ALL_TOPIC_CATEGORIES[category]
    ? [[category, ALL_TOPIC_CATEGORIES[category]]]
    : Object.entries(ALL_TOPIC_CATEGORIES);

  for (const [catKey, catQueries] of topicEntries) {
    for (const reg of targetRegions) {
      for (const topicQ of catQueries) {
        for (const regQ of [reg.queries[0]]) {
          if (!regQ) continue;
          addTask(`${regQ} ${topicQ}`, reg.key, null, `${reg.name} · ${topicQ}`);
          addTask(`${topicQ} ${regQ}`, reg.key, null, `${reg.name} · ${topicQ}`);
        }
      }
    }
  }

  return tasks;
}

// Bitta query ni Telegramdan qidirib RegionGroup bazasiga saqlash
async function searchAndSaveRegionTask(client, task, seenIds = null) {
  const savedItems = [];
  const searchResult = await client.invoke(
    new Api.contacts.Search({ q: task.query, limit: 100 })
  );

  if (searchResult.chats && searchResult.chats.length > 0) {
    const bulkOps = [];
    for (const chat of searchResult.chats) {
      const chatId = chat.id.toString();
      // Faqat guruhlar va superguruhlar (kanallar va botlar umuman olinmaydi!)
      const isRealGroup =
        chat.className === "Chat" ||
        (chat.className === "Channel" && Boolean(chat.megagroup) && !chat.broadcast);
      if (!isRealGroup) continue;

      const username = chat.username || null;
      const link = username ? `https://t.me/${username}` : null;
      if (!link) continue;

      // Xabar yozish huquqini aniqlash (banned rights va default permissions)
      let canSendMessages = true;
      if (chat.defaultBannedRights && chat.defaultBannedRights.sendMessages) {
        canSendMessages = false;
      }

      // Guruh nomi va usernamesidan viloyat va tumanni aniqlash
      const detected = detectRegionAndDistrict(chat.title || "", username || "", "", task.query);
      let finalRegionKey = task.regionKey;
      let finalDistrictKey = task.districtKey || null;

      if (!finalDistrictKey && detected?.districtKey) {
        finalDistrictKey = detected.districtKey;
      }
      if (detected?.regionKey && (!finalRegionKey || finalRegionKey === "all")) {
        finalRegionKey = detected.regionKey;
      }

      const item = {
        regionKey: finalRegionKey,
        districtKey: finalDistrictKey,
        telegramId: chatId,
        name: chat.title || "",
        username,
        link,
        type: chat.megagroup ? "supergroup" : "group",
        membersCount: chat.participantsCount || 0,
        canSendMessages,
        about: "",
        searchQuery: task.query,
        lastCheckedAt: new Date(),
      };

      if (!seenIds || !seenIds.has(`${task.regionKey}:${chatId}`)) {
        if (seenIds) seenIds.add(`${task.regionKey}:${chatId}`);
        savedItems.push(item);
      }

      if (isDbConnected) {
        const setFields = {
          regionKey: item.regionKey,
          telegramId: item.telegramId,
          name: item.name,
          username: item.username,
          link: item.link,
          type: item.type,
          membersCount: item.membersCount,
          canSendMessages: item.canSendMessages,
          searchQuery: item.searchQuery,
          lastCheckedAt: item.lastCheckedAt,
        };
        if (item.districtKey) {
          setFields.districtKey = item.districtKey;
        }
        bulkOps.push({
          updateOne: {
            filter: { regionKey: item.regionKey, telegramId: item.telegramId },
            update: { $set: setFields },
            upsert: true,
          },
        });
      }
    }

    if (isDbConnected && bulkOps.length > 0) {
      try {
        await RegionGroup.bulkWrite(bulkOps, { ordered: false });
      } catch (err) {
        console.warn("RegionGroup bulkWrite ogohlantirish:", err.message);
      }
    }
  }

  return savedItems;
}

// Telegramdan guruhlarni sinxron qidirish funksiyasi
async function searchTelegramGroups(client, tasks, onCancelCheck = () => false) {
  const results = [];
  const seenIds = new Set();

  for (const task of tasks) {
    if (onCancelCheck()) break;
    try {
      const items = await searchAndSaveRegionTask(client, task, seenIds);
      results.push(...items);
      const ok = await sleepCancellable(350, onCancelCheck);
      if (!ok) break;
    } catch (err) {
      if (err.message && err.message.includes("FLOOD_WAIT")) {
        const sec = err.seconds || 5;
        console.warn(`[Region Search] FloodWait (${sec}s) kutilmoqda...`);
        const ok = await sleepCancellable((sec + 1) * 1000, onCancelCheck);
        if (!ok) break;
      } else {
        console.warn(`[Region Search] "${task.query}" qidiruvda xato:`, err.message);
      }
    }
  }

  return results;
}

const activeRegionCollectJobs = new Map(); // deviceId -> job

// Viloyatlar ro'yxatini olish
router.get("/region-groups/regions", (req, res) => {
  const regions = UZBEKISTAN_REGIONS.map((r) => ({
    key: r.key,
    name: r.name,
    districts: r.districts.map((d) => ({ key: d.key, name: d.name })),
  }));
  res.json({ regions });
});

// Fonda viloyat va tuman guruhlarini yig'ishni boshlash
router.post("/region-groups/collect", async (req, res) => {
  try {
    const { regionKey = "all", districtKey = null, category = null } = req.body || {};
    const deviceId = req.deviceId;

    const existingJob = activeRegionCollectJobs.get(deviceId);
    if (existingJob && existingJob.status === "running" && !existingJob.cancelRequested) {
      return res.json({ success: true, job: existingJob, alreadyRunning: true });
    }

    const clientData = await getClientForDevice(deviceId);
    if (!clientData || !clientData.client) {
      return res.status(400).json({
        success: false,
        error: "Telegram hisobiga ulanilmagan. Avval Telegram hisobingizga kiring.",
      });
    }

    const isAuthed = await clientData.client.isUserAuthorized().catch(() => false);
    if (!isAuthed) {
      return res.status(400).json({
        success: false,
        error: "Telegram hisobiga ulanilmagan.",
      });
    }

    const tasks = buildRegionSearchTasks(regionKey, districtKey, category);
    if (tasks.length === 0) {
      return res.status(400).json({ success: false, error: "Qidiruv uchun hudud topilmadi" });
    }

    const job = {
      id: "reg_job_" + Date.now(),
      deviceId,
      regionKey,
      districtKey,
      status: "running",
      progress: 2,
      totalTasks: tasks.length,
      completedTasks: 0,
      foundCount: 0,
      currentQuery: tasks[0].query,
      message: `${tasks[0].label} guruhlari yig'ilmoqda...`,
      cancelRequested: false,
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    activeRegionCollectJobs.set(deviceId, job);

    (async () => {
      const seenIds = new Set();
      try {
        for (let i = 0; i < tasks.length; i++) {
          if (job.cancelRequested) {
            job.status = "cancelled";
            job.message = `Guruh yig'ish to'xtatildi (${job.foundCount} ta guruh topildi)`;
            job.updatedAt = new Date().toISOString();
            return;
          }

          const task = tasks[i];
          job.currentQuery = task.query;
          job.message = `${task.label} ("${task.query}") tekshirilmoqda...`;
          job.updatedAt = new Date().toISOString();

          try {
            const items = await searchAndSaveRegionTask(clientData.client, task, seenIds);
            job.foundCount += items.length;
          } catch (err) {
            if (err.message && err.message.includes("FLOOD_WAIT")) {
              const sec = err.seconds || 5;
              job.message = `Telegram cheklovi (${sec}s) kutilmoqda...`;
              const ok = await sleepCancellable((sec + 1) * 1000, () => job.cancelRequested);
              if (!ok) {
                job.status = "cancelled";
                job.message = `Guruh yig'ish to'xtatildi (${job.foundCount} ta guruh topildi)`;
                job.updatedAt = new Date().toISOString();
                return;
              }
            } else {
              console.warn(`[Region Collect] "${task.query}" xato:`, err.message);
            }
          }

          job.completedTasks = i + 1;
          job.progress = Math.min(99, Math.max(2, Math.round(((i + 1) / tasks.length) * 100)));
          job.updatedAt = new Date().toISOString();

          const sleepOk = await sleepCancellable(350, () => job.cancelRequested);
          if (!sleepOk) {
            job.status = "cancelled";
            job.message = `Guruh yig'ish to'xtatildi (${job.foundCount} ta guruh topildi)`;
            job.updatedAt = new Date().toISOString();
            return;
          }
        }

        job.status = "completed";
        job.progress = 100;
        job.message = `Yakunlandi! ${job.foundCount} ta mavjud guruh/kanal topildi.`;
        job.updatedAt = new Date().toISOString();
      } catch (err) {
        job.status = "failed";
        job.message = err.message || "Guruh yig'ishda xatolik yuz berdi";
        job.updatedAt = new Date().toISOString();
      }
    })();

    res.json({ success: true, job });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.get("/region-groups/collect/status", (req, res) => {
  const job = activeRegionCollectJobs.get(req.deviceId) || null;
  res.json({ job });
});

router.post("/region-groups/collect/stop", (req, res) => {
  const job = activeRegionCollectJobs.get(req.deviceId);
  if (job && job.status === "running") {
    job.cancelRequested = true;
    job.status = "cancelled";
    job.message = `Guruh yig'ish to'xtatildi (${job.foundCount} ta topildi)`;
    job.updatedAt = new Date().toISOString();
  }
  res.json({ success: true, message: "Guruh yig'ish to'xtatildi" });
});

// Viloyat bo'yicha guruhlarni qidirish (Telegram API orqali)
router.post("/region-groups/search", async (req, res) => {
  try {
    const { regionKey, districtKey, forceRefresh } = req.body;
    if (!regionKey) {
      return res.status(400).json({ success: false, error: "Viloyat tanlanmadi" });
    }

    const region = UZBEKISTAN_REGIONS.find((r) => r.key === regionKey);
    if (!region) {
      return res.status(404).json({ success: false, error: "Viloyat topilmadi" });
    }

    // Agar so'nggi 6 soat ichida qidirilgan bo'lsa va force emas bo'lsa — keshdan qaytarish
    if (!forceRefresh && isDbConnected) {
      const cacheQuery = { regionKey };
      if (districtKey) cacheQuery.districtKey = districtKey;

      const recentCount = await RegionGroup.countDocuments({
        ...cacheQuery,
        lastCheckedAt: { $gte: new Date(Date.now() - 6 * 60 * 60 * 1000) },
      });

      if (recentCount > 0) {
        const cached = await RegionGroup.find(cacheQuery).sort({ membersCount: -1 });
        return res.json({
          success: true,
          fromCache: true,
          groups: cached.map((g) => ({
            id: g._id.toString(),
            regionKey: g.regionKey,
            districtKey: g.districtKey,
            name: g.name,
            username: g.username,
            link: g.link,
            type: g.type,
            membersCount: g.membersCount,
            about: g.about,
            searchQuery: g.searchQuery,
            lastCheckedAt: g.lastCheckedAt ? g.lastCheckedAt.toISOString() : null,
          })),
          total: cached.length,
        });
      }
    }

    // Telegram klientini olish
    const clientData = await getClientForDevice(req.deviceId);
    if (!clientData || !clientData.client) {
      if (isDbConnected) {
        const cacheQuery = { regionKey };
        if (districtKey) cacheQuery.districtKey = districtKey;
        const cached = await RegionGroup.find(cacheQuery).sort({ membersCount: -1 });
        if (cached.length > 0) {
          return res.json({
            success: true,
            fromCache: true,
            groups: cached.map((g) => ({
              id: g._id.toString(),
              regionKey: g.regionKey,
              districtKey: g.districtKey,
              name: g.name,
              username: g.username,
              link: g.link,
              type: g.type,
              membersCount: g.membersCount,
              about: g.about,
              searchQuery: g.searchQuery,
              lastCheckedAt: g.lastCheckedAt ? g.lastCheckedAt.toISOString() : null,
            })),
            total: cached.length,
          });
        }
      }
      return res.status(400).json({
        success: false,
        error: "Telegram hisobiga ulanilmagan. Avval Telegram hisobingizga kiring.",
      });
    }

    const isAuthed = await clientData.client.isUserAuthorized().catch(() => false);
    if (!isAuthed) {
      return res.status(400).json({
        success: false,
        error: "Telegram hisobiga ulanilmagan.",
      });
    }

    const tasks = buildRegionSearchTasks(regionKey, districtKey, category);
    const foundGroups = await searchTelegramGroups(clientData.client, tasks);

    const responseGroups = foundGroups.map((g) => ({
      id: g.telegramId,
      regionKey: g.regionKey,
      districtKey: g.districtKey,
      name: g.name,
      username: g.username,
      link: g.link,
      type: g.type,
      membersCount: g.membersCount,
      about: g.about,
      searchQuery: g.searchQuery,
      lastCheckedAt: new Date().toISOString(),
    }));

    responseGroups.sort((a, b) => (b.membersCount || 0) - (a.membersCount || 0));

    res.json({
      success: true,
      fromCache: false,
      groups: responseGroups,
      total: responseGroups.length,
    });
  } catch (err) {
    console.error("Region groups qidirishda xato:", err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Hududiy guruhlar sohalari bo'yicha kalit so'zlar
const REGION_CATEGORY_KEYWORDS = {
  maktab:      ["maktab", "school", "litsey", "ota_ona", "boshlangich"],
  litsey:      ["litsey", "kollej", "texnikum", "akademik litsey"],
  universitet: ["universitet", "oliy", "talabalar", "akademiya", "instituti"],
  talabalar:   ["talabalar", "studentlar", "yotoqxona", "stipendiya"],
  kurs:        ["kurs", "repetitor", "english", "ielts", "matematika", "fizika", "chet tili"],
  it:          ["dasturchi", "programmer", "frontend", "backend", "python", "javascript", "flutter", "android", "ios", "it", "dizayner", "freelancer"],
  ish:         ["ish", "vakansiya", "ishchilar", "xodimlar", "mehnat", "employer"],
  biznes:      ["biznes", "tadbirkorlar", "startup", "investitsiya", "moliya", "bank"],
  tibbiyot:    ["shifokor", "tibbiyot", "doktor", "klinika", "dorixona", "farmatsevt", "stomatolog", "jarrohlık", "salomatlik"],
  kafe:        ["kafe", "restoran", "oshxona", "fast food", "taom", "pizza", "sushi", "dostavka", "ovqat"],
  savdo:       ["savdo", "do'kon", "elon", "sotish", "mahsulot", "optom", "market", "tovar", "narx"],
  bozor:       ["bozor", "bazar", "market", "dehqon bozori"],
  kvartira:    ["kvartira", "uy", "ijara", "ko'chmas mulk", "qurilish", "remontchilar", "mebel"],
  transport:   ["taksi", "haydovchi", "avtobus", "marshrutka", "poyezd", "yuk tashish", "logistika", "transport"],
  sport:       ["futbol", "sport", "gym", "sport zali", "tennis", "boks", "kurash", "fitnes"],
  fermer:      ["fermer", "qishloq xo'jaligi", "meva", "sabzavot", "chorva", "bog' uyi", "dehqonchilik"],
  diniy:       ["masjid", "islom", "quron", "dars", "ustoz", "diniy"],
  yangilik:    ["yangiliklar", "xabarlar", "news", "axborot", "press", "media"],
  madaniyat:   ["madaniyat", "san'at", "kino", "teatr", "musiqa", "kitob"],
  mahalla:     ["mahalla", "qo'shnilar", "kooperativ", "kommunal", "uy-joy"],
  bolalar:     ["bolalar", "ota-ona", "bola", "maktabgacha", "bog'cha", "kindergarten"],
};

const REGION_CATEGORY_LABELS = {
  all:         "Barcha sohalar",
  maktab:      "Maktab",
  litsey:      "Litsey / Kollej",
  universitet: "Universitet",
  talabalar:   "Talabalar",
  kurs:        "O'quv kurslar",
  it:          "IT / Dasturlash",
  ish:         "Ish / Vakansiya",
  biznes:      "Biznes / Tadbirkorlik",
  tibbiyot:    "Tibbiyot",
  kafe:        "Kafe / Restoran",
  savdo:       "Savdo / Do'kon",
  bozor:       "Bozor / Elon",
  kvartira:    "Ko'chmas mulk / Ijara",
  transport:   "Transport / Taksi",
  sport:       "Sport",
  fermer:      "Fermer / Qishloq xo'jaligi",
  diniy:       "Diniy / Masjid",
  yangilik:    "Yangiliklar / Xabarlar",
  madaniyat:   "Madaniyat / San'at",
  mahalla:     "Mahalla / Qo'shnilar",
  bolalar:     "Bolalar / Ota-ona",
};

// Guruh nomi, username, tavsifi va qidiruv so'zidan viloyat va tumanni aniqlash logikasi
function detectRegionAndDistrict(name = "", username = "", about = "", searchQuery = "") {
  const fullText = `${name} ${username} ${about} ${searchQuery}`.toLowerCase();
  const uName = String(username || "").toLowerCase().replace(/[\s_'-]+/g, "");

  // 1. Tumanlar bo'yicha aniqlash (tuman aniqroq bo'lgani uchun avval tekshiriladi)
  for (const reg of UZBEKISTAN_REGIONS) {
    for (const dist of reg.districts) {
      for (const q of dist.queries) {
        if (!q || q.length < 3) continue;
        const qClean = q.toLowerCase().trim();
        const pattern = new RegExp(`(^|[^a-zA-Z0-9а-яА-ЯёЁ_])${qClean}([^a-zA-Z0-9а-яА-ЯёЁ_]|$)`, "i");
        if (pattern.test(fullText) || (uName && uName.includes(qClean.replace(/[\s_'-]+/g, "")))) {
          return { regionKey: reg.key, districtKey: dist.key };
        }
      }
    }
  }

  // 2. Agar tuman topilmasa, viloyat nomi bo'yicha aniqlash
  for (const reg of UZBEKISTAN_REGIONS) {
    for (const q of reg.queries) {
      if (!q || q.length < 3) continue;
      const qClean = q.toLowerCase().trim();
      const pattern = new RegExp(`(^|[^a-zA-Z0-9а-яА-ЯёЁ_])${qClean}([^a-zA-Z0-9а-яА-ЯёЁ_]|$)`, "i");
      if (pattern.test(fullText) || (uName && uName.includes(qClean.replace(/[\s_'-]+/g, "")))) {
        return { regionKey: reg.key, districtKey: null };
      }
    }
  }

  return null;
}

// Bazadagi guruhlarning viloyat va tumanini nomi/username orqali boyitish
async function autoEnrichRegionGroups() {
  try {
    if (!isDbConnected) return;
    const groups = await RegionGroup.find({}).limit(5000);
    let count = 0;
    for (const g of groups) {
      const detected = detectRegionAndDistrict(g.name, g.username, g.about, g.searchQuery);
      if (detected) {
        let changed = false;
        if (!g.districtKey && detected.districtKey) {
          g.districtKey = detected.districtKey;
          changed = true;
        }
        if (detected.regionKey && (g.regionKey === "all" || !g.regionKey)) {
          g.regionKey = detected.regionKey;
          changed = true;
        }
        if (changed) {
          await g.save();
          count++;
        }
      }
    }
    if (count > 0) {
      console.log(`[AutoEnrich] ${count} ta guruhning viloyat/tumani nomi va username orqali to'g'rilandi.`);
    }
  } catch (err) {
    console.warn("AutoEnrich xatosi:", err.message);
  }
}

// Hududiy guruhlarni filtrlash bo'yicha aqlli mantiq (bazadagi maydonlar + nom/username bo'yicha qidiruv)
function buildRegionGroupsFilter(params = {}) {
  const { regionKey, districtKey, category, writeStatus, canWriteOnly, search } = params;
  const conditions = [{ type: { $ne: "channel" } }];

  const reg =
    regionKey && regionKey !== "all"
      ? UZBEKISTAN_REGIONS.find((r) => r.key === regionKey)
      : null;

  // 1. Tuman filtri tanlangan bo'lsa:
  // Bazada districtKey mos kelishi YOKI guruh nomi/username/about/searchQuery da tuman kalit so'zi qatnashgan bo'lsa
  if (districtKey && districtKey !== "all") {
    const dist = reg?.districts.find((d) => d.key === districtKey);
    const distQueries = dist ? dist.queries : [districtKey];

    const distOr = [{ districtKey: districtKey }];

    distQueries.forEach((q) => {
      if (q && q.trim().length >= 3) {
        const regex = { $regex: q.trim(), $options: "i" };
        distOr.push(
          { name: regex },
          { username: regex },
          { about: regex },
          { searchQuery: regex }
        );
      }
    });

    conditions.push({ $or: distOr });
  } else if (regionKey && regionKey !== "all") {
    // 2. Faqat viloyat tanlangan bo'lsa:
    // Bazada regionKey mos kelishi YOKI viloyat tumanlarining biri bo'lishi YOKI nomida viloyat/tuman nomi bo'lishi
    const regOr = [{ regionKey: regionKey }];

    // Ushbu viloyat tumanlarining kalitlari
    if (reg?.districts && reg.districts.length > 0) {
      const distKeys = reg.districts.map((d) => d.key);
      regOr.push({ districtKey: { $in: distKeys } });

      // Tumanlarning nomlari va queries lari bo'yicha ham
      reg.districts.forEach((d) => {
        d.queries.forEach((dq) => {
          if (dq && dq.trim().length >= 4) {
            const dRegex = { $regex: dq.trim(), $options: "i" };
            regOr.push({ name: dRegex }, { username: dRegex });
          }
        });
      });
    }

    // Viloyatning o'zining kalit so'zlari
    if (reg?.queries) {
      reg.queries.forEach((rq) => {
        if (rq && rq.trim().length >= 3) {
          const rRegex = { $regex: rq.trim(), $options: "i" };
          regOr.push(
            { name: rRegex },
            { username: rRegex },
            { about: rRegex },
            { searchQuery: rRegex }
          );
        }
      });
    }

    conditions.push({ $or: regOr });
  }

  // Yozish huquqi filtri: "open" (ochiq), "closed" (yopiq), "all" (hammasi)
  if (writeStatus === "open" || canWriteOnly === "true" || canWriteOnly === true) {
    conditions.push({ canSendMessages: { $ne: false } });
  } else if (writeStatus === "closed") {
    conditions.push({ canSendMessages: false });
  }

  // Soha/kategoriya filtri
  if (category && category !== "all" && REGION_CATEGORY_KEYWORDS[category]) {
    const keywords = REGION_CATEGORY_KEYWORDS[category];
    const catOr = [];
    keywords.forEach((kw) => {
      catOr.push(
        { name: { $regex: kw, $options: "i" } },
        { searchQuery: { $regex: kw, $options: "i" } },
        { about: { $regex: kw, $options: "i" } }
      );
    });
    if (catOr.length > 0) {
      conditions.push({ $or: catOr });
    }
  }

  // Matnli qidiruv filtri
  if (search && String(search).trim()) {
    const searchRegex = { $regex: String(search).trim(), $options: "i" };
    conditions.push({
      $or: [
        { name: searchRegex },
        { username: searchRegex },
        { about: searchRegex },
        { searchQuery: searchRegex },
      ],
    });
  }

  if (conditions.length === 1) return conditions[0];
  return { $and: conditions };
}

// Saqlangan viloyat guruhlarini olish (faqat guruhlar)
router.get("/region-groups", async (req, res) => {
  try {
    if (!isDbConnected) {
      return res.json({ groups: [], total: 0 });
    }

    const { page = 1, limit = 50 } = req.query;
    const query = buildRegionGroupsFilter(req.query);

    const [groups, total] = await Promise.all([
      RegionGroup.find(query)
        .sort({ membersCount: -1 })
        .skip((page - 1) * limit)
        .limit(parseInt(limit)),
      RegionGroup.countDocuments(query),
    ]);

    res.json({
      groups: groups.map((g) => {
        let rKey = g.regionKey;
        let dKey = g.districtKey;
        if (!dKey || rKey === "all" || !rKey) {
          const detected = detectRegionAndDistrict(g.name, g.username, g.about, g.searchQuery);
          if (detected) {
            if (detected.districtKey && !dKey) dKey = detected.districtKey;
            if (detected.regionKey && (!rKey || rKey === "all")) rKey = detected.regionKey;
          }
        }
        return {
          id: g._id.toString(),
          regionKey: rKey,
          districtKey: dKey,
          name: g.name,
          username: g.username,
          link: g.link,
          type: g.type,
          membersCount: g.membersCount,
          canSendMessages: g.canSendMessages !== false,
          about: g.about,
          searchQuery: g.searchQuery,
          lastCheckedAt: g.lastCheckedAt ? g.lastCheckedAt.toISOString() : null,
        };
      }),
      total,
      page: parseInt(page),
      limit: parseInt(limit),
    });
  } catch (err) {
    res.status(500).json({ error: err.message, groups: [], total: 0 });
  }
});

// Hududiy guruhlarni saytda ko'rinadigan barcha ma'lumotlari bilan PDF shaklida eksport qilish
router.get("/region-groups/pdf", async (req, res) => {
  try {
    if (!isDbConnected) return res.status(503).json({ error: "MongoDB-ga ulanmagan" });

    const { regionKey = "all", districtKey = "all", category = "all", writeStatus = "all", search } = req.query;
    const query = buildRegionGroupsFilter(req.query);

    let regionTitle = "Barcha viloyatlar";
    let districtTitle = "Barcha tumanlar";
    let categoryTitle = REGION_CATEGORY_LABELS[category] || (category !== "all" ? category : "Barcha sohalar");
    let writeStatusTitle = writeStatus === "open" ? "Ochiq" : writeStatus === "closed" ? "Yopiq" : "Barcha guruhlar";

    if (regionKey && regionKey !== "all") {
      const reg = UZBEKISTAN_REGIONS.find((r) => r.key === regionKey);
      if (reg) {
        regionTitle = reg.name;
        if (districtKey && districtKey !== "all") {
          const dist = reg.districts.find((d) => d.key === districtKey);
          if (dist) districtTitle = dist.name;
        }
      }
    }

    const groups = await RegionGroup.find(query).sort({ membersCount: -1 });
    if (groups.length === 0) {
      return res.status(404).json({ error: "Tanlangan filtr bo'yicha guruhlar topilmadi" });
    }

    const doc = new PDFDocument({ margin: 30, size: "A4", layout: "landscape" });
    const fileRegLabel = regionKey && regionKey !== "all" ? regionKey : "barcha";
    const fileCatLabel = category && category !== "all" ? `-${category}` : "";
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="telegram-guruhlar-${fileRegLabel}${fileCatLabel}-${Date.now()}.pdf"`
    );
    doc.pipe(res);

    // Kirill va o'zbekcha harflarni to'g'ri chiqarish uchun tizim shriftini ulash
    const fontRegularCandidates = [
      "C:\\Windows\\Fonts\\arial.ttf",
      "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
      "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    ];
    const fontBoldCandidates = [
      "C:\\Windows\\Fonts\\arialbd.ttf",
      "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
      "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    ];

    const regularFontPath = fontRegularCandidates.find((p) => fs.existsSync(p));
    const boldFontPath = fontBoldCandidates.find((p) => fs.existsSync(p));

    const FONT_REGULAR = regularFontPath ? "CustomRegular" : "Helvetica";
    const FONT_BOLD = boldFontPath ? "CustomBold" : regularFontPath ? "CustomRegular" : "Helvetica-Bold";

    if (regularFontPath) doc.registerFont("CustomRegular", regularFontPath);
    if (boldFontPath) doc.registerFont("CustomBold", boldFontPath);

    // Yuqori banner
    doc.rect(30, 24, 782, 54).fill("#0f172a");
    doc.fillColor("#38bdf8").font(FONT_BOLD).fontSize(14).text("USERCOLLECT · TELEGRAM GURUHLARI RO'YXATI", 44, 32);

    let subInfo = `Viloyat: ${regionTitle}   |   Tuman: ${districtTitle}   |   Soha: ${categoryTitle}   |   Yozish: ${writeStatusTitle}`;
    if (search && String(search).trim()) {
      subInfo += `   |   Qidiruv: "${String(search).trim()}"`;
    }
    subInfo += `   |   Jami: ${groups.length.toLocaleString()} ta guruh   |   Sana: ${new Date().toLocaleString("uz-UZ")}`;

    doc
      .fillColor("#cbd5e1")
      .font(FONT_REGULAR)
      .fontSize(8.5)
      .text(subInfo, 44, 52, { width: 754 });

    let currentY = 90;

    function renderTableHeader(y) {
      doc.rect(30, y, 782, 24).fill("#1d4ed8");
      doc.fillColor("#ffffff").font(FONT_BOLD).fontSize(8.5);
      doc.text("№", 36, y + 7, { width: 32 });
      doc.text("Guruh nomi", 70, y + 7, { width: 195 });
      doc.text("Username", 268, y + 7, { width: 120 });
      doc.text("Viloyat / Tuman", 390, y + 7, { width: 140 });
      doc.text("A'zolar", 532, y + 7, { width: 65 });
      doc.text("Telegram Havolasi", 600, y + 7, { width: 145 });
      doc.text("Sana", 748, y + 7, { width: 60 });
      return y + 25;
    }

    currentY = renderTableHeader(currentY);

    const regionMap = new Map(UZBEKISTAN_REGIONS.map((r) => [r.key, r]));

    groups.forEach((g, idx) => {
      if (currentY > 540) {
        doc.addPage({ margin: 30, size: "A4", layout: "landscape" });
        currentY = renderTableHeader(30);
      }

      if (idx % 2 === 1) {
        doc.rect(30, currentY, 782, 24).fill("#f8fafc");
      }

      let rKey = g.regionKey;
      let dKey = g.districtKey;
      if (!dKey || rKey === "all" || !rKey) {
        const detected = detectRegionAndDistrict(g.name, g.username, g.about, g.searchQuery);
        if (detected) {
          if (detected.districtKey && !dKey) dKey = detected.districtKey;
          if (detected.regionKey && (!rKey || rKey === "all")) rKey = detected.regionKey;
        }
      }

      const regObj = regionMap.get(rKey);
      const regName = regObj ? regObj.name.replace(" viloyati", "").replace(" Respublikasi", "") : rKey;
      const distObj = regObj?.districts.find((d) => d.key === dKey);
      const locText = distObj ? `${regName} · ${distObj.name}` : regName;

      const groupName = (g.name || "Nomsiz guruh").replace(/[\r\n]+/g, " ").slice(0, 38);
      const usernameText = g.username ? `@${g.username}` : "—";
      const membersText = g.membersCount ? g.membersCount.toLocaleString() : "—";
      const linkText = g.link || "—";
      const dateText = g.lastCheckedAt
        ? new Date(g.lastCheckedAt).toLocaleDateString("uz-UZ")
        : "—";

      doc.fillColor("#0f172a").font(FONT_REGULAR).fontSize(8);
      doc.text((idx + 1).toString(), 36, currentY + 7, { width: 32 });

      doc.font(FONT_BOLD).text(groupName, 70, currentY + 7, { width: 195 });
      doc.font(FONT_REGULAR).fillColor("#334155").text(usernameText.slice(0, 24), 268, currentY + 7, { width: 120 });
      doc.fillColor("#0f172a").text(locText.slice(0, 28), 390, currentY + 7, { width: 140 });
      doc.font(FONT_BOLD).text(membersText, 532, currentY + 7, { width: 65 });

      if (g.link) {
        doc
          .font(FONT_REGULAR)
          .fillColor("#2563eb")
          .text(linkText.slice(0, 32), 600, currentY + 7, {
            width: 145,
            link: g.link,
            underline: true,
          });
      } else {
        doc.font(FONT_REGULAR).fillColor("#64748b").text("—", 600, currentY + 7, { width: 145 });
      }

      doc.fillColor("#475569").font(FONT_REGULAR).text(dateText, 748, currentY + 7, { width: 60 });

      doc.strokeColor("#e2e8f0").lineWidth(0.5).moveTo(30, currentY + 24).lineTo(812, currentY + 24).stroke();
      currentY += 25;
    });

    doc.end();
  } catch (err) {
    console.error("Region groups PDF xatosi:", err.message);
    if (!res.headersSent) res.status(500).json({ error: err.message });
  }
});

// Filtr bo'yicha yoki barcha yig'ilgan guruhlarni o'chirish
router.delete("/region-groups", async (req, res) => {
  try {
    if (!isDbConnected) return res.status(503).json({ error: "MongoDB-ga ulanmagan" });

    const { regionKey, districtKey } = req.query;
    const query = {};

    if (regionKey && regionKey !== "all") {
      query.regionKey = regionKey;
    }
    if (districtKey && districtKey !== "all") {
      query.districtKey = districtKey;
    }

    const result = await RegionGroup.deleteMany(query);
    res.json({
      success: true,
      count: result.deletedCount,
      message: `${result.deletedCount} ta guruh o'chirildi`,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Viloyat guruhini bittalab o'chirish
router.delete("/region-groups/:id", async (req, res) => {
  try {
    if (!isDbConnected) return res.status(503).json({ error: "MongoDB-ga ulanmagan" });
    await RegionGroup.findByIdAndDelete(req.params.id);
    res.json({ success: true, message: "Guruh o'chirildi" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.use("/api/v1", router);
app.use("/api", router);

// ========================================================
// 9. TELEGRAM WEB AUTH SAHIFASI
// ========================================================
app.get("/auth", (req, res) => {
  res.send(`<!DOCTYPE html>
<html lang="uz">
<head>
  <meta charset="UTF-8">
  <title>Telegram Hisobiga Ulanish</title>
  <style>
    * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    body { background: #0f172a; color: #f8fafc; display: flex; justify-content: center; align-items: center; min-height: 100vh; margin: 0; padding: 20px; }
    .card { background: #1e293b; border-radius: 12px; padding: 28px; width: 100%; max-width: 440px; box-shadow: 0 10px 25px rgba(0,0,0,0.5); }
    h2 { margin-top: 0; color: #38bdf8; font-size: 20px; text-align: center; }
    p { font-size: 13px; color: #94a3b8; text-align: center; margin-bottom: 20px; }
    label { font-size: 13px; font-weight: 500; display: block; margin-bottom: 6px; color: #cbd5e1; }
    input { width: 100%; padding: 10px 12px; border-radius: 6px; border: 1px solid #334155; background: #0f172a; color: white; margin-bottom: 16px; font-size: 14px; }
    input:focus { outline: none; border-color: #38bdf8; }
    button { width: 100%; padding: 11px; border: none; border-radius: 6px; background: #0284c7; color: white; font-weight: 600; font-size: 14px; cursor: pointer; transition: 0.2s; }
    button:hover { background: #0369a1; }
    .alert { padding: 10px; border-radius: 6px; font-size: 13px; margin-bottom: 15px; display: none; }
    .alert.success { background: rgba(16, 185, 129, 0.2); color: #34d399; border: 1px solid #10b981; }
    .alert.error { background: rgba(239, 68, 68, 0.2); color: #f87171; border: 1px solid #ef4444; }
  </style>
</head>
<body>
  <div class="card">
    <h2>Telegram Hisobiga Ulanish</h2>
    <p>Guruhlardan a'zolarni yig'ish uchun Telegram hisobingiz bilan tizimga kiring.</p>
    <div id="alertBox" class="alert"></div>

    <div id="stepPhone">
      <label>Telefon raqamingiz (+998901234567)</label>
      <input type="text" id="phoneInput" placeholder="+998901234567" />
      <button onclick="sendCode()" id="btnSend">Kodni yuborish</button>
    </div>

    <div id="stepCode" style="display: none;">
      <label>Telegram ilovasiga kelgan kod</label>
      <input type="text" id="codeInput" placeholder="12345" />
      <div id="box2fa" style="display: none;">
        <label>2FA (Ikki bosqichli) parol</label>
        <input type="password" id="pass2faInput" placeholder="Parolingiz..." />
      </div>
      <button onclick="verifyCode()" id="btnVerify">Tasdiqlash va Kirish</button>
    </div>
  </div>

  <script>
    function getDeviceId() {
      const urlParams = new URLSearchParams(window.location.search);
      const qDev = urlParams.get("deviceId");
      if (qDev) {
        localStorage.setItem("usercollect_device_id", qDev);
        return qDev;
      }
      let id = localStorage.getItem("usercollect_device_id");
      if (!id) {
        id = "dev_" + Math.random().toString(36).substring(2, 11) + "_" + Date.now();
        localStorage.setItem("usercollect_device_id", id);
      }
      return id;
    }

    const deviceId = getDeviceId();
    let phoneCodeHash = "";
    let userPhone = "";

    function showAlert(text, type) {
      const box = document.getElementById("alertBox");
      box.textContent = text;
      box.className = "alert " + type;
      box.style.display = "block";
    }

    async function sendCode() {
      const phone = document.getElementById("phoneInput").value.trim();
      if (!phone) return showAlert("Iltimos, telefon raqamini kiriting", "error");
      userPhone = phone;
      document.getElementById("btnSend").disabled = true;
      document.getElementById("btnSend").textContent = "Yuborilmoqda...";

      try {
        const res = await fetch("/api/telegram/send-code", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-device-id": deviceId },
          body: JSON.stringify({ phone, deviceId }),
        });
        const data = await res.json();
        if (!data.success) throw new Error(data.error);

        phoneCodeHash = data.phoneCodeHash;
        document.getElementById("stepPhone").style.display = "none";
        document.getElementById("stepCode").style.display = "block";
        showAlert("Kod Telegram ilovangizga yuborildi!", "success");
      } catch (err) {
        showAlert(err.message, "error");
        document.getElementById("btnSend").disabled = false;
        document.getElementById("btnSend").textContent = "Kodni yuborish";
      }
    }

    async function verifyCode() {
      const code = document.getElementById("codeInput").value.trim();
      const pass = document.getElementById("pass2faInput").value.trim();
      if (!code) return showAlert("Kodni kiriting", "error");

      document.getElementById("btnVerify").disabled = true;
      document.getElementById("btnVerify").textContent = "Tekshirilmoqda...";

      try {
        let endpoint = "/api/telegram/login";
        let body = { phone: userPhone, code, phoneCodeHash, deviceId };
        if (document.getElementById("box2fa").style.display === "block") {
          endpoint = "/api/telegram/2fa";
          body = { password: pass, deviceId };
        }

        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-device-id": deviceId },
          body: JSON.stringify(body),
        });
        const data = await res.json();

        if (data.requires2FA) {
          document.getElementById("box2fa").style.display = "block";
          showAlert("Hisobingizda 2FA yoqilgan. Parolingizni kiriting", "error");
          document.getElementById("btnVerify").disabled = false;
          document.getElementById("btnVerify").textContent = "Parolni tasdiqlash";
          return;
        }

        if (!data.success) throw new Error(data.error);

        showAlert("Muvaffaqiyatli ulandingiz! Sahifa yangilanmoqda...", "success");
        setTimeout(() => {
          window.location.href = "http://localhost:8080";
        }, 1200);
      } catch (err) {
        showAlert(err.message, "error");
        document.getElementById("btnVerify").disabled = false;
        document.getElementById("btnVerify").textContent = "Tasdiqlash va Kirish";
      }
    }
  </script>
</body>
</html>`);
});

// ========================================================
// 10. TELEGRAM AUTH API ENDPOINTS
// ========================================================
router.post("/telegram/send-code", async (req, res) => {
  try {
    const { phone } = req.body;
    const deviceId = req.deviceId;
    if (!phone) return res.status(400).json({ success: false, error: "Telefon raqami kiritilmadi" });

    const apiId = parseInt(process.env.TELEGRAM_API_ID);
    const apiHash = process.env.TELEGRAM_API_HASH;

    if (pendingAuthMap.has(deviceId)) {
      try {
        const prev = pendingAuthMap.get(deviceId);
        if (prev?.client) await prev.client.disconnect();
      } catch {}
      pendingAuthMap.delete(deviceId);
    }

    const session = new StringSession("");
    const client = new TelegramClient(session, apiId, apiHash, { connectionRetries: 3 });
    await client.connect();

    const { phoneCodeHash } = await client.sendCode({ apiId, apiHash }, phone.trim());
    pendingAuthMap.set(deviceId, { client, phone: phone.trim(), phoneCodeHash });

    res.json({ success: true, phoneCodeHash });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post("/telegram/login", async (req, res) => {
  try {
    const { code } = req.body;
    const deviceId = req.deviceId;
    if (!code) return res.status(400).json({ success: false, error: "Kod kiritilmadi" });

    const pending = pendingAuthMap.get(deviceId);
    if (!pending) return res.status(400).json({ success: false, error: "Avval kod yuboring" });

    const { client, phone, phoneCodeHash } = pending;

    try {
      await client.invoke(
        new Api.auth.SignIn({
          phoneNumber: phone,
          phoneCodeHash,
          phoneCode: code.trim(),
        })
      );
      const savedSession = client.session.save();
      const me = await client.getMe();
      const userId = me ? me.id.toString() : "";
      const accountName = me
        ? me.username
          ? `@${me.username}`
          : [me.firstName, me.lastName].filter(Boolean).join(" ")
        : "";

      // 1. TelegramAccount ga saqlash yoki yangilash (Eski a'zolar va guruhlar ASLO o'chirilmaydi!)
      // DIQQAT: deviceId bilan unikal saqlash — har bir qurilma o'z muhitida
      await TelegramAccount.findOneAndUpdate(
        { deviceId, telegramUserId: userId },
        {
          deviceId,
          telegramUserId: userId,
          phone,
          accountName,
          sessionString: savedSession,
          lastConnectedAt: new Date(),
        },
        { upsert: true, returnDocument: "after" }
      );

      // 2. Ushbu qurilmani ushbu hisobga bog'lash
      await DeviceSession.findOneAndUpdate(
        { deviceId },
        { deviceId, telegramUserId: userId },
        { upsert: true }
      );

      // 3. Client poolga qo'shish
      clientPool.set(`${deviceId}:${userId}`, client);
      pendingAuthMap.delete(deviceId);

      res.json({ success: true, message: "Muvaffaqiyatli ulandi" });

      // Fon rejimida ushbu qurilma va hisob uchun guruhlar ro'yxatini yangilash
      syncGroupsList(client, userId, deviceId).catch((e) =>
        console.warn("syncGroupsList fon xatosi:", e.message)
      );
    } catch (authErr) {
      if (authErr.errorMessage === "SESSION_PASSWORD_NEEDED") {
        return res.json({ success: false, requires2FA: true });
      }
      throw authErr;
    }
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post("/telegram/2fa", async (req, res) => {
  try {
    const { password } = req.body;
    const deviceId = req.deviceId;
    if (!password) return res.status(400).json({ success: false, error: "Parol kiritilmadi" });

    const pending = pendingAuthMap.get(deviceId);
    if (!pending) return res.status(400).json({ success: false, error: "Faol sessiya topilmadi" });

    const { client, phone } = pending;
    const apiId = parseInt(process.env.TELEGRAM_API_ID);
    const apiHash = process.env.TELEGRAM_API_HASH;

    await client.signInWithPassword({ apiId, apiHash }, { password: async () => password.trim() });
    const savedSession = client.session.save();
    const me = await client.getMe();
    const userId = me ? me.id.toString() : "";
    const accountName = me
      ? me.username
        ? `@${me.username}`
        : [me.firstName, me.lastName].filter(Boolean).join(" ")
      : "";

    // 1. TelegramAccount ga saqlash yoki yangilash
    // DIQQAT: deviceId bilan unikal saqlash — har bir qurilma o'z muhitida
    await TelegramAccount.findOneAndUpdate(
      { deviceId, telegramUserId: userId },
      {
        deviceId,
        telegramUserId: userId,
        phone,
        accountName,
        sessionString: savedSession,
        lastConnectedAt: new Date(),
      },
      { upsert: true, returnDocument: "after" }
    );

    // 2. Ushbu qurilmani ushbu hisobga bog'lash
    await DeviceSession.findOneAndUpdate(
      { deviceId },
      { deviceId, telegramUserId: userId },
      { upsert: true }
    );

    // 3. Client poolga qo'shish
    clientPool.set(`${deviceId}:${userId}`, client);
    pendingAuthMap.delete(deviceId);

    res.json({ success: true, message: "Muvaffaqiyatli ulandi" });

    syncGroupsList(client, userId, deviceId).catch((e) =>
      console.warn("syncGroupsList fon xatosi:", e.message)
    );
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Bosh sahifa
app.get("/", (req, res) => {
  res.json({
    status: "OK",
    db: isDbConnected ? "MongoDB Ulangan" : "MongoDB Ulanmagan",
    message: "Telegram Group Manager Backend (Multi-Device & Multi-Account qo'llab-quvvatlanadi)",
  });
});

app.listen(PORT, () => {
  console.log(`Backend server http://localhost:${PORT} manzilida ishga tushdi`);
});

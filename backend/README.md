# Telegram Guruh Menejeri — Backend (.js + MongoDB)

Faqat kerakli funksiyalardan iborat, toza JavaScript (`.js`) va **MongoDB** ma'lumotlar bazasida ishlaydigan backend xizmati.

---

## Asosiy Imkoniyatlar

1. **Guruh a'zolarini yig'ib olish (Telegram Scraper)**:
   - Siz qo'shilgan barcha Telegram guruhlarni ko'rish (`GET /api/groups`).
   - Tanlangan guruh a'zolarini to'liq yig'ib olish va MongoDB-ga saqlash (`POST /api/groups/:chatId/scrape`).
   - MongoDB-da compound index (`userId` + `groupId`) orqali dublikatlarni avtomatik oldini oladi.

2. **Alohida filtrlash (MongoDB orqali)**:
   - 🔹 **Username borlar** (`filter=username`): Faqat `@username` mavjud foydalanuvchilar.
   - 🔹 **Telefon raqami borlar** (`filter=phone`): Faqat telefon raqami ko'rinadigan a'zolar.
   - 🔹 **Ma'lumoti yashirilganlar** (`filter=hidden`): Username ham, telefon raqami ham yashiringan a'zolar.
   - 🔹 **Barchasi** (`filter=all`): Barcha a'zolar ro'yxati.

3. **PDF hujjat yaratish va yuklab olish**:
   - MongoDB-dagi tanlangan filtr bo'yicha a'zolarni toza jadval shaklida PDF formatda tayyorlab beradi (`GET /api/members/pdf`).

4. **Foydalanuvchilarni o'chirish**:
   - Bitta foydalanuvchini MongoDB-dan o'chirish: `DELETE /api/members/:userId`
   - Guruh yoki toifa bo'yicha barcha foydalanuvchilarni o'chirish: `DELETE /api/members`

---

## O'rnatish va Ishga Tushirish

### 1. Kutubxonalarni o'rnatish:
```bash
npm install
```

### 2. `.env` faylini sozlash:
```env
PORT=4000
MONGODB_URI=mongodb://127.0.0.1:27017/telegram_group_manager

# Telegram API sozlamalari (https://my.telegram.org dan olinadi)
TELEGRAM_API_ID=sizning_api_id
TELEGRAM_API_HASH=sizning_api_hash
TELEGRAM_BOT_TOKEN=sizning_bot_token (agar kerak bo'lsa)
```

### 3. Serverni ishga tushirish:
```bash
npm start
```
yoki o'zgarishlarni avtomatik kuzatib borish uchun:
```bash
npm run dev
```

---

## API Funksiyalar (Endpoints)

| Metod | Manzil | Tavsif |
|---|---|---|
| `GET` | `/api/groups` | Siz qo'shilgan guruhlar ro'yxati |
| `POST` | `/api/groups/:chatId/scrape` | Guruh a'zolarini yig'ib MongoDB-ga saqlash |
| `GET` | `/api/members` | A'zolarni ko'rish va filtrlash (`?filter=username\|phone\|hidden\|all`) |
| `GET` | `/api/members/pdf` | Tanlangan filtrdagi a'zolarni PDF qilib yuklab olish |
| `DELETE` | `/api/members/:userId` | Bitta foydalanuvchini MongoDB-dan o'chirish |
| `DELETE` | `/api/members` | Guruh yoki filtr bo'yicha a'zolarni MongoDB-dan o'chirish |
| `POST` | `/api/telegram/send-code` | Telefon raqamga Telegram tasdiqlash kodini yuborish |
| `POST` | `/api/telegram/login` | SMS kod orqali Telegram hisobiga kirish |
| `POST` | `/api/telegram/2fa` | 2FA parol bilan kirish |
| `GET` | `/api/telegram/status` | Telegram ulanish holatini tekshirish |

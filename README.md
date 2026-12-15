# 💬 ChatWave — تطبيق محادثة احترافي بأسلوب واتساب

موقع تواصل فوري مبني بـ **Node.js + Express + Socket.io** بواجهة شبيهة بواتساب ويب، يعمل على **Termux** أو **أي استضافة** تدعم Node.js.

## ✨ المميزات

| الميزة | التفاصيل |
|---|---|
| 💬 محادثات فورية | رسائل فردية وجماعية عبر WebSocket |
| ✅✅ علامات الحالة | ✓ أُرسلت · ✓✓ وُصلت · ✓✓ زرقاء قُرئت |
| ⌨️ يكتب الآن | مؤشر كتابة مباشر |
| 🟢 آخر ظهور | حالة الاتصال وآخر ظهور لكل مستخدم |
| 📎 المرفقات | صور وفيديو وملفات (حتى 25MB) |
| 🎙️ رسائل صوتية | تسجيل صوتي من المتصفح وإرساله |
| ↩️ الرد على رسالة | اقتباس الرسالة الأصلية |
| 🗑️ حذف الرسائل | حذف للجميع |
| 📱 الحالات (Stories) | نصية أو صور، تختفي تلقائيًا بعد 24 ساعة + عدّاد المشاهدات |
| 👥 المجموعات | إنشاء مجموعات واختيار الأعضاء ومشرف |
| 🔐 حسابات آمنة | تشفير كلمات المرور bcrypt + جلسات JWT (30 يومًا) |
| 👤 الملف الشخصي | الاسم، النبذة، صورة رمزية (تُقتطع تلقائيًا مربعة) |
| 🔍 بحث | البحث عن مستخدمين لبدء محادثة |
| 🌙 الوضع الليلي | فاتح / داكن |
| 🔔 تنبيه صوتي | نغمة عند وصول رسالة + عدّاد في العنوان |
| 📱 متجاوب | يعمل على الجوال والحاسوب (تصميم مثل واتساب ويب) |
| 💾 تخزين | قاعدة بيانات JSON خفيفة — لا يحتاج تثبيت قواعد بيانات |

## 🚀 التشغيل على Termux (أندرويد)

```bash
pkg update -y && pkg upgrade -y
pkg install nodejs-lts git -y
git clone https://github.com/darkshinra154-lgtm/vibe-code.git
cd vibe-code
npm install
npm start
```

ثم افتح المتصفح على: `http://localhost:3000`

لتشغيله في الخلفية واستمراره بعد إغلاق الجلسة:

```bash
pkg install tmux -y
tmux new -s chat
npm start
# اضغط Ctrl+B ثم D للخروج من الجلسة مع بقاء الخادم يعمل
# للعودة: tmux attach -t chat
```

لتخطي جدار الحماية والوصول من جهاز آخر على نفس الشبكة، اعرف عنوان IP الخاص بجهازك (`ifconfig` أو `pkg install net-tools -y && ifconfig`) وافتح من المتصفح: `http://<IP>:3000`

## ⚙️ GitHub Actions (اختبار ونشر تلقائي)

المشروع يأتي مع ثلاثة سير عمل جاهزة في `.github/workflows/`:

### 1️⃣ CI — اختبار تلقائي (`ci.yml`)
يعمل عند كل تعديل أو Pull Request على `main`:
- فحص صياغة جميع ملفات JavaScript
- تشغيل اختبارات دخان حقيقية (تسجيل، دخول، محادثة، Socket، علامات القراءة)

يمكنك تشغيلها محليًا أيضًا:
```bash
npm test        # يشغّل scripts/smoke.js على منفذ 3210
```

### 2️⃣ نشر صورة Docker تلقائيًا (`docker-publish.yml`)
عند كل دفع إلى `main` تُبنى صورة Docker وتُنشر على **GitHub Container Registry (ghcr.io)**:
- تجد الصورة في تبويب **Packages** بالمستودع
- لتشغيلها على أي سيرفر فيه Docker:
```bash
docker run -d --name chatwave -p 3000:3000 \
  -v chatwave-data:/app/data -v chatwave-uploads:/app/uploads \
  ghcr.io/darkshinra154-lgtm/vibe-code:latest
```
> ملاحظة: أول مرة، اجعل الحزمة عامة من `Packages → Package settings → Change visibility`، أو سجّل الدخول إلى ghcr.io بسلسلة PAT قبل السحب.

### 3️⃣ نشر على سيرفر خاص عبر SSH (`deploy-ssh.yml`)
يعمل عند كل دفع إلى `main` — **لا يفعل شيئًا حتى تضبط الأسرار**. لتفعيله أضف في `Settings → Secrets and variables → Actions`:

| السر | القيمة |
|---|---|
| `SSH_HOST` | عنوان الـ VPS (IP أو نطاق) |
| `SSH_USER` | مستخدم SSH |
| `SSH_PRIVATE_KEY` | المفتاح الخاص (id_rsa كاملًا) |
| `SSH_PORT` | (اختياري، الافتراضي 22) |
| `APP_DIR` | (اختياري، الافتراضي `/opt/chatwave`) |

السيرفر يجب أن يكون عليه Node.js و pm2 (`npm i -g pm2`) والمستودع مستنسخًا في `APP_DIR`. السكربت يسحب آخر نسخة، يثبت الاعتماديات ويعيد تشغيل التطبيق عبر pm2.

## ☁️ التشغيل على الاستضافة

يعمل على أي منصة تدعم Node.js 16+ (Render، Railway، Fly.io، VPS، استضافة cPanel بدعم Node):

```bash
npm install
npm start        # أو: node server.js
```

- المنفذ يُقرأ من متغير البيئة `PORT` تلقائيًا.
- على منصات مثل Render/Railway: أمر البناء `npm install` وأمر التشغيل `npm start`.
- **مهم:** منصات الاستضافة السحابية عادةً تمسح الملفات المرفوعة عند إعادة النشر، فالبيانات (مجلد `data/` و `uploads/`) محلية. للاستخدام الجاد ربط قاعدة بيانات دائمة.
- يمكن ضبط `JWT_SECRET` كمتغير بيئة للحفاظ على جلسات المستخدمين بين إعادة التشغيل.

## 🐳 التشغيل بـ Docker مباشرة

```bash
docker build -t chatwave .
docker run -d --name chatwave -p 3000:3000 \
  -v chatwave-data:/app/data -v chatwave-uploads:/app/uploads chatwave
```

## 🗂️ هيكل المشروع

```
├── server.js            # نقطة التشغيل
├── src/
│   ├── db.js            # تخزين JSON + دوال مساعدة
│   ├── auth.js          # JWT والمصادقة
│   ├── routes.js        # REST API (حسابات، محادثات، رفع، حالات)
│   └── socket.js        # المراسلة الفورية (Socket.io)
├── public/
│   ├── index.html       # الواجهة
│   ├── css/style.css    # التصميم (داكن/فاتح، متجاوب)
│   └── js/app.js        # منطق الواجهة
├── scripts/smoke.js     # اختبارات دخان (CI + npm test)
├── .github/workflows/   # CI + نشر Docker + نشر SSH
├── Dockerfile
├── uploads/             # الملفات المرفوعة (تُنشأ تلقائيًا)
├── data/                # قاعدة البيانات (تُنشأ تلقائيًا)
└── package.json
```

## 🔌 أهم مسارات الـ API

| المسار | الوظيفة |
|---|---|
| `POST /api/register` | إنشاء حساب |
| `POST /api/login` | تسجيل دخول |
| `GET/PUT /api/me` | الملف الشخصي |
| `GET /api/users?q=` | البحث عن مستخدمين |
| `GET/POST /api/chats` | المحادثات (فردية/مجموعات) |
| `GET /api/chats/:id/messages` | رسائل محادثة مع ترقيم |
| `DELETE /api/messages/:id` | حذف رسالة |
| `POST /api/upload` | رفع مرفق |
| `GET/POST /api/statuses` | الحالات (24 ساعة) |

أحداث Socket: `message:send` · `message:new` · `message:read` · `message:delete` · `typing` · `presence`

## ⚠️ ملاحظة

هذا مشروع تعليمي مستوحى من أسلوب واتساب — ليس تابعًا لـ WhatsApp Inc.، والتشفير هنا يكون عبر أمان طبقة النقل (HTTPS/WSS) وليس تشفيرًا من طرف إلى طرف.

## 📄 الترخيص

MIT

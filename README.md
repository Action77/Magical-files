# Magical Files

الواجهة (Netlify) ← `netlify/functions/api.js` ← Apps Script ← Drive + Sheets. الإشعارات: Apps Script ← `netlify/functions/push.js` ← Web Push.

## إعداد الإشعارات (مرة واحدة)
**Netlify ← Environment variables** أضف:
- `VAPID_PRIVATE_KEY` = المفتاح الخاص (سرّي، لا تضعه في GitHub أو config.js)
- `VAPID_PUBLIC_KEY` = المفتاح العام (نفس القيمة الموجودة في `public/config.js`)
- `VAPID_SUBJECT` = `mailto:بريدك@gmail.com`

**Apps Script ← Script Properties** أضف: `SITE_URL` = `https://magical-files.netlify.app`

ثم: شغّل `authorize` في Apps Script، وانشر New version، وأعد نشر Netlify (Clear cache and deploy).

## آيفون
Safari ← Share ← Add to Home Screen ← افتح التطبيق من الشاشة الرئيسية ← الجرس ← Turn on notifications. (يتطلب iOS 16.4 أو أحدث.)

# ملفات ماجيكال

الواجهة على Netlify ← دالة `netlify/functions/api.js` ← Google Apps Script ← (Drive للملفات + Sheets للبيانات + OAuth للمشرف).

## الجديد
- تصميم عربي RTL متجاوب.
- الملفات المتشابهة (`ex v8`, `ex v9`) تُجمَّع تلقائيًا: يظهر **الأحدث فقط** مع زر «عرض الإصدارات السابقة».
- المجموعة والإصدار يُستخرجان من اسم الملف عند الرفع (قابلان للتعديل).
- إشعار عند كل رفع: **إيميل** من Apps Script + جرس داخل الموقع + إشعار متصفح أثناء فتح الموقع.
- دخول المشرف بحساب Google (بدون كلمة مرور)، والتحقق في الخادم من قائمة `ADMIN_EMAILS`.

## 1) Apps Script
1. الصق `apps-script/Code.gs` في مشروعك.
2. Project Settings ← Script Properties، أضف:

| المفتاح | القيمة |
|---|---|
| `BACKEND_SECRET` | نفس قيمة `BACKEND_SECRET` في Netlify |
| `DRIVE_FOLDER_ID` | معرّف مجلد Drive |
| `SHEET_ID` | معرّف ملف Google Sheet (يُنشأ تبويب `files` تلقائيًا) |
| `ADMIN_EMAILS` | إيميلات المشرفين مفصولة بفاصلة |
| `CLIENT_ID` | (اختياري) نفس Client ID للتحقق من التوكن |
| `NOTIFY_EMAILS` | (اختياري) من يستلم إيميل الرفع، الافتراضي المشرفون |
| `SITE_URL` | (اختياري) رابط موقعك في الإيميل |

3. شغّل الدالة `authorize` مرة واحدة ووافق على الصلاحيات.
4. Deploy ← Manage deployments ← Edit ← **New version** (Execute as: Me، Access: Anyone). انسخ رابط `/exec`.

## 2) Drive
اجعل المجلد **Anyone with the link: Viewer** حتى يعمل التحميل للزوار. يجب أن يكون المشرفون محرّرين (Editor) على المجلد، لأن الرفع يتم مباشرة من المتصفح بحساب المشرف.

## 3) Google Cloud (OAuth)
في Authorized JavaScript origins أضف رابط Netlify (ورابط الدومين المخصص إن وجد). صلاحية `drive` حساسة؛ اترك التطبيق في Testing وأضف المشرفين كـ Test users، أو انشره للتحقق.

## 4) Netlify
متغيرات البيئة: `BACKEND_URL` (رابط `/exec`) و`BACKEND_SECRET`. الملف `config.js` يحتوي Client ID. ادفع المشروع إلى GitHub وسيُنشر تلقائيًا.

## ملاحظات
- حد الرفع 50MB (`MAX_MB` في `config.js`).
- إيميلات Apps Script محدودة بالحصة اليومية لحسابك (حوالي 100 للحساب المجاني).
- الإشعار أثناء إغلاق الموقع يصل بالإيميل؛ إشعارات الدفع الحقيقية (Web Push) تحتاج إعدادًا إضافيًا.

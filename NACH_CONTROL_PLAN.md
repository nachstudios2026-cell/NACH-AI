# NACH CONTROL — خطة التنفيذ والحالة

## المواصفات المعتمدة
- مستوى التحكم: FULL.
- الوصول: PRIVATE — مدير رئيسي واحد فقط.
- الواجهة: DARK — أسود وأزرق وسماوي.
- المستودع: nachstudios2026-cell/NACH-AI، الفرع main.
- بريد المدير المسموح به عند التهيئة: nach.studios2026@gmail.com.

## البنية التي تم إنشاؤها
- واجهة الإدارة: control.html، مع شاشة تهيئة المدير وتسجيل الدخول وعرض أولي لإحصائيات الخادم.
- مصدر الخادم: worker.js.
- Cloudflare Worker: nach-control-api.
- عنوان API: https://nach-control-api.nassimchibani2.workers.dev
- Cloudflare D1: nach-control-db.
- معرّف قاعدة البيانات: 678c29e0-b6f8-4e88-976a-596ce4e325c1.
- المنطقة الأساسية لقاعدة البيانات: WEUR.
- تم ربط D1 بالـ Worker باسم DB.
- تم إنشاء الجداول: admins, users, sessions, provider_configs, model_routes, audit_logs, usage_events, app_settings, admin_login_attempts.
- تم تفعيل workers.dev لهذا الـ Worker.
- موارد NEXIUM وNACH AI Pages الأخرى لم يتم تعديلها.

## ما يدعمه الخادم حالياً
- /health: حالة الخدمة والإعدادات دون كشف أسرار.
- /api/admin/bootstrap: إنشاء المدير الأول مرة واحدة باستخدام سر تهيئة.
- /api/admin/login و/api/admin/me و/api/admin/logout.
- جلسات HttpOnly/Secure/SameSite، رمز CSRF، اشتقاق كلمات المرور PBKDF2، وتحديد محاولات الدخول.
- /api/admin/overview و/api/admin/users وPATCH لحالة المستخدم.
- /api/admin/providers وPUT /api/admin/providers/openrouter لتخزين المفتاح مشفراً باستخدام AES-GCM.
- /api/admin/audit.
- جميع مسارات الإدارة محمية بالجلسة والتحقق من CSRF للطلبات المغيّرة.

## الإعدادات المتبقية قبل تفعيل الدخول
يجب إضافة سرّين من Cloudflare Dashboard إلى Worker nach-control-api:
1. ADMIN_BOOTSTRAP_TOKEN — قيمة عشوائية قوية لمرة واحدة لتهيئة المدير الأول.
2. DATA_ENCRYPTION_KEY — مفتاح Base64 ناتج عن 32 بايت عشوائية، لتشفير مفاتيح مزودي API داخل D1.
لا تضع هذه القيم في GitHub أو في رسائل عامة. لا ترسلها إلى ChatGPT. بعد إضافتها، يمكن تنفيذ التهيئة من خلال endpoint bootstrap، مع كلمة مرور المدير التي يختارها المالك بنفسه.

## متطلبات أمان مستمرة
- رابط control.html ليس حاجز أمان؛ التحقق الحقيقي في الخادم.
- لا تُعاد مفاتيح API أبداً إلى المتصفح بعد حفظها.
- لا تُسجل كلمات المرور أو مفاتيح API في سجلات التدقيق.
- تقييد CORS على أصل GitHub Pages المحدد.
- لا تُفعّل أي عمليات إدارة فعلية قبل تهيئة المدير الأول واختبار الوصول غير المصرح به.

## الحالة الحالية
- واجهة الإدارة: منشأة، وهي واجهة تأسيسية لم تكتمل بعد.
- قاعدة البيانات: منشأة والجداول جاهزة.
- Worker: منشور ومربوط بقاعدة البيانات، وتم تحديثه لدعم bootstrap state وتجديد CSRF عند استعادة الجلسة.
- تهيئة المدير والمصادقة: endpoints جاهزة وواجهة الدخول موجودة؛ تنتظر إضافة السرّين أعلاه.
- ربط الواجهة ببيانات API الحقيقية: تم ربط overview؛ وحدات إدارة المستخدمين ومفاتيح API تحتاج استكمال عناصر التحكم في الواجهة.
- OpenRouter: لم يتم إدخال مفتاحه أو حفظه بعد.

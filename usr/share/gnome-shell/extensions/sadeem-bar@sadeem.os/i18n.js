// i18n.js - Complete 18-language translations & RTL helpers for Sadeem Bar (GNOME 48-51 ESM)
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';

export const SUPPORTED_LANGUAGES = [
    'en', 'ar', 'fr', 'es', 'de', 'tr', 'ru', 'pt', 'it', 'zh',
    'hi', 'ur', 'ms', 'id', 'fa', 'ps', 'uz', 'tk',
];

export const RTL_LANGUAGES = ['ar', 'ur', 'fa', 'ps', 'he', 'prs'];
const RTL_LANGS = new Set(RTL_LANGUAGES);

export const STRINGS = {
    en: {
        apps: 'Applications',
        trash: 'Trash',
        show_desktop: 'Show Desktop',
        new_window: 'New Window',
        pin_to_bar: 'Pin to Bar',
        unpin: 'Unpin',
        close: 'Close',
        minimized: 'Minimized',
        more_apps: 'More Apps',
    },
    ar: {
        apps: 'التطبيقات',
        trash: 'سلة المهملات',
        show_desktop: 'إظهار سطح المكتب',
        new_window: 'نافذة جديدة',
        pin_to_bar: 'تثبيت في الشريط',
        unpin: 'إلغاء التثبيت',
        close: 'إغلاق',
        minimized: 'مصغّرة',
        more_apps: 'المزيد من التطبيقات',
    },
    fr: {
        apps: 'Applications',
        trash: 'Corbeille',
        show_desktop: 'Afficher le bureau',
        new_window: 'Nouvelle fenêtre',
        pin_to_bar: 'Épingler à la barre',
        unpin: 'Désépingler',
        close: 'Fermer',
        minimized: 'Réduite',
        more_apps: 'Plus d’applications',
    },
    es: {
        apps: 'Aplicaciones',
        trash: 'Papelera',
        show_desktop: 'Mostrar escritorio',
        new_window: 'Nueva ventana',
        pin_to_bar: 'Fijar en la barra',
        unpin: 'Desfijar',
        close: 'Cerrar',
        minimized: 'Minimizada',
        more_apps: 'Más aplicaciones',
    },
    de: {
        apps: 'Anwendungen',
        trash: 'Papierkorb',
        show_desktop: 'Schreibtisch anzeigen',
        new_window: 'Neues Fenster',
        pin_to_bar: 'An Leiste anheften',
        unpin: 'Lösen',
        close: 'Schließen',
        minimized: 'Minimiert',
        more_apps: 'Weitere Anwendungen',
    },
    tr: {
        apps: 'Uygulamalar',
        trash: 'Çöp Kutusu',
        show_desktop: 'Masaüstünü Göster',
        new_window: 'Yeni Pencere',
        pin_to_bar: 'Çubuğa Sabitle',
        unpin: 'Sabitlemeyi Kaldır',
        close: 'Kapat',
        minimized: 'Simge Durumunda',
        more_apps: 'Diğer Uygulamalar',
    },
    ru: {
        apps: 'Приложения',
        trash: 'Корзина',
        show_desktop: 'Показать рабочий стол',
        new_window: 'Новое окно',
        pin_to_bar: 'Закрепить на панели',
        unpin: 'Открепить',
        close: 'Закрыть',
        minimized: 'Свёрнуто',
        more_apps: 'Ещё приложения',
    },
    pt: {
        apps: 'Aplicações',
        trash: 'Lixo',
        show_desktop: 'Mostrar área de trabalho',
        new_window: 'Nova janela',
        pin_to_bar: 'Afixar na barra',
        unpin: 'Desafixar',
        close: 'Fechar',
        minimized: 'Minimizada',
        more_apps: 'Mais aplicações',
    },
    it: {
        apps: 'Applicazioni',
        trash: 'Cestino',
        show_desktop: 'Mostra scrivania',
        new_window: 'Nuova finestra',
        pin_to_bar: 'Fissa sulla barra',
        unpin: 'Rimuovi',
        close: 'Chiudi',
        minimized: 'Ridotta a icona',
        more_apps: 'Altre applicazioni',
    },
    zh: {
        apps: '应用程序',
        trash: '回收站',
        show_desktop: '显示桌面',
        new_window: '新建窗口',
        pin_to_bar: '固定到任务栏',
        unpin: '取消固定',
        close: '关闭',
        minimized: '已最小化',
        more_apps: '更多应用',
    },
    hi: {
        apps: 'ऐप्लिकेशन',
        trash: 'ट्रैश',
        show_desktop: 'डेस्कटॉप दिखाएँ',
        new_window: 'नई विंडो',
        pin_to_bar: 'बार पर पिन करें',
        unpin: 'अनपिन करें',
        close: 'बंद करें',
        minimized: 'मिनीमाइज़ किया गया',
        more_apps: 'और ऐप्लिकेशन',
    },
    ur: {
        apps: 'ایپلیکیشنز',
        trash: 'ردی کی ٹوکری',
        show_desktop: 'ڈیسک ٹاپ دکھائیں',
        new_window: 'نئی ونڈو',
        pin_to_bar: 'بار میں پن کریں',
        unpin: 'پن ہٹائیں',
        close: 'بند کریں',
        minimized: 'چھوٹی کی گئی',
        more_apps: 'مزید ایپس',
    },
    ms: {
        apps: 'Aplikasi',
        trash: 'Tong Sampah',
        show_desktop: 'Papar Desktop',
        new_window: 'Tetingkap Baharu',
        pin_to_bar: 'Semat ke Bar',
        unpin: 'Nyahsemat',
        close: 'Tutup',
        minimized: 'Diminimumkan',
        more_apps: 'Lagi Aplikasi',
    },
    id: {
        apps: 'Aplikasi',
        trash: 'Tempat Sampah',
        show_desktop: 'Tampilkan Desktop',
        new_window: 'Jendela Baru',
        pin_to_bar: 'Sematkan ke Bilah',
        unpin: 'Lepas Sematan',
        close: 'Tutup',
        minimized: 'Diminimalkan',
        more_apps: 'Aplikasi Lainnya',
    },
    fa: {
        apps: 'برنامه‌ها',
        trash: 'سطل زباله',
        show_desktop: 'نمایش میزکار',
        new_window: 'پنجره جدید',
        pin_to_bar: 'سنجاق به نوار',
        unpin: 'برداشتن سنجاق',
        close: 'بستن',
        minimized: 'کوچک‌شده',
        more_apps: 'برنامه‌های بیشتر',
    },
    ps: {
        apps: 'کاریالونه',
        trash: 'کثافت‌داني',
        show_desktop: 'ډیسکټاپ ښودل',
        new_window: 'نوې کړکۍ',
        pin_to_bar: 'په پټه کې ټینګول',
        unpin: 'له پټې لرې کول',
        close: 'بندول',
        minimized: 'کوچنۍ شوې',
        more_apps: 'نور کاریالونه',
    },
    uz: {
        apps: 'Ilovalar',
        trash: 'Chiqitdon',
        show_desktop: 'Ish stolini koʻrsatish',
        new_window: 'Yangi oyna',
        pin_to_bar: 'Panelga qadash',
        unpin: 'Paneldan olib tashlash',
        close: 'Yopish',
        minimized: 'Yigʻilgan',
        more_apps: 'Boshqa ilovalar',
    },
    tk: {
        apps: 'Programmalar',
        trash: 'Zibil sebedi',
        show_desktop: 'Iş stoluny görkez',
        new_window: 'Täze penjire',
        pin_to_bar: 'Panele berkitmek',
        unpin: 'Berkitmäni aýyrmak',
        close: 'Ýapmak',
        minimized: 'Kiçeldilen',
        more_apps: 'Beýleki programmalar',
    },
};

function parseLocaleToken(raw) {
    if (!raw || typeof raw !== 'string')
        return { full: '', base: '' };
    const clean = raw.trim().split('.')[0].split('@')[0].replace(/-/g, '_').toLowerCase();
    if (!clean || clean === 'c' || clean === 'posix')
        return { full: '', base: '' };
    const base = clean.split('_')[0];
    return { full: clean, base };
}

export function normalizeLangCode(raw) {
    const { full, base } = parseLocaleToken(raw);
    if (!base)
        return '';
    if (full === 'fa_af' || base === 'prs')
        return 'fa';
    return base;
}

function getRawPrimaryLangCode() {
    try {
        for (const key of ['LC_ALL', 'LC_MESSAGES', 'LANGUAGE', 'LANG']) {
            const val = GLib.getenv(key);
            if (!val || !val.trim())
                continue;
            const parts = key === 'LANGUAGE' ? val.split(':') : [val.split(':')[0]];
            for (const part of parts) {
                const { base } = parseLocaleToken(part);
                if (base)
                    return base;
            }
            if (key !== 'LANGUAGE')
                return 'en';
        }
        const langs = GLib.get_language_names?.() || [];
        for (const l of langs) {
            const { base } = parseLocaleToken(l);
            if (base)
                return base;
        }
    } catch (_e) {}
    return 'en';
}

export function getLang() {
    try {
        for (const key of ['LC_ALL', 'LC_MESSAGES', 'LANGUAGE', 'LANG']) {
            const val = GLib.getenv(key);
            if (!val || !val.trim())
                continue;
            if (key === 'LANGUAGE') {
                for (const part of val.split(':')) {
                    const code = normalizeLangCode(part);
                    if (code && (code in STRINGS))
                        return code;
                }
                continue;
            }
            const code = normalizeLangCode(val.split(':')[0]);
            if (code && (code in STRINGS))
                return code;
            return 'en';
        }
        const langs = GLib.get_language_names?.() || [];
        for (const l of langs) {
            const code = normalizeLangCode(l);
            if (code && (code in STRINGS))
                return code;
        }
    } catch (_e) {}
    return 'en';
}

export function isRtl(langCode = null) {
    if (langCode) {
        const { base } = parseLocaleToken(String(langCode).split(':')[0]);
        return RTL_LANGS.has(base);
    }
    try {
        if (globalThis.global?.stage && Clutter.get_default_text_direction() === Clutter.TextDirection.RTL)
            return true;
    } catch (_e) {}
    return RTL_LANGS.has(getRawPrimaryLangCode()) || RTL_LANGS.has(getLang());
}

export function t(key, langOverride = null) {
    const normOverride = langOverride ? normalizeLangCode(String(langOverride)) : '';
    const lang = normOverride && (normOverride in STRINGS) ? normOverride : getLang();
    return STRINGS[lang]?.[key] ?? STRINGS.en[key] ?? key;
}

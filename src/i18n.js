// Translations. The English text is the key: t('Camera') gives that text from src/lang/<code>.json, or the
// English when it has none yet. {name} in a text is filled in from vars: t('Saved "{name}"', { name }).
// Keys must be plain strings written inside t(...) (no ${...}), so scripts/lang.mjs can find them all:
// `npm run lang` adds new ones to every language file, and `npm run check` fails when a file is out of date.
// Modules the Node checks load on their own (emotes.js, poses.js, timeline.js) mark text with _t('...') instead,
// and the page that shows it calls t() on it. Don't name a local variable t in a file that uses t(): it hides this one.

/** Languages in the menu, by their own name. A new one needs src/lang/<code>.json (README → Translating). */
export const LANGS = {
  en: 'English', es: 'Español', 'pt-BR': 'Português (Brasil)', fr: 'Français', de: 'Deutsch', ru: 'Русский',
  ja: '日本語', ko: '한국어', 'zh-CN': '简体中文', 'zh-TW': '繁體中文', fa: 'فارسی',
};
const RTL = ['fa', 'ar', 'ur', 'he'];
const KEY = 'mcvt.lang';   // '' or missing: follow the system language

const browser = typeof document !== 'undefined';
const saved = (() => { try { return browser ? localStorage.getItem(KEY) || '' : ''; } catch { return ''; } })();
// The system language: an exact match (zh-TW), else Chinese by script, Portuguese as Brazilian, else by its first part (de-AT: de).
const nav = globalThis.navigator?.language || 'en';
const system = Object.keys(LANGS).find((c) => c.toLowerCase() === nav.toLowerCase())
  || (/^zh-(tw|hk|mo|hant)/i.test(nav) ? 'zh-TW' : /^zh/i.test(nav) ? 'zh-CN' : /^pt/i.test(nav) ? 'pt-BR' : nav.slice(0, 2).toLowerCase());
/** The chosen language ('' = Auto) and the one in use. */
export const choice = LANGS[saved] ? saved : '';
export const lang = choice || (LANGS[system] ? system : 'en');

const table = lang === 'en' || !browser ? {} : await fetch(new URL(`./lang/${lang}.json`, import.meta.url))
  .then((r) => r.json()).catch((e) => { console.warn(`No ${lang} translation`, e); return {}; });

export function t(text, vars = {}) {
  return (table[text] || text).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
}

/** Pick a language ('' = Auto) and reload, so every part of the page is built in it. */
export function setLang(code) {
  try { localStorage.setItem(KEY, code); } catch { /* storage blocked: stays as it is */ }
  location.reload();
}

// The page itself: direction, and index.html's fixed text (elements marked data-t: their text if it has letters, and
// their title, aria-label and placeholder).
if (browser) {
  document.documentElement.lang = lang;
  document.documentElement.dir = RTL.includes(lang) ? 'rtl' : 'ltr';
  for (const el of document.querySelectorAll('[data-t]')) {
    if (!el.children.length && /\p{L}/u.test(el.textContent)) el.textContent = t(el.textContent);
    for (const a of ['title', 'aria-label', 'placeholder']) if (el.hasAttribute(a)) el.setAttribute(a, t(el.getAttribute(a)));
  }
}

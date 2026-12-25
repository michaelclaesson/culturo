import { translator } from './translate.js';

const page = JSON.parse(document.getElementById('messages').textContent);
export const { lang, siteLanguage, languages } = page;
export const t = translator(page.messages, lang);
export const explain = e => e.key ? t(e.key, e.params) : e.message;

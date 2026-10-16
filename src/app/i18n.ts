import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import de from "./locales/de.json";
import en from "./locales/en.json";

export const SUPPORTED_LANGUAGES = ["de", "en"] as const;

// Systemsprache verwenden, Deutsch als Rückfall. Eine Sprachwahl in den Einstellungen kommt später.
const systemLanguage = navigator.language.slice(0, 2);

void i18n.use(initReactI18next).init({
  resources: { de: { translation: de }, en: { translation: en } },
  lng: (SUPPORTED_LANGUAGES as readonly string[]).includes(systemLanguage) ? systemLanguage : "de",
  fallbackLng: "de",
  interpolation: { escapeValue: false }, // React escaped bereits
});

export { i18n };

import { NativeModules, Platform } from 'react-native';
import I18N from './core';
import ru from './ru';
import uk from './uk';
import en from './en';

/* Перевод для телефона. Словари генерирует tools/sync-locales.js из locales/*.json, этот файл написан вручную. */
I18N.register('ru', ru);
I18N.register('uk', uk);
I18N.register('en', en);

/* Языки системы без лишних пакетов: на iOS из настроек, на Android из I18nManager. */
export function systemLocales() {
  try {
    if (Platform.OS === 'ios') {
      const s = NativeModules.SettingsManager && NativeModules.SettingsManager.settings;
      if (!s) return [];
      return s.AppleLanguages && s.AppleLanguages.length ? s.AppleLanguages : (s.AppleLocale ? [s.AppleLocale] : []);
    }
    const id = NativeModules.I18nManager && NativeModules.I18nManager.localeIdentifier;
    return id ? [id] : [];
  } catch (e) { return []; }
}

/* pref: 'auto' | 'ru' | 'uk' | 'en' */
export function applyLang(pref) { return I18N.set(pref, systemLocales()); }
applyLang('auto');

export const t = (key, params) => I18N.t(key, params);
export const tn = (key, n, params) => I18N.tn(key, n, params);
export default I18N;

import React, { useState } from 'react';
import I18N, { applyLang, t } from './i18n';
import { saveLang } from './store';
import { Pick } from './ui';

/* Выбор языка интерфейса: «Авто» (как в системе), Русский, Українська, English */
export function LangPick() {
  const [v, setV] = useState(I18N.pref());
  const options = [['auto', t('lang.auto')]].concat(I18N.LANGS.map((l) => [l, I18N.NAMES[l]]));
  return <Pick label={t('lang.label')} options={options} value={v} onChange={(x) => { setV(x); applyLang(x); saveLang(x); }} />;
}

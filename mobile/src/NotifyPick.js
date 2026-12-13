import React, { useEffect, useState } from 'react';
import { Card, T, Pick, Check } from './ui';
import I18N from './i18n';
const tr = (k, p) => I18N.t(k, p);
import { loadPrefs, savePrefs, resync } from './notify';

/* Настройки уведомлений: общий блок для учителя, ученика и родителя */
export function NotifyPick({ teacher }) {
  const [p, setP] = useState(null);
  const [note, setNote] = useState('');
  useEffect(() => { loadPrefs().then(setP); }, []);
  if (!p) return null;
  async function upd(patch) {
    const n = Object.assign({}, p, patch);
    setP(n); await savePrefs(n);
    const r = await resync(true);
    setNote(r === 'denied' ? tr('np.denied') : '');
  }
  return (
    <Card>
      <T bold>{tr('np.title')}</T>
      <Check label={tr('np.on')} value={p.on} onChange={(v) => upd({ on: v })} />
      {p.on ? <Pick label={tr('np.lead')} options={[[10, tr('np.m10')], [30, tr('np.m30')], [60, tr('np.h1')]]} value={p.lead} onChange={(v) => upd({ lead: v })} /> : null}
      {p.on && teacher ? <Check label={tr('np.digest')} value={p.digest} onChange={(v) => upd({ digest: v })} /> : null}
      {p.on && !teacher ? <Check label={tr('np.hw')} value={p.hw} onChange={(v) => upd({ hw: v })} /> : null}
      {note ? <T color="#B3261E" size={13}>{note}</T> : null}
      <T muted size={13}>{tr('np.note')}</T>
    </Card>
  );
}

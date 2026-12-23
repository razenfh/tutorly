import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Image, View } from 'react-native';
import * as Picker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { Screen, T, H1, Btn, Field, Err, row, useTheme } from './ui';
import I18N from './i18n';
const tr = (k) => I18N.t(k);

// Набор полей должен совпадать с server/auth.js, сервер проверяет всё ещё раз.
const FIELDS = {
  teacher: ['subjects', 'experience', 'about', 'phone', 'telegram', 'email'],
  student: ['grade', 'goal', 'about', 'phone', 'telegram', 'email'],
  parent: ['contactTime', 'about', 'phone', 'telegram', 'email'],
};
const MAX = { about: 500, phone: 30, telegram: 33, email: 100, subjects: 200, experience: 300, grade: 40, goal: 300, contactTime: 100 };
const LONG = ['about', 'experience', 'goal'];
const KEYBOARD = { phone: 'phone-pad', email: 'email-address' };
const ORDER = ['subjects', 'experience', 'grade', 'goal', 'contactTime', 'about', 'phone', 'telegram', 'email'];

export function Avatar({ src, size = 64 }) {
  const t = useTheme();
  const style = { width: size, height: size, borderRadius: size / 2, backgroundColor: t.line };
  return src ? <Image accessibilityLabel={tr('prof.photo')} source={{ uri: src }} style={style} /> : <View style={style} />;
}

/* Квадратный кадр выбирает сама галерея, здесь только уменьшаем. null: человек отменил выбор. */
async function pickSquare() {
  const result = await Picker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 1, exif: false });
  if (result.canceled) return null;
  const { uri, width, height } = result.assets[0];
  const side = Math.min(width, height);
  const ctx = ImageManipulator.manipulate(uri);
  // на iOS и Android редактор может вернуть не квадрат, поэтому обрезаем по центру сами
  ctx.crop({ originX: Math.floor((width - side) / 2), originY: Math.floor((height - side) / 2), width: side, height: side }).resize({ width: 512 });
  const image = await ctx.renderAsync();
  try { return (await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.9, base64: true })).base64; }
  finally { image.release(); ctx.release(); }
}

export const hasProfile = (profile) => ORDER.some((k) => profile?.[k]);
export function ProfileLines({ profile }) {
  return ORDER.filter((k) => profile?.[k]).map((k) => (
    <T key={k} size={14}><T muted size={14}>{tr('prof.' + k) + ': '}</T>{profile[k]}</T>
  ));
}

export function ProfileScreen({ api, onBack, onSaved }) {
  const [role, setRole] = useState('');
  const [values, setValues] = useState({});
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [avatar, setAvatar] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setErr('');
    api.profile()
      .then((j) => { if (active) { setValues({ ...j.profile, name: j.account.name }); setAvatar(j.avatar || ''); setRole(j.account.role); } })
      .catch((e) => { if (active && e.code !== 'expired') setErr(e.message); });
    return () => { active = false; };
  }, [api, attempt]);
  const set = (k) => (v) => { setNote(''); setValues((old) => ({ ...old, [k]: v })); };
  async function save() {
    if (busy) return;
    setBusy(true); setErr(''); setNote('');
    try {
      const profile = Object.fromEntries(FIELDS[role].map((k) => [k, values[k] || '']));
      const j = await api.saveProfile(values.name, profile);
      await onSaved(j.account.name);
      setNote(tr('prof.saved'));
    } catch (e) { if (e.code !== 'expired') setErr(e.message); } finally { setBusy(false); }
  }
  async function photo(remove) {
    if (busy) return;
    setBusy(true); setErr(''); setNote('');
    try {
      let image;
      if (!remove) {
        try { image = await pickSquare(); } catch (e) { throw new Error(tr('srv.avatarBad')); }
        if (!image) return;
      }
      const j = remove ? await api.removeAvatar() : await api.saveAvatar(image);
      setAvatar(j.avatar);
      setNote(tr('prof.saved'));
    } catch (e) { if (e.code !== 'expired') setErr(e.message); } finally { setBusy(false); }
  }
  const field = (k, max) => (
    <Field key={k} label={tr('prof.' + k)} value={values[k] || ''} onChangeText={set(k)} maxLength={max}
      multiline={LONG.includes(k)} numberOfLines={LONG.includes(k) ? 3 : 1} keyboardType={KEYBOARD[k]}
      autoCapitalize={k === 'email' || k === 'telegram' ? 'none' : 'sentences'} autoCorrect={LONG.includes(k)} />
  );
  return (
    <Screen>
      <Btn small title={tr('p.backArrow')} onPress={onBack} />
      {role ? (<>
        <H1>{tr('prof.' + role)}</H1>
        <T muted>{tr(role === 'teacher' ? 'prof.seenTeacher' : 'prof.seenOther')}</T>
        <View style={{ alignItems: 'center', gap: 10 }}>
          <Avatar src={avatar} size={96} />
          <View style={row}>
            <Btn small title={tr('prof.photoPick')} onPress={() => photo(false)} disabled={busy} />
            {avatar ? <Btn small kind="danger" title={tr('prof.photoRemove')} onPress={() => photo(true)} disabled={busy} /> : null}
          </View>
        </View>
        {field('name', 60)}
        {FIELDS[role].map((k) => field(k, MAX[k]))}
        <Err>{err}</Err>
        {note ? <T bold>{note}</T> : null}
        <Btn kind="primary" title={busy ? tr('p.wait') : tr('common.save')} onPress={save} disabled={busy} />
      </>) : err ? (<>
        <Err>{err}</Err>
        <Btn title={tr('v.refresh')} onPress={() => setAttempt((n) => n + 1)} />
      </>) : <ActivityIndicator />}
    </Screen>
  );
}

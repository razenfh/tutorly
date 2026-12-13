import React from 'react';
import { Alert, Linking } from 'react-native';
import { Card, T, Btn } from './ui';
import I18N from './i18n';
const tr = (k, p) => I18N.t(k, p);

export const CONTACT = { email: 'tutorly.dev@gmail.com', tg: 'razen_fh' };

async function open(url, fallback) {
  try { await Linking.openURL(url); } catch (e) { Alert.alert(tr('fb.failTitle'), fallback); }
}
export const openTelegram = () => open('https://t.me/' + CONTACT.tg, 'Telegram: @' + CONTACT.tg);
export const openMail = () => open('mailto:' + CONTACT.email + '?subject=' + encodeURIComponent(tr('fb.subject')), tr('fb.mailLbl') + ': ' + CONTACT.email);

/* Быстрое меню: кнопка в шапке учителя */
export function askFeedback() {
  Alert.alert(tr('hdr.feedback'), 'Telegram: @' + CONTACT.tg + '\n' + tr('fb.mailLbl') + ': ' + CONTACT.email, [
    { text: tr('demo.c2'), onPress: openTelegram },
    { text: tr('fb.mailLbl'), onPress: openMail },
    { text: tr('common.cancel'), style: 'cancel' },
  ]);
}

export function FeedbackCard() {
  return (
    <Card>
      <T bold>{tr('hdr.feedback')}</T>
      <T muted size={13}>{tr('fb.intro')}</T>
      <Btn title={tr('fb.tg')} onPress={openTelegram} />
      <Btn title={tr('fb.mail')} onPress={openMail} />
    </Card>
  );
}

import React from 'react';
import { Alert, Linking } from 'react-native';
import { Card, T, Btn } from './ui';

export const CONTACT = { email: 'tutorly.dev@gmail.com', tg: 'razen_fh' };

async function open(url, fallback) {
  try { await Linking.openURL(url); } catch (e) { Alert.alert('Не удалось открыть', fallback); }
}
export const openTelegram = () => open('https://t.me/' + CONTACT.tg, 'Telegram: @' + CONTACT.tg);
export const openMail = () => open('mailto:' + CONTACT.email + '?subject=' + encodeURIComponent('Tutorly: обратная связь'), 'Почта: ' + CONTACT.email);

/* Быстрое меню: кнопка в шапке учителя */
export function askFeedback() {
  Alert.alert('Обратная связь', 'Telegram: @' + CONTACT.tg + '\nПочта: ' + CONTACT.email, [
    { text: 'Telegram', onPress: openTelegram },
    { text: 'Почта', onPress: openMail },
    { text: 'Отмена', style: 'cancel' },
  ]);
}

export function FeedbackCard() {
  return (
    <Card>
      <T bold>Обратная связь</T>
      <T muted size={13}>Нашли ошибку или есть идея, как сделать удобнее? Напишите разработчику.</T>
      <Btn title="Написать в Telegram" onPress={openTelegram} />
      <Btn title="Написать на почту" onPress={openMail} />
    </Card>
  );
}

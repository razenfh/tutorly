import React, { useState } from 'react';
import { AccessibilityInfo,Animated,KeyboardAvoidingView,Text, View, Pressable, TextInput, StyleSheet, useColorScheme, Appearance, ScrollView, RefreshControl, SafeAreaView, Platform, StatusBar } from 'react-native';
import { saveTheme } from './store';
import I18N from './i18n';
const tr = (k, p) => I18N.t(k, p);

const LIGHT={dark:false,bg:'#f6f6f6',surface:'#ffffff',ink:'#111111',muted:'#606060',line:'#dedede',accent:'#111111',accentInk:'#ffffff',soft:'#eaeaea',red:'#161616',ok:'#363636'};
const DARK={dark:true,bg:'#000000',surface:'#111111',ink:'#f5f5f5',muted:'#adadad',line:'#303030',accent:'#fafafa',accentInk:'#080808',soft:'#242424',red:'#ffffff',ok:'#d6d6d6'};
export const useTheme = () => (useColorScheme() === 'dark' ? DARK : LIGHT);

/* Выбор темы: 'auto' (как в системе), 'light', 'dark'. Appearance.setColorScheme переопределяет схему для всего приложения. */
let themePref = 'dark';
export function applyTheme(pref) {
  themePref = pref === 'light' || pref === 'dark' ? pref : 'auto';
  try { if (Appearance.setColorScheme) Appearance.setColorScheme(themePref); } catch (e) { /* старая версия React Native: остаётся тема системы */ }
}
export function ThemePick() {
  const [v, setV] = useState(themePref);
  return <Pick label={tr('set.theme')} options={[['auto', tr('lang.auto')], ['light', tr('set.themeLight')], ['dark', tr('set.themeDark')]]} value={v} onChange={(x) => { setV(x); applyTheme(x); saveTheme(x); }} />;
}

export function Skeleton(){
  const t=useTheme();
  return <View accessible accessibilityLabel={tr('p.wait')} style={{gap:16}}>
    {[55,100,82,90].map(w=><View key={w} style={{width:w+'%',height:48,borderRadius:12,backgroundColor:t.line}}/>)}
  </View>;
}
export function Screen({ children, onRefresh, refreshing, scroll = true }) {
  const t = useTheme();
  const opacity=React.useRef(new Animated.Value(1)).current;
  React.useEffect(()=>{
    let active=true;
    AccessibilityInfo.isReduceMotionEnabled().then(reduced=>{
      if(!active||reduced)return;
      opacity.setValue(0.7);
      Animated.timing(opacity,{toValue:1,duration:160,useNativeDriver:true}).start();
    });
    return ()=>{active=false;opacity.stopAnimation()};
  },[opacity]);
  const top = Platform.OS === 'android' ? StatusBar.currentHeight || 0 : 0;
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg, paddingTop: top }}>
      <StatusBar barStyle={t.dark ? 'light-content' : 'dark-content'} backgroundColor={t.bg} />
      <KeyboardAvoidingView style={{flex:1}} behavior={Platform.OS==='ios'?'padding':undefined}>
      <Animated.View style={{flex:1,opacity}}>
      {scroll ? (
        <ScrollView contentContainerStyle={{ padding: 18, paddingBottom: 60, gap: 14,width:'100%',maxWidth:820,alignSelf:'center' }} keyboardShouldPersistTaps="handled"
          refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={t.accent} /> : undefined}>
          {children}
        </ScrollView>
      ) : children}
      </Animated.View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
export function T({ children, style, muted, bold, size, color }) {
  const t = useTheme();
  return <Text style={[{ color: color || (muted ? t.muted : t.ink), fontSize: size || 15, fontWeight: bold ? '700' : '400' }, style]}>{children}</Text>;
}
export function H1({ children }) { return <T bold size={28} style={{ marginBottom: 2 }}>{children}</T>; }
export function H3({ children }) { return <T bold size={16} style={{ marginTop: 10 }}>{children}</T>; }
export function Card({ children, style, onPress }) {
  const t = useTheme();
  const s = [{ backgroundColor: t.surface, borderColor: t.line, borderWidth: 1, borderRadius: 16, padding: 18, gap: 8 }, style];
  return onPress ? <Pressable accessibilityRole="button" onPress={onPress} style={s}>{children}</Pressable> : <View style={s}>{children}</View>;
}
export function Btn({ title, onPress, kind, disabled, small }) {
  const t = useTheme();
  const bg = kind === 'primary' ? t.accent : t.surface;
  const fg = kind === 'primary' ? t.accentInk : kind === 'danger' ? t.red : t.ink;
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button"
      style={{ minHeight: small ? 44 : 48, paddingHorizontal: 16, borderRadius: 8, borderWidth: 1, borderStyle:kind==='danger'?'dashed':'solid', borderColor: kind === 'primary' ? t.accent : kind==='danger'?t.muted:t.line, backgroundColor: bg, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.55 : 1, alignSelf: small ? 'flex-start' : 'stretch' }}>
      <Text style={{ color: fg, fontWeight: '600', fontSize: small ? 14 : 16 }}>{title}</Text>
    </Pressable>
  );
}
export function Field({ label, ...p }) {
  const t = useTheme();
  return (
    <View style={{ gap: 4 }}>
      <T muted size={13} bold>{label}</T>
      <TextInput keyboardAppearance={t.dark?'dark':'light'} cursorColor={t.accent} selectionColor={t.dark?'#666666':'#cccccc'} accessibilityLabel={label} placeholderTextColor={t.muted} {...p}
        style={{ minHeight: 48, borderWidth: 1, borderColor: t.line, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, color: t.ink, backgroundColor: t.surface, fontSize: 16, textAlignVertical: p.multiline ? 'top' : 'center' }} />
    </View>
  );
}
export function Chip({ title, on, onPress }) {
  const t = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityState={{selected:!!on}} onPress={onPress} style={{ paddingHorizontal: 12, minHeight: 44, borderRadius: 999, borderWidth: 1, justifyContent: 'center', borderColor: on ? t.accent : t.line, backgroundColor: on ? t.soft : t.surface }}>
      <Text style={{ color: on ? t.accent : t.ink, fontWeight: '600' }}>{title}</Text>
    </Pressable>
  );
}
export function Err({ children }) { const t = useTheme(); return children ? <Text accessibilityRole="alert" style={{ color: t.red, borderLeftColor:t.ink, borderLeftWidth:3, paddingLeft:10, fontWeight: '600' }}>{children}</Text> : null; }
export const row = { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' };
export const styles = StyleSheet.create({ row: row });

export function Pick({ label, options, value, onChange }) {
  return (
    <View style={{ gap: 4 }}>
      {label ? <T muted size={13} bold>{label}</T> : null}
      <View style={row}>{options.map(([v, title]) => <Chip key={String(v)} title={title} on={v === value} onPress={() => onChange(v)} />)}</View>
    </View>
  );
}
export function Check({ label, value, onChange }) {
  const t = useTheme();
  return (
    <Pressable onPress={() => onChange(!value)} accessibilityRole="checkbox" accessibilityState={{ checked: !!value }} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 }}>
      <View style={{ width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: value ? t.accent : t.line, backgroundColor: value ? t.accent : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
        {value ? <Text style={{ color: t.accentInk, fontWeight: '800' }}>✓</Text> : null}
      </View>
      <T style={{ flex: 1 }}>{label}</T>
    </Pressable>
  );
}

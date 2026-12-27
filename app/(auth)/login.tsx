import React, { useState } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, Image,
  KeyboardAvoidingView, Platform, ScrollView, ActivityIndicator,
} from 'react-native';
import { TextInput } from '@/components/ui/TextInput';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Colors, Spacing, Radius, Typography } from '@/constants/theme';
import { login } from '@/api/auth.api';
import { useAuth } from '@/contexts/AuthContext';
import { isEmail } from '@/utils/validators';
import { schoolLogoUrl } from '@/utils/branding';
import { opensAt } from '@/utils/authWait';

/** What the server said about the last wrong password (school-backend services/loginLockout). */
type Guard = { failed: number; max: number; left: number; lockHours: number; locked: boolean; until: string | null };

/**
 * Five wrong passwords lock an account for a day. After each wrong one this
 * says how many tries are left; once locked, when it opens again and how to
 * unlock it sooner.
 */
function AttemptNotice({ guard, onReset }: { guard: Guard; onReset: () => void }) {
  if (guard.locked) {
    const when = opensAt(guard.until);
    return (
      <View style={[s.guardBox, s.guardBoxLocked]} accessibilityRole="alert">
        <Ionicons name="lock-closed" size={18} color={Colors.danger} style={s.guardIcon} />
        <View style={{ flex: 1 }}>
          <Text style={[s.guardTitle, { color: Colors.danger }]}>Account locked for {guard.lockHours} hours</Text>
          <Text style={s.guardText}>
            The password was entered wrong {guard.max} times.
            {when ? ` You can sign in again after ${when}.` : ''}
          </Text>
          <TouchableOpacity onPress={onReset} hitSlop={8}>
            <Text style={s.guardLink}>Reset your password to unlock it now</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }
  return (
    <View style={s.guardBox} accessibilityRole="alert">
      <Ionicons name="alert-circle" size={18} color={Colors.warning} style={s.guardIcon} />
      <View style={{ flex: 1 }}>
        <Text style={s.guardTitle}>Wrong email or password</Text>
        <Text style={s.guardText}>
          Attempt {guard.failed} of {guard.max} —{' '}
          <Text style={{ fontWeight: '700' }}>{guard.left} {guard.left === 1 ? 'attempt' : 'attempts'} left</Text>
          {' '}before the account is locked for {guard.lockHours} hours.
        </Text>
        <View style={s.pips}>
          {Array.from({ length: guard.max }, (_, i) => (
            <View key={i} style={[s.pip, i < guard.failed && s.pipUsed]} />
          ))}
        </View>
      </View>
    </View>
  );
}

export default function LoginScreen() {
  const router = useRouter();
  const { signIn, accounts, switchAccount, removeAccount, notice } = useAuth();

  // Nobody is signed in yet, so brand this screen with the school of the most
  // recently saved account — its logo and name when we have them.
  const lastAccount = accounts[accounts.length - 1];
  const brandLogo   = schoolLogoUrl({ logo: lastAccount?.schoolLogo });
  const brandName   = lastAccount?.schoolName || 'Aksharum';

  const [email, setEmail]             = useState('');
  const [password, setPassword]       = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading]         = useState(false);
  const [switching, setSwitching]     = useState('');
  const [error, setError]             = useState('');
  // Tries left, or the lock — for the address typed, so a different one clears it.
  const [guard, setGuard]             = useState<Guard | null>(null);

  const handleQuickLogin = async (accountId: string) => {
    setError('');
    setSwitching(accountId);
    const ok = await switchAccount(accountId);
    setSwitching('');
    // The server could not be asked: that account is still signed in — it opens once there is a connection.
    if (ok === 'offline') setError('You are offline — that account opens when the connection is back.');
    else if (!ok) setError('That session has expired — please sign in with your password.');
  };

  const handleLogin = async () => {
    setError('');
    if (!email.trim() || !password.trim()) {
      setError('Please enter your email and password.');
      return;
    }
    if (!isEmail(email)) {
      setError('Please enter a valid email address.');
      return;
    }
    setLoading(true);
    try {
      const data: any = await login({ email: email.trim().toLowerCase(), password });
      // Several posts behind one address — a teacher at two schools, a parent
      // with children at two, a teacher who is also a parent. Nothing is signed
      // in until they pick one, so the ticket and the list travel to the
      // chooser rather than being stored.
      if (data?.requiresSelection) {
        router.push({
          pathname: '/(auth)/choose-account' as any,
          params: { payload: JSON.stringify({
            selectionToken: data.selectionToken,
            accounts: data.accounts,
            name: data.name,
            email: data.email,
          }) },
        });
        return;
      }
      await signIn(data.token, data.refreshToken, data.user);
    } catch (err: any) {
      const d = err?.data || {};
      if (d.attempts && (d.code === 'INVALID_CREDENTIALS' || d.code === 'ACCOUNT_LOCKED')) {
        setGuard({ ...d.attempts, locked: d.code === 'ACCOUNT_LOCKED', until: d.lockedUntil || null });
        return;
      }
      const isNetwork = err?.status === 0 || !err?.status;
      setError(
        isNetwork
          ? `Cannot reach server — check your connection.\n(${err?.message ?? 'No response'})`
          : err?.message || 'Invalid email or password.',
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={s.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={s.container}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* Header */}
        <View style={s.header}>
          <View style={s.logoBox}>
            <Image
              source={brandLogo ? { uri: brandLogo } : require('@/assets/images/logo.png')}
              style={s.logoImg}
              resizeMode="contain"
            />
          </View>
          <Text style={s.appName}>{brandName}</Text>
        </View>

        {/* The session ended, or the app cannot open offline yet (contexts/AuthContext) */}
        {!!notice && (
          <View style={s.noticeBox} accessibilityRole="alert">
            <Ionicons name="information-circle-outline" size={18} color="#075985" />
            <Text style={s.noticeText}>{notice}</Text>
          </View>
        )}

        {/* Saved accounts — quick switch */}
        {accounts.length > 0 && (
          <View style={s.card}>
            <Text style={s.title}>Saved accounts</Text>
            <Text style={s.subtitle}>Tap to continue</Text>
            {accounts.map(acc => (
              <TouchableOpacity key={acc._id} style={s.accountRow}
                onPress={() => handleQuickLogin(acc._id)} activeOpacity={0.7}
                disabled={!!switching}>
                <View style={s.accountAvatar}>
                  <Text style={s.accountAvatarText}>{acc.name?.[0]?.toUpperCase() ?? '?'}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={s.accountName} numberOfLines={1}>{acc.name}</Text>
                  <Text style={s.accountMeta} numberOfLines={1}>
                    {acc.email} · {acc.role.replace('-', ' ')}
                  </Text>
                </View>
                {switching === acc._id
                  ? <ActivityIndicator size="small" color={Colors.primary} />
                  : (
                    <TouchableOpacity onPress={() => removeAccount(acc._id)} hitSlop={10}>
                      <Ionicons name="close-circle-outline" size={18} color={Colors.textLight} />
                    </TouchableOpacity>
                  )}
              </TouchableOpacity>
            ))}
          </View>
        )}

        {/* Card */}
        <View style={s.card}>
          <Text style={s.title}>{accounts.length > 0 ? 'Another account' : 'Welcome back'}</Text>
          <Text style={s.subtitle}>Sign in to your account</Text>

          {guard && (
            <AttemptNotice
              guard={guard}
              onReset={() => router.push({ pathname: '/(auth)/forgot-password' as any, params: { email: email.trim().toLowerCase() } })}
            />
          )}

          {/* Inline error banner */}
          {!!error && (
            <View style={s.errorBox}>
              <Ionicons name="alert-circle-outline" size={16} color={Colors.danger} />
              <Text style={s.errorText}>{error}</Text>
            </View>
          )}

          <View style={s.field}>
            <Text style={s.label}>Email</Text>
            <View style={[s.inputRow, (!!error || !!guard) && s.inputRowError]}>
              <Ionicons name="mail-outline" size={18} color={Colors.textLight} style={s.inputIcon} />
              <TextInput
                style={s.input}
                placeholder="you@school.com"
                placeholderTextColor={Colors.textLight}
                value={email}
                onChangeText={v => { setEmail(v); setError(''); setGuard(null); }}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
              />
            </View>
          </View>

          <View style={s.field}>
            <Text style={s.label}>Password</Text>
            <View style={[s.inputRow, (!!error || !!guard) && s.inputRowError]}>
              <Ionicons name="lock-closed-outline" size={18} color={Colors.textLight} style={s.inputIcon} />
              <TextInput
                style={[s.input, s.inputFlex]}
                placeholder="••••••••"
                placeholderTextColor={Colors.textLight}
                value={password}
                onChangeText={v => { setPassword(v); setError(''); }}
                secureTextEntry={!showPassword}
              />
              <TouchableOpacity onPress={() => setShowPassword(v => !v)} style={s.eyeBtn}>
                <Ionicons
                  name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                  size={18}
                  color={Colors.textLight}
                />
              </TouchableOpacity>
            </View>
          </View>

          <TouchableOpacity
            style={s.forgotBtn}
            onPress={() => router.push('/(auth)/forgot-password' as any)}
          >
            <Text style={s.forgotText}>Forgot password?</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[s.loginBtn, loading && s.loginBtnDisabled]}
            onPress={handleLogin}
            disabled={loading}
            activeOpacity={0.85}
          >
            {loading
              ? <ActivityIndicator color="#fff" />
              : <Text style={s.loginBtnText}>Sign In</Text>
            }
          </TouchableOpacity>
        </View>

        <Text style={s.footer}>© 2026 Aksharum</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  flex:       { flex: 1, backgroundColor: Colors.background },
  container:  { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: Spacing.lg },
  header:     { alignItems: 'center', marginBottom: Spacing.xl },
  logoBox: {
    width: 72, height: 72, borderRadius: 16,
    marginBottom: Spacing.md,
    shadowColor: Colors.primary, shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.35, shadowRadius: 16, elevation: 8,
  },
  logoImg: { width: 72, height: 72, borderRadius: 16 },
  appName:  { ...Typography.h2, color: Colors.primary, marginBottom: 4 },
  card: {
    width: '100%', backgroundColor: Colors.surface, borderRadius: Radius.xl,
    padding: Spacing.lg, marginBottom: Spacing.lg,
    shadowColor: Colors.shadow, shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 1, shadowRadius: 20, elevation: 4,
  },
  title:    { ...Typography.h3, color: Colors.text, marginBottom: 4 },
  subtitle: { ...Typography.body, color: Colors.textSecondary, marginBottom: Spacing.md },

  errorBox: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 8,
    backgroundColor: Colors.dangerLight, borderRadius: Radius.sm,
    padding: Spacing.sm, marginBottom: Spacing.md,
    borderWidth: 1, borderColor: Colors.danger + '40',
  },
  errorText: { ...Typography.bodySmall, color: Colors.danger, flex: 1, lineHeight: 18 },

  noticeBox: {
    width: '100%', flexDirection: 'row', alignItems: 'flex-start', gap: 8,
    backgroundColor: Colors.infoLight, borderRadius: Radius.md,
    padding: Spacing.md, marginBottom: Spacing.md,
    borderWidth: 1, borderColor: Colors.info + '55',
  },
  noticeText: { ...Typography.bodySmall, color: '#075985', flex: 1, lineHeight: 19 },

  guardBox: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 10,
    backgroundColor: '#FFF8EC', borderRadius: Radius.sm,
    padding: Spacing.sm, marginBottom: Spacing.md,
    borderWidth: 1, borderColor: Colors.warning + '55',
  },
  guardBoxLocked: { backgroundColor: Colors.dangerLight, borderColor: Colors.danger + '40' },
  guardIcon:  { marginTop: 1 },
  guardTitle: { ...Typography.label, color: '#7C2D12', marginBottom: 2 },
  guardText:  { ...Typography.bodySmall, color: Colors.text, lineHeight: 18 },
  guardLink:  { ...Typography.label, color: Colors.danger, marginTop: 6 },
  pips:       { flexDirection: 'row', gap: 6, marginTop: 8 },
  pip:        { width: 26, height: 5, borderRadius: 3, backgroundColor: '#F5DFC0' },
  pipUsed:    { backgroundColor: '#EA580C' },

  field:    { marginBottom: Spacing.md },
  label:    { ...Typography.label, color: Colors.text, marginBottom: Spacing.xs },
  inputRow: {
    flexDirection: 'row', alignItems: 'center',
    borderWidth: 1.5, borderColor: Colors.border,
    borderRadius: Radius.md, backgroundColor: Colors.surfaceAlt,
    paddingHorizontal: Spacing.sm,
  },
  inputRowError: { borderColor: Colors.danger },
  inputIcon: { marginRight: Spacing.xs },
  input:     { flex: 1, paddingVertical: 13, ...Typography.body, color: Colors.text },
  inputFlex: { flex: 1 },
  eyeBtn:    { padding: Spacing.xs },
  forgotBtn: { alignSelf: 'flex-end', marginBottom: Spacing.lg },
  forgotText:{ ...Typography.label, color: Colors.accent },
  loginBtn: {
    backgroundColor: Colors.primary, borderRadius: Radius.md,
    paddingVertical: 14, alignItems: 'center',
    shadowColor: Colors.primary, shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3, shadowRadius: 10, elevation: 4,
  },
  loginBtnDisabled: { opacity: 0.7 },
  loginBtnText:     { ...Typography.h4, color: '#fff' },
  footer:    { ...Typography.caption, color: Colors.textLight },

  accountRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: Colors.divider,
  },
  accountAvatar: {
    width: 38, height: 38, borderRadius: 19, backgroundColor: Colors.primary,
    alignItems: 'center', justifyContent: 'center',
  },
  accountAvatarText: { fontSize: 15, fontWeight: '700', color: '#fff' },
  accountName: { ...Typography.label, color: Colors.text },
  accountMeta: { fontSize: 11, color: Colors.textSecondary, marginTop: 1 },
});

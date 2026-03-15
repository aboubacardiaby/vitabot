import React, { useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity,
  StyleSheet, ActivityIndicator, KeyboardAvoidingView,
  Platform, ScrollView,
} from 'react-native';
import { useAuth } from '../context/AuthContext';
import { colors, spacing, radius } from '../theme';

export default function LoginScreen() {
  const { login } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading]   = useState(false);
  const [error, setError]       = useState('');

  async function handleLogin() {
    if (!username || !password) { setError('Username and password are required.'); return; }
    setLoading(true); setError('');
    try {
      await login(username, password);
    } catch (e) {
      setError(e.message || 'Login failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <KeyboardAvoidingView style={s.root} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled">

        {/* Logo */}
        <View style={s.logoWrap}>
          <View style={s.logoIcon}><Text style={s.logoHeart}>♥</Text></View>
          <Text style={s.logoText}>Vita<Text style={{ color: colors.teal }}>Bot</Text></Text>
        </View>
        <Text style={s.tagline}>AI-Powered Patient Monitoring</Text>
        <Text style={s.sub}>Sign in to access the clinical dashboard.</Text>

        {/* Form */}
        <View style={s.card}>
          <Text style={s.label}>USERNAME</Text>
          <TextInput
            style={s.input}
            placeholder="Enter username"
            placeholderTextColor={colors.textMuted}
            value={username}
            onChangeText={setUsername}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="next"
          />

          <Text style={[s.label, { marginTop: spacing.md }]}>PASSWORD</Text>
          <TextInput
            style={s.input}
            placeholder="Enter password"
            placeholderTextColor={colors.textMuted}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            returnKeyType="done"
            onSubmitEditing={handleLogin}
          />

          {error ? <Text style={s.error}>{error}</Text> : null}

          <TouchableOpacity style={s.btn} onPress={handleLogin} disabled={loading} activeOpacity={0.8}>
            {loading
              ? <ActivityIndicator color={colors.bg} />
              : <Text style={s.btnTxt}>Sign In</Text>
            }
          </TouchableOpacity>
        </View>

        {/* Disclaimer */}
        <Text style={s.disclaimer}>
          All AI outputs are advisory only. Clinical decisions remain the sole
          responsibility of the attending physician.
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  root:       { flex: 1, backgroundColor: colors.bg },
  scroll:     { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  logoWrap:   { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 },
  logoIcon:   { width: 42, height: 42, borderRadius: 10, backgroundColor: colors.teal, alignItems: 'center', justifyContent: 'center' },
  logoHeart:  { fontSize: 22, color: colors.bg },
  logoText:   { fontSize: 26, fontWeight: '700', color: colors.text },
  tagline:    { fontSize: 13, color: colors.teal, fontWeight: '600', marginBottom: 6 },
  sub:        { fontSize: 13, color: colors.textMuted, marginBottom: spacing.xl },
  card:       { width: '100%', backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border2, padding: spacing.lg },
  label:      { fontSize: 10, color: colors.textDim, fontWeight: '700', letterSpacing: 0.8, textTransform: 'uppercase', marginBottom: 6 },
  input:      { backgroundColor: colors.bg2, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.md, color: colors.text, fontSize: 15 },
  error:      { color: colors.red, fontSize: 12, marginTop: spacing.sm },
  btn:        { marginTop: spacing.lg, backgroundColor: colors.teal, borderRadius: radius.md, padding: spacing.md, alignItems: 'center' },
  btnTxt:     { color: colors.bg, fontWeight: '700', fontSize: 15 },
  disclaimer: { fontSize: 10, color: colors.textMuted, textAlign: 'center', marginTop: spacing.xl, lineHeight: 16, maxWidth: 300 },
});

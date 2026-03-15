import React, { useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  ScrollView, ActivityIndicator, Switch, KeyboardAvoidingView, Platform,
} from 'react-native';
import { api } from '../api/client';
import { colors, spacing, radius } from '../theme';

const SEX_OPTIONS = [
  { value: 'M', label: 'Male' },
  { value: 'F', label: 'Female' },
  { value: 'O', label: 'Other' },
];

const WARD_OPTIONS = ['ICU', 'Ward A', 'Ward B', 'Ward C', 'Emergency', 'Surgical', 'Pediatric'];

export default function RegisterPatientScreen({ navigation }) {
  const [firstName,     setFirstName]     = useState('');
  const [lastName,      setLastName]      = useState('');
  const [dob,           setDob]           = useState('');
  const [sex,           setSex]           = useState('M');
  const [ward,          setWard]          = useState('');
  const [customWard,    setCustomWard]    = useState('');
  const [bedNumber,     setBedNumber]     = useState('');
  const [consentSigned, setConsentSigned] = useState(false);
  const [loading,       setLoading]       = useState(false);
  const [error,         setError]         = useState('');

  function validateDob(val) {
    return /^\d{4}-\d{2}-\d{2}$/.test(val);
  }

  function formatDobInput(text) {
    // Auto-insert dashes: YYYY-MM-DD
    const digits = text.replace(/\D/g, '').slice(0, 8);
    let out = digits;
    if (digits.length > 4) out = digits.slice(0, 4) + '-' + digits.slice(4);
    if (digits.length > 6) out = out.slice(0, 7) + '-' + digits.slice(6);
    setDob(out);
  }

  async function handleSubmit() {
    setError('');
    if (!firstName.trim() || !lastName.trim()) { setError('First and last name are required.'); return; }
    if (!validateDob(dob)) { setError('Date of birth must be YYYY-MM-DD (e.g. 1985-06-15).'); return; }

    const resolvedWard = ward === '__custom__' ? customWard.trim() : ward;

    setLoading(true);
    try {
      const patient = await api.post('/patients', {
        first_name:     firstName.trim(),
        last_name:      lastName.trim(),
        date_of_birth:  dob,
        sex,
        ward:           resolvedWard || undefined,
        bed_number:     bedNumber.trim() || undefined,
        consent_signed: consentSigned,
      });

      navigation.replace('PatientDetail', {
        patientId: patient.id,
        name: `${patient.first_name} ${patient.last_name}`,
      });
    } catch (e) {
      setError(e.message || 'Registration failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <KeyboardAvoidingView style={s.root} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled">

        {/* MRN notice */}
        <View style={s.mrnBadge}>
          <Text style={s.mrnIcon}>⚡</Text>
          <Text style={s.mrnTxt}>MRN will be auto-generated on registration</Text>
        </View>

        {/* Personal info */}
        <Text style={s.sectionTitle}>PATIENT INFORMATION</Text>
        <View style={s.card}>
          <Field label="FIRST NAME" required>
            <TextInput
              style={s.input}
              placeholder="e.g. James"
              placeholderTextColor={colors.textMuted}
              value={firstName}
              onChangeText={setFirstName}
              autoCapitalize="words"
            />
          </Field>

          <Field label="LAST NAME" required>
            <TextInput
              style={s.input}
              placeholder="e.g. Holloway"
              placeholderTextColor={colors.textMuted}
              value={lastName}
              onChangeText={setLastName}
              autoCapitalize="words"
            />
          </Field>

          <Field label="DATE OF BIRTH" required>
            <TextInput
              style={s.input}
              placeholder="YYYY-MM-DD"
              placeholderTextColor={colors.textMuted}
              value={dob}
              onChangeText={formatDobInput}
              keyboardType="numeric"
              maxLength={10}
            />
          </Field>

          <Field label="SEX" required>
            <View style={s.segRow}>
              {SEX_OPTIONS.map(opt => (
                <TouchableOpacity
                  key={opt.value}
                  style={[s.seg, sex === opt.value && s.segActive]}
                  onPress={() => setSex(opt.value)}
                >
                  <Text style={[s.segTxt, sex === opt.value && s.segTxtActive]}>{opt.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </Field>
        </View>

        {/* Location */}
        <Text style={s.sectionTitle}>LOCATION</Text>
        <View style={s.card}>
          <Field label="WARD">
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={s.chipRow}>
                {WARD_OPTIONS.map(w => (
                  <TouchableOpacity
                    key={w}
                    style={[s.chip, ward === w && s.chipActive]}
                    onPress={() => setWard(ward === w ? '' : w)}
                  >
                    <Text style={[s.chipTxt, ward === w && s.chipTxtActive]}>{w}</Text>
                  </TouchableOpacity>
                ))}
                <TouchableOpacity
                  style={[s.chip, ward === '__custom__' && s.chipActive]}
                  onPress={() => setWard(ward === '__custom__' ? '' : '__custom__')}
                >
                  <Text style={[s.chipTxt, ward === '__custom__' && s.chipTxtActive]}>Other…</Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
            {ward === '__custom__' && (
              <TextInput
                style={[s.input, { marginTop: spacing.sm }]}
                placeholder="Enter ward name"
                placeholderTextColor={colors.textMuted}
                value={customWard}
                onChangeText={setCustomWard}
              />
            )}
          </Field>

          <Field label="BED NUMBER">
            <TextInput
              style={s.input}
              placeholder="e.g. B-14"
              placeholderTextColor={colors.textMuted}
              value={bedNumber}
              onChangeText={setBedNumber}
              autoCapitalize="characters"
            />
          </Field>
        </View>

        {/* Consent */}
        <Text style={s.sectionTitle}>CONSENT</Text>
        <View style={s.card}>
          <View style={s.switchRow}>
            <View style={s.flex}>
              <Text style={s.switchLabel}>Informed Consent Signed</Text>
              <Text style={s.switchSub}>Patient has signed the HIPAA consent form</Text>
            </View>
            <Switch
              value={consentSigned}
              onValueChange={setConsentSigned}
              trackColor={{ false: colors.surface3, true: colors.teal2 }}
              thumbColor={consentSigned ? colors.teal : colors.textMuted}
            />
          </View>
        </View>

        {error ? <Text style={s.error}>{error}</Text> : null}

        <TouchableOpacity
          style={[s.btn, loading && s.btnDisabled]}
          onPress={handleSubmit}
          disabled={loading}
          activeOpacity={0.8}
        >
          {loading
            ? <ActivityIndicator color={colors.bg} />
            : <Text style={s.btnTxt}>Register Patient</Text>
          }
        </TouchableOpacity>

        <Text style={s.disclaimer}>
          All patient data is encrypted at rest under HIPAA Technical Safeguards.
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Field({ label, children, required }) {
  return (
    <View style={f.wrap}>
      <Text style={f.label}>{label}{required ? ' *' : ''}</Text>
      {children}
    </View>
  );
}

const f = StyleSheet.create({
  wrap:  { marginBottom: spacing.md },
  label: { fontSize: 10, fontWeight: '700', color: colors.textDim, letterSpacing: 0.8, marginBottom: 6 },
});

const s = StyleSheet.create({
  root:        { flex: 1, backgroundColor: colors.bg },
  scroll:      { padding: spacing.lg, paddingBottom: spacing.xxl },
  mrnBadge:    { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, backgroundColor: colors.tealDim, borderWidth: 1, borderColor: colors.border2, borderRadius: radius.md, padding: spacing.sm + 2, marginBottom: spacing.lg },
  mrnIcon:     { fontSize: 14 },
  mrnTxt:      { fontSize: 12, color: colors.teal, fontWeight: '600', flex: 1 },
  sectionTitle:{ fontSize: 10, fontWeight: '700', color: colors.textMuted, letterSpacing: 1, marginBottom: spacing.sm },
  card:        { backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, paddingHorizontal: spacing.md, paddingTop: spacing.md, marginBottom: spacing.lg },
  input:       { backgroundColor: colors.bg2, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.sm + 4, color: colors.text, fontSize: 14 },
  segRow:      { flexDirection: 'row', gap: spacing.sm },
  seg:         { flex: 1, padding: spacing.sm, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface2, alignItems: 'center' },
  segActive:   { backgroundColor: colors.tealDim, borderColor: colors.border2 },
  segTxt:      { fontSize: 13, fontWeight: '600', color: colors.textMuted },
  segTxtActive:{ color: colors.teal },
  chipRow:     { flexDirection: 'row', gap: spacing.xs, paddingBottom: spacing.xs },
  chip:        { paddingHorizontal: spacing.sm, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface2 },
  chipActive:  { backgroundColor: colors.tealDim, borderColor: colors.border2 },
  chipTxt:     { fontSize: 11, fontWeight: '700', color: colors.textMuted },
  chipTxtActive:{ color: colors.teal },
  switchRow:   { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginBottom: spacing.md },
  flex:        { flex: 1 },
  switchLabel: { fontSize: 14, fontWeight: '600', color: colors.text },
  switchSub:   { fontSize: 11, color: colors.textMuted, marginTop: 2 },
  btn:         { backgroundColor: colors.teal, borderRadius: radius.md, padding: spacing.md + 2, alignItems: 'center', marginTop: spacing.sm },
  btnDisabled: { opacity: 0.6 },
  btnTxt:      { color: colors.bg, fontWeight: '700', fontSize: 16 },
  error:       { color: colors.red, fontSize: 13, marginBottom: spacing.sm },
  disclaimer:  { fontSize: 10, color: colors.textMuted, textAlign: 'center', marginTop: spacing.lg, lineHeight: 16 },
});

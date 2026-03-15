import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ScrollView } from 'react-native';
import { useAuth } from '../context/AuthContext';
import StatusBadge from '../components/StatusBadge';
import { colors, spacing, radius, API_BASE } from '../theme';
import { API_BASE as BASE } from '../api/client';
import { colors as c } from '../theme';

export default function ProfileScreen() {
  const { user, logout } = useAuth();

  return (
    <ScrollView style={s.root} contentContainerStyle={s.content}>

      {/* Avatar */}
      <View style={s.avatarWrap}>
        <View style={s.avatar}>
          <Text style={s.avatarTxt}>{user?.username?.[0]?.toUpperCase() || '?'}</Text>
        </View>
        <Text style={s.username}>{user?.username}</Text>
        <StatusBadge status={user?.role} />
      </View>

      {/* Info cards */}
      <View style={s.section}>
        <Text style={s.sectionTitle}>SESSION</Text>
        <View style={s.infoCard}>
          <Row label="Username" value={user?.username} />
          <Row label="Role" value={user?.role} />
          <Row label="API" value={BASE} mono />
        </View>
      </View>

      <View style={s.section}>
        <Text style={s.sectionTitle}>COMPLIANCE</Text>
        <View style={s.infoCard}>
          <Row label="Standard" value="HIPAA Technical Safeguards" />
          <Row label="Encryption" value="AES Field-Level PHI" />
          <Row label="Audit Trail" value="7-Year Immutable Log" />
          <Row label="Auth" value="JWT Bearer Token" />
        </View>
      </View>

      <View style={s.section}>
        <Text style={s.sectionTitle}>DISCLAIMER</Text>
        <View style={s.disclaimerBox}>
          <Text style={s.disclaimerTxt}>
            All AI outputs are advisory in nature and must be reviewed by a licensed healthcare professional.
            VitaBot does not diagnose, prescribe, or replace clinical judgment. Final care decisions remain
            entirely the responsibility of the attending physician.
          </Text>
        </View>
      </View>

      <TouchableOpacity style={s.logoutBtn} onPress={logout} activeOpacity={0.8}>
        <Text style={s.logoutTxt}>⏻ Sign Out</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

function Row({ label, value, mono }) {
  return (
    <View style={r.row}>
      <Text style={r.label}>{label}</Text>
      <Text style={[r.value, mono && r.mono]} numberOfLines={1}>{value || '—'}</Text>
    </View>
  );
}

const r = StyleSheet.create({
  row:   { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderColor: colors.border },
  label: { fontSize: 12, color: colors.textDim, fontWeight: '600' },
  value: { fontSize: 12, color: colors.text, maxWidth: '60%', textAlign: 'right' },
  mono:  { fontFamily: 'Courier New', fontSize: 10, color: colors.teal },
});

const s = StyleSheet.create({
  root:        { flex: 1, backgroundColor: colors.bg },
  content:     { padding: spacing.lg, paddingBottom: spacing.xxl },
  avatarWrap:  { alignItems: 'center', marginBottom: spacing.xl, gap: spacing.sm },
  avatar:      { width: 72, height: 72, borderRadius: 36, backgroundColor: colors.tealDim, borderWidth: 2, borderColor: colors.teal, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.sm },
  avatarTxt:   { fontSize: 28, fontWeight: '700', color: colors.teal },
  username:    { fontSize: 18, fontWeight: '700', color: colors.text },
  section:     { marginBottom: spacing.lg },
  sectionTitle:{ fontSize: 10, fontWeight: '700', color: colors.textMuted, letterSpacing: 1, marginBottom: spacing.sm },
  infoCard:    { backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, paddingHorizontal: spacing.md },
  disclaimerBox:{ backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: spacing.md },
  disclaimerTxt:{ fontSize: 11, color: colors.textMuted, lineHeight: 18 },
  logoutBtn:   { backgroundColor: colors.redDim, borderRadius: radius.md, borderWidth: 1, borderColor: 'rgba(239,68,68,0.3)', padding: spacing.md, alignItems: 'center', marginTop: spacing.lg },
  logoutTxt:   { color: colors.red, fontWeight: '700', fontSize: 15 },
});

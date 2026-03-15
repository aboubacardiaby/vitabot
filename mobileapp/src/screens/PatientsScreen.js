import React, { useState, useCallback } from 'react';
import {
  View, Text, FlatList, TouchableOpacity,
  StyleSheet, ActivityIndicator, RefreshControl, TextInput,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { api } from '../api/client';
import StatusBadge from '../components/StatusBadge';
import { colors, spacing, radius } from '../theme';

export default function PatientsScreen({ navigation }) {
  const [patients, setPatients] = useState([]);
  const [filtered, setFiltered] = useState([]);
  const [loading, setLoading]   = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch]     = useState('');
  const [error, setError]       = useState('');

  async function load(isRefresh = false) {
    if (isRefresh) setRefreshing(true); else setLoading(true);
    try {
      const data = await api.get('/patients');
      setPatients(data);
      setFiltered(data);
      setError('');
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false); setRefreshing(false);
    }
  }

  useFocusEffect(useCallback(() => { load(); }, []));

  function handleSearch(text) {
    setSearch(text);
    if (!text) { setFiltered(patients); return; }
    const q = text.toLowerCase();
    setFiltered(patients.filter(p =>
      p.ward?.toLowerCase().includes(q) ||
      p.bed_number?.toLowerCase().includes(q) ||
      p.id.toLowerCase().includes(q)
    ));
  }

  function renderItem({ item }) {
    const isActive = item.is_active;
    return (
      <TouchableOpacity
        style={s.card}
        onPress={() => navigation.navigate('PatientDetail', { patientId: item.id })}
        activeOpacity={0.75}
      >
        <View style={s.cardHeader}>
          <View style={s.avatar}><Text style={s.avatarTxt}>{item.sex}</Text></View>
          <View style={s.flex}>
            <Text style={s.pid} numberOfLines={1}>ID: {item.id.slice(0, 8)}…</Text>
            <View style={s.row}>
              {item.ward ? <Text style={s.ward}>{item.ward}</Text> : null}
              {item.bed_number ? <Text style={s.bed}> · Bed {item.bed_number}</Text> : null}
            </View>
          </View>
          <View style={s.badges}>
            <StatusBadge status={isActive ? 'active' : 'inactive'} />
            {item.consent_signed
              ? <StatusBadge status="normal" label="Consent" />
              : <StatusBadge status="critical" label="No Consent" />}
          </View>
        </View>
        <View style={s.divider} />
        <View style={s.row}>
          <Text style={s.meta}>Admitted {item.admission_date ? new Date(item.admission_date).toLocaleDateString() : '—'}</Text>
          <Text style={[s.meta, s.arrow]}>View →</Text>
        </View>
      </TouchableOpacity>
    );
  }

  React.useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <TouchableOpacity
          onPress={() => navigation.navigate('RegisterPatient')}
          style={{ marginRight: 4, padding: 6 }}
        >
          <Text style={{ fontSize: 26, color: colors.teal, lineHeight: 28 }}>+</Text>
        </TouchableOpacity>
      ),
    });
  }, [navigation]);

  if (loading) return <View style={s.center}><ActivityIndicator color={colors.teal} size="large" /></View>;

  return (
    <View style={s.root}>
      <TextInput
        style={s.search}
        placeholder="Search by ward or bed…"
        placeholderTextColor={colors.textMuted}
        value={search}
        onChangeText={handleSearch}
      />
      {error ? <Text style={s.error}>{error}</Text> : null}
      <FlatList
        data={filtered}
        keyExtractor={i => i.id}
        renderItem={renderItem}
        contentContainerStyle={s.list}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} tintColor={colors.teal} />}
        ListEmptyComponent={<Text style={s.empty}>No patients found.</Text>}
      />
    </View>
  );
}

const s = StyleSheet.create({
  root:    { flex: 1, backgroundColor: colors.bg },
  center:  { flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' },
  search:  { margin: spacing.md, marginBottom: 0, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.sm + 4, color: colors.text, fontSize: 14 },
  list:    { padding: spacing.md },
  card:    { backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: spacing.md, marginBottom: spacing.sm },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.sm },
  avatar:  { width: 38, height: 38, borderRadius: 19, backgroundColor: colors.tealDim, borderWidth: 1, borderColor: colors.border2, alignItems: 'center', justifyContent: 'center' },
  avatarTxt:{ fontSize: 14, fontWeight: '700', color: colors.teal },
  flex:    { flex: 1 },
  pid:     { fontSize: 12, color: colors.textDim, fontFamily: 'Courier New', marginBottom: 2 },
  row:     { flexDirection: 'row', alignItems: 'center' },
  ward:    { fontSize: 11, color: colors.teal, fontWeight: '600' },
  bed:     { fontSize: 11, color: colors.textMuted },
  badges:  { gap: 4, alignItems: 'flex-end' },
  divider: { height: 1, backgroundColor: colors.border, marginBottom: spacing.sm },
  meta:    { fontSize: 11, color: colors.textMuted, flex: 1 },
  arrow:   { color: colors.teal, fontWeight: '600', flex: 0 },
  error:   { color: colors.red, padding: spacing.md, fontSize: 13 },
  empty:   { textAlign: 'center', color: colors.textMuted, marginTop: spacing.xl },
});

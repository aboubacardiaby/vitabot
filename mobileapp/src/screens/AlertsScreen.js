import React, { useState, useCallback } from 'react';
import {
  View, Text, FlatList, StyleSheet,
  ActivityIndicator, RefreshControl, TouchableOpacity,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { api } from '../api/client';
import AlertItem from '../components/AlertItem';
import { colors, spacing, radius } from '../theme';

const FILTERS = ['all', 'pending', 'acknowledged', 'resolved'];

export default function AlertsScreen() {
  const [alerts, setAlerts]     = useState([]);
  const [loading, setLoading]   = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter]     = useState('all');
  const [error, setError]       = useState('');

  async function load(isRefresh = false) {
    if (isRefresh) setRefreshing(true); else setLoading(true);
    try {
      const data = await api.get('/alerts?limit=100');
      setAlerts(data);
      setError('');
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false); setRefreshing(false);
    }
  }

  async function handleAck(alertId) {
    try {
      await api.post(`/alerts/${alertId}/acknowledge`, {});
      setAlerts(prev => prev.map(a => a.id === alertId ? { ...a, status: 'acknowledged' } : a));
    } catch (e) { /* ignore */ }
  }

  useFocusEffect(useCallback(() => { load(); }, []));

  const displayed = filter === 'all' ? alerts : alerts.filter(a => a.status === filter);
  const pendingCount = alerts.filter(a => a.status === 'pending').length;

  if (loading) return <View style={s.center}><ActivityIndicator color={colors.teal} size="large" /></View>;

  return (
    <View style={s.root}>
      {/* Stats row */}
      <View style={s.statsRow}>
        <View style={[s.stat, { borderColor: colors.red }]}>
          <Text style={[s.statNum, { color: colors.red }]}>{pendingCount}</Text>
          <Text style={s.statLbl}>Pending</Text>
        </View>
        <View style={[s.stat, { borderColor: colors.yellow }]}>
          <Text style={[s.statNum, { color: colors.yellow }]}>{alerts.filter(a => a.status === 'acknowledged').length}</Text>
          <Text style={s.statLbl}>Acknowledged</Text>
        </View>
        <View style={[s.stat, { borderColor: colors.green }]}>
          <Text style={[s.statNum, { color: colors.green }]}>{alerts.filter(a => a.status === 'resolved').length}</Text>
          <Text style={s.statLbl}>Resolved</Text>
        </View>
      </View>

      {/* Filter chips */}
      <View style={s.chips}>
        {FILTERS.map(f => (
          <TouchableOpacity
            key={f}
            style={[s.chip, filter === f && s.chipActive]}
            onPress={() => setFilter(f)}
          >
            <Text style={[s.chipTxt, filter === f && s.chipTxtActive]}>{f.toUpperCase()}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {error ? <Text style={s.error}>{error}</Text> : null}

      <FlatList
        data={displayed}
        keyExtractor={i => i.id}
        renderItem={({ item }) => <AlertItem alert={item} onAcknowledge={handleAck} />}
        contentContainerStyle={s.list}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} tintColor={colors.teal} />}
        ListEmptyComponent={<Text style={s.empty}>No {filter === 'all' ? '' : filter} alerts.</Text>}
      />
    </View>
  );
}

const s = StyleSheet.create({
  root:       { flex: 1, backgroundColor: colors.bg },
  center:     { flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' },
  statsRow:   { flexDirection: 'row', gap: spacing.sm, padding: spacing.md, paddingBottom: 0 },
  stat:       { flex: 1, backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, padding: spacing.sm, alignItems: 'center' },
  statNum:    { fontSize: 22, fontWeight: '700', fontFamily: 'Courier New' },
  statLbl:    { fontSize: 10, color: colors.textMuted, fontWeight: '600', marginTop: 2 },
  chips:      { flexDirection: 'row', gap: spacing.xs, padding: spacing.md, paddingBottom: 0 },
  chip:       { paddingHorizontal: spacing.sm, paddingVertical: 5, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface2 },
  chipActive: { backgroundColor: colors.tealDim, borderColor: colors.border2 },
  chipTxt:    { fontSize: 10, fontWeight: '700', color: colors.textMuted, letterSpacing: 0.4 },
  chipTxtActive:{ color: colors.teal },
  list:       { padding: spacing.md },
  error:      { color: colors.red, padding: spacing.md, fontSize: 13 },
  empty:      { textAlign: 'center', color: colors.textMuted, marginTop: spacing.xl, fontSize: 13 },
});

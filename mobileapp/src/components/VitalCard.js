import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { colors, radius, spacing } from '../theme';

const STATUS_COLOR = {
  normal:   colors.green,
  elevated: colors.yellow,
  low:      colors.yellow,
  critical: colors.red,
};

export default function VitalCard({ label, value, unit, status }) {
  const col = STATUS_COLOR[status] || colors.teal;
  return (
    <View style={s.card}>
      <Text style={s.label}>{label}</Text>
      <View style={s.row}>
        <Text style={[s.value, { color: col }]}>{value ?? '—'}</Text>
        {unit ? <Text style={s.unit}>{unit}</Text> : null}
      </View>
      {status ? <Text style={[s.status, { color: col }]}>{status.toUpperCase()}</Text> : null}
    </View>
  );
}

const s = StyleSheet.create({
  card: {
    backgroundColor: colors.surface2,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    flex: 1,
    minWidth: '45%',
    margin: spacing.xs,
  },
  label: { fontSize: 10, color: colors.textMuted, fontWeight: '600', letterSpacing: 0.5, textTransform: 'uppercase', marginBottom: 4 },
  row:   { flexDirection: 'row', alignItems: 'baseline', gap: 2 },
  value: { fontSize: 22, fontWeight: '700', fontFamily: 'Courier New' },
  unit:  { fontSize: 11, color: colors.textDim, marginLeft: 2 },
  status:{ fontSize: 9, fontWeight: '700', marginTop: 4, letterSpacing: 0.4 },
});

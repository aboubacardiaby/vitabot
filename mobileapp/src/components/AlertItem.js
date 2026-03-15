import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { colors, radius, spacing } from '../theme';

const SEV_COLOR = {
  critical: colors.red,
  high:     colors.red,
  medium:   colors.yellow,
  low:      colors.blue,
};

export default function AlertItem({ alert, onAcknowledge }) {
  const col = SEV_COLOR[alert.severity?.toLowerCase()] || colors.yellow;
  const isPending = alert.status === 'pending';

  return (
    <View style={[s.card, { borderLeftColor: col }]}>
      <View style={s.row}>
        <View style={s.flex}>
          <Text style={[s.title, { color: col }]}>{alert.title}</Text>
          <Text style={s.msg} numberOfLines={2}>{alert.message}</Text>
          <Text style={s.time}>{new Date(alert.triggered_at).toLocaleString()}</Text>
        </View>
        <View style={s.right}>
          <Text style={[s.sev, { color: col }]}>{alert.severity?.toUpperCase()}</Text>
          <Text style={[s.statusTxt, { color: isPending ? colors.yellow : colors.textMuted }]}>
            {alert.status}
          </Text>
        </View>
      </View>
      {isPending && onAcknowledge && (
        <TouchableOpacity style={s.ackBtn} onPress={() => onAcknowledge(alert.id)}>
          <Text style={s.ackTxt}>Acknowledge</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderLeftWidth: 3,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  row:     { flexDirection: 'row', gap: spacing.sm },
  flex:    { flex: 1 },
  right:   { alignItems: 'flex-end', gap: 4 },
  title:   { fontSize: 13, fontWeight: '700', marginBottom: 3 },
  msg:     { fontSize: 12, color: colors.textDim, lineHeight: 18 },
  time:    { fontSize: 10, color: colors.textMuted, marginTop: 4 },
  sev:     { fontSize: 9, fontWeight: '800', letterSpacing: 0.5 },
  statusTxt:{ fontSize: 10, fontWeight: '600' },
  ackBtn:  { marginTop: spacing.sm, backgroundColor: colors.tealDim, borderRadius: radius.sm, paddingVertical: 7, alignItems: 'center', borderWidth: 1, borderColor: colors.border2 },
  ackTxt:  { color: colors.teal, fontSize: 12, fontWeight: '700' },
});

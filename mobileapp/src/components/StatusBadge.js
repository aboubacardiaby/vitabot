import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { colors } from '../theme';

const VARIANTS = {
  normal:   { bg: colors.greenDim,  text: colors.green  },
  elevated: { bg: colors.yellowDim, text: colors.yellow },
  low:      { bg: colors.yellowDim, text: colors.yellow },
  critical: { bg: colors.redDim,    text: colors.red    },
  active:   { bg: colors.greenDim,  text: colors.green  },
  inactive: { bg: colors.redDim,    text: colors.red    },
  pending:  { bg: colors.yellowDim, text: colors.yellow },
  acknowledged: { bg: colors.blueDim ?? 'rgba(59,130,246,0.14)', text: colors.blue },
  resolved: { bg: colors.greenDim,  text: colors.green  },
  physician:{ bg: 'rgba(59,130,246,0.14)', text: colors.blue },
  admin:    { bg: colors.redDim,    text: colors.red    },
  nurse:    { bg: colors.tealDim,   text: colors.teal   },
  technician:{ bg: colors.yellowDim, text: colors.yellow },
  viewer:   { bg: 'rgba(168,85,247,0.14)', text: '#a855f7' },
  default:  { bg: colors.surface2,  text: colors.textDim },
};

export default function StatusBadge({ status, label }) {
  const v = VARIANTS[status?.toLowerCase()] || VARIANTS.default;
  return (
    <View style={[s.badge, { backgroundColor: v.bg }]}>
      <Text style={[s.text, { color: v.text }]}>{(label || status || '').toUpperCase()}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  text:  { fontSize: 10, fontWeight: '700', letterSpacing: 0.4 },
});

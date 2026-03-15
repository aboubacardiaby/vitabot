import React, { useState, useCallback } from 'react';
import {
  View, Text, ScrollView, StyleSheet,
  ActivityIndicator, TouchableOpacity, RefreshControl,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { api } from '../api/client';
import VitalCard from '../components/VitalCard';
import StatusBadge from '../components/StatusBadge';
import AlertItem from '../components/AlertItem';
import { colors, spacing, radius } from '../theme';

export default function PatientDetailScreen({ route, navigation }) {
  const { patientId } = route.params;
  const [patient,  setPatient]  = useState(null);
  const [vitals,   setVitals]   = useState([]);
  const [analysis, setAnalysis] = useState(null);
  const [alerts,   setAlerts]   = useState([]);
  const [meds,     setMeds]     = useState([]);
  const [loading,  setLoading]  = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [tab,      setTab]      = useState('vitals');

  async function load(isRefresh = false) {
    if (isRefresh) setRefreshing(true); else setLoading(true);
    try {
      const [p, v, al, m] = await Promise.allSettled([
        api.get(`/patients/${patientId}`),
        api.get(`/vitals/patient/${patientId}?limit=1`),
        api.get(`/alerts?patient_id=${patientId}&limit=20`),
        api.get(`/medications/patient/${patientId}`),
      ]);
      if (p.status === 'fulfilled') {
        setPatient(p.value);
        navigation.setOptions({ title: `${p.value.first_name} ${p.value.last_name}` });
      }
      if (v.status === 'fulfilled' && v.value.length) setVitals(v.value);
      if (al.status === 'fulfilled') setAlerts(al.value);
      if (m.status === 'fulfilled') setMeds(m.value);

      // Latest AI analysis
      if (v.status === 'fulfilled' && v.value.length) {
        const an = await api.get(`/analyses/patient/${patientId}?limit=1`).catch(() => []);
        if (an.length) setAnalysis(an[0]);
      }
    } catch (e) { /* handled per-request */ }
    finally { setLoading(false); setRefreshing(false); }
  }

  async function handleAck(alertId) {
    try {
      await api.post(`/alerts/${alertId}/acknowledge`, {});
      setAlerts(prev => prev.map(a => a.id === alertId ? { ...a, status: 'acknowledged' } : a));
    } catch (e) { /* ignore */ }
  }

  useFocusEffect(useCallback(() => { load(); }, [patientId]));

  if (loading) return <View style={s.center}><ActivityIndicator color={colors.teal} size="large" /></View>;
  if (!patient) return <View style={s.center}><Text style={s.err}>Patient not found.</Text></View>;

  const latest = vitals[0] || {};

  const TABS = ['vitals', 'ai', 'alerts', 'meds'];

  return (
    <ScrollView
      style={s.root}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} tintColor={colors.teal} />}
    >
      {/* Header card */}
      <View style={s.headerCard}>
        <View style={s.headerRow}>
          <View style={s.avatar}><Text style={s.avatarTxt}>{patient.sex}</Text></View>
          <View style={s.flex}>
            <Text style={s.name}>{patient.first_name} {patient.last_name}</Text>
            <Text style={s.mrn}>MRN: {patient.mrn}</Text>
            <Text style={s.dob}>DOB: {patient.date_of_birth}</Text>
          </View>
          <StatusBadge status={patient.is_active ? 'active' : 'inactive'} />
        </View>
        <View style={s.divider} />
        <View style={s.metaRow}>
          <Text style={s.metaItem}>🏥 {patient.ward || '—'}</Text>
          <Text style={s.metaItem}>🛏 {patient.bed_number || '—'}</Text>
          <Text style={s.metaItem}>{patient.consent_signed ? '✅ Consent' : '⚠️ No Consent'}</Text>
        </View>
      </View>

      {/* Tabs */}
      <View style={s.tabBar}>
        {TABS.map(t => (
          <TouchableOpacity key={t} style={[s.tab, tab === t && s.tabActive]} onPress={() => setTab(t)}>
            <Text style={[s.tabTxt, tab === t && s.tabTxtActive]}>{t.toUpperCase()}</Text>
            {t === 'alerts' && alerts.filter(a => a.status === 'pending').length > 0 && (
              <View style={s.tabBadge}><Text style={s.tabBadgeTxt}>{alerts.filter(a => a.status === 'pending').length}</Text></View>
            )}
          </TouchableOpacity>
        ))}
      </View>

      <View style={s.content}>

        {/* ── Vitals tab ── */}
        {tab === 'vitals' && (
          <>
            {latest.recorded_at && (
              <Text style={s.timestamp}>Last recorded {new Date(latest.recorded_at).toLocaleString()}</Text>
            )}
            <View style={s.vitalsGrid}>
              <VitalCard label="Heart Rate"   value={latest.heart_rate?.toFixed(0)}   unit="bpm"     status={latest.hr_status} />
              <VitalCard label="SpO₂"         value={latest.spo2?.toFixed(1)}          unit="%"       status={latest.spo2_status} />
              <VitalCard label="Systolic BP"  value={latest.systolic_bp?.toFixed(0)}   unit="mmHg"    status={latest.bp_status} />
              <VitalCard label="Diastolic BP" value={latest.diastolic_bp?.toFixed(0)}  unit="mmHg"    status={latest.bp_status} />
              <VitalCard label="Temperature"  value={latest.body_temp_f?.toFixed(1)}   unit="°F"      status={latest.temp_status} />
              <VitalCard label="Resp. Rate"   value={latest.respiratory_rate?.toFixed(0)} unit="br/min" status={latest.rr_status} />
              <VitalCard label="Glucose"      value={latest.blood_glucose?.toFixed(0)} unit="mg/dL"   status={latest.glucose_status} />
              <VitalCard label="MAP"          value={latest.mean_arterial_pressure?.toFixed(0)} unit="mmHg" />
            </View>
            {latest.rhythm_label && (
              <View style={s.infoChip}><Text style={s.infoChipTxt}>Rhythm: {latest.rhythm_label}</Text></View>
            )}
            {latest.pain_score != null && (
              <View style={s.infoChip}><Text style={s.infoChipTxt}>Pain Score: {latest.pain_score}/10</Text></View>
            )}
          </>
        )}

        {/* ── AI tab ── */}
        {tab === 'ai' && (
          <>
            {!analysis ? (
              <Text style={s.empty}>No AI analysis available.</Text>
            ) : (
              <>
                <View style={s.aiMeta}>
                  <Text style={s.aiMetaTxt}>Model: {analysis.model_version}</Text>
                  <Text style={s.aiMetaTxt}>Confidence: {(analysis.model_confidence * 100).toFixed(0)}%</Text>
                  <Text style={s.aiMetaTxt}>Inference: {analysis.inference_duration_ms?.toFixed(1)}ms</Text>
                </View>

                <Text style={s.sectionTitle}>Differential Diagnoses</Text>
                {analysis.differentials?.map((d, i) => (
                  <View key={i} style={s.diffCard}>
                    <View style={s.diffHeader}>
                      <Text style={s.diffName}>{d.name}</Text>
                      <Text style={[s.diffConf, { color: d.confidence > 0.6 ? colors.red : d.confidence > 0.4 ? colors.yellow : colors.green }]}>
                        {(d.confidence * 100).toFixed(0)}%
                      </Text>
                    </View>
                    <View style={s.confBar}><View style={[s.confFill, { width: `${d.confidence * 100}%` }]} /></View>
                    <Text style={s.diffReason}>{d.reasoning}</Text>
                    <View style={s.diffFooter}>
                      <StatusBadge status={d.action} label={d.action} />
                      {d.evidence_basis ? <Text style={s.evidence}>{d.evidence_basis}</Text> : null}
                    </View>
                  </View>
                ))}

                {analysis.recommendations?.length > 0 && (
                  <>
                    <Text style={s.sectionTitle}>Recommendations</Text>
                    {analysis.recommendations.map((r, i) => (
                      <View key={i} style={s.recoCard}>
                        <View style={s.diffHeader}>
                          <Text style={s.recoTitle}>{r.title}</Text>
                          <StatusBadge status={r.urgency} label={r.urgency} />
                        </View>
                        <Text style={s.recoDet}>{r.detail}</Text>
                        {r.guideline_source ? <Text style={s.evidence}>{r.guideline_source}</Text> : null}
                      </View>
                    ))}
                  </>
                )}

                <Text style={s.disclaimer}>{analysis.disclaimer}</Text>
              </>
            )}
          </>
        )}

        {/* ── Alerts tab ── */}
        {tab === 'alerts' && (
          <>
            {!alerts.length
              ? <Text style={s.empty}>No alerts for this patient.</Text>
              : alerts.map(a => <AlertItem key={a.id} alert={a} onAcknowledge={handleAck} />)
            }
          </>
        )}

        {/* ── Medications tab ── */}
        {tab === 'meds' && (
          <>
            {!meds.length
              ? <Text style={s.empty}>No medications prescribed.</Text>
              : meds.map(m => (
                <View key={m.id} style={s.medCard}>
                  <View style={s.medHeader}>
                    <Text style={s.medName}>{m.medication_name}</Text>
                    <StatusBadge status={m.status} />
                  </View>
                  <Text style={s.medDetail}>{m.dosage} · {m.route} · {m.frequency}</Text>
                  {m.notes ? <Text style={s.medNotes}>{m.notes}</Text> : null}
                  <Text style={s.medTime}>Prescribed {new Date(m.prescribed_at).toLocaleDateString()}</Text>
                </View>
              ))
            }
          </>
        )}
      </View>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  root:        { flex: 1, backgroundColor: colors.bg },
  center:      { flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' },
  err:         { color: colors.red, fontSize: 14 },
  headerCard:  { backgroundColor: colors.surface, borderBottomWidth: 1, borderColor: colors.border, padding: spacing.lg },
  headerRow:   { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginBottom: spacing.sm },
  avatar:      { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.tealDim, borderWidth: 1, borderColor: colors.border2, alignItems: 'center', justifyContent: 'center' },
  avatarTxt:   { fontSize: 18, fontWeight: '700', color: colors.teal },
  flex:        { flex: 1 },
  name:        { fontSize: 16, fontWeight: '700', color: colors.text, marginBottom: 2 },
  mrn:         { fontSize: 11, color: colors.textDim, fontFamily: 'Courier New' },
  dob:         { fontSize: 11, color: colors.textMuted },
  divider:     { height: 1, backgroundColor: colors.border, marginVertical: spacing.sm },
  metaRow:     { flexDirection: 'row', gap: spacing.md, flexWrap: 'wrap' },
  metaItem:    { fontSize: 11, color: colors.textDim },
  tabBar:      { flexDirection: 'row', backgroundColor: colors.bg2, borderBottomWidth: 1, borderColor: colors.border },
  tab:         { flex: 1, paddingVertical: 12, alignItems: 'center', flexDirection: 'row', justifyContent: 'center', gap: 4 },
  tabActive:   { borderBottomWidth: 2, borderBottomColor: colors.teal },
  tabTxt:      { fontSize: 10, fontWeight: '700', color: colors.textMuted, letterSpacing: 0.5 },
  tabTxtActive:{ color: colors.teal },
  tabBadge:    { backgroundColor: colors.red, borderRadius: 8, paddingHorizontal: 5, paddingVertical: 1 },
  tabBadgeTxt: { fontSize: 9, color: '#fff', fontWeight: '800' },
  content:     { padding: spacing.md },
  timestamp:   { fontSize: 10, color: colors.textMuted, marginBottom: spacing.sm },
  vitalsGrid:  { flexDirection: 'row', flexWrap: 'wrap', margin: -spacing.xs },
  infoChip:    { backgroundColor: colors.surface2, borderRadius: radius.sm, padding: spacing.sm, marginTop: spacing.sm, borderWidth: 1, borderColor: colors.border },
  infoChipTxt: { fontSize: 12, color: colors.textDim },
  sectionTitle:{ fontSize: 13, fontWeight: '700', color: colors.text, marginTop: spacing.lg, marginBottom: spacing.sm },
  aiMeta:      { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.md },
  aiMetaTxt:   { fontSize: 11, color: colors.textDim, backgroundColor: colors.surface2, paddingHorizontal: spacing.sm, paddingVertical: 4, borderRadius: radius.sm },
  diffCard:    { backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: spacing.md, marginBottom: spacing.sm },
  diffHeader:  { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  diffName:    { fontSize: 13, fontWeight: '700', color: colors.text, flex: 1, marginRight: 8 },
  diffConf:    { fontSize: 14, fontWeight: '800', fontFamily: 'Courier New' },
  confBar:     { height: 4, backgroundColor: colors.surface2, borderRadius: 2, marginBottom: 8 },
  confFill:    { height: 4, backgroundColor: colors.teal, borderRadius: 2 },
  diffReason:  { fontSize: 12, color: colors.textDim, lineHeight: 18, marginBottom: 8 },
  diffFooter:  { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' },
  evidence:    { fontSize: 10, color: colors.textMuted, flex: 1 },
  recoCard:    { backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: spacing.md, marginBottom: spacing.sm },
  recoTitle:   { fontSize: 13, fontWeight: '700', color: colors.text, flex: 1, marginRight: 8 },
  recoDet:     { fontSize: 12, color: colors.textDim, lineHeight: 18, marginTop: 6 },
  disclaimer:  { fontSize: 10, color: colors.textMuted, marginTop: spacing.lg, lineHeight: 16 },
  empty:       { textAlign: 'center', color: colors.textMuted, marginTop: spacing.xl, fontSize: 13 },
  medCard:     { backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: spacing.md, marginBottom: spacing.sm },
  medHeader:   { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
  medName:     { fontSize: 13, fontWeight: '700', color: colors.text, flex: 1, marginRight: 8 },
  medDetail:   { fontSize: 12, color: colors.teal, fontWeight: '600', marginBottom: 4 },
  medNotes:    { fontSize: 12, color: colors.textDim, marginBottom: 4 },
  medTime:     { fontSize: 10, color: colors.textMuted },
});

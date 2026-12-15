import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { ProviderLeadView } from '@businessplus/shared-types';

import { formatDateTime, LEAD_STATE } from '@/lib/labels';
import { leadLocation } from '@/lib/provider';
import { colors } from '@/theme';

/** One lead: reference, state, service, area · distance, received date. */
export function LeadCard({ lead, onPress }: { lead: ProviderLeadView; onPress: () => void }) {
  const state = LEAD_STATE[lead.state] ?? LEAD_STATE.viewed;
  const received = formatDateTime(lead.assignedAt);
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={`${lead.serviceName}, ${state.label}, ${leadLocation(lead)}`}>
      <View style={styles.top}>
        <Text style={styles.ref}>{lead.refNumber}</Text>
        <View style={[styles.pill, { backgroundColor: state.background }]}>
          <Text style={[styles.pillText, { color: state.color }]}>{state.label}</Text>
        </View>
      </View>
      <Text style={styles.service} numberOfLines={2}>
        {lead.serviceName}
      </Text>
      <View style={styles.meta}>
        <Text style={styles.metaText} numberOfLines={1}>
          {leadLocation(lead)}
        </Text>
        {!!received && <Text style={styles.metaText}>{received}</Text>}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: 6,
    padding: 14,
    borderRadius: 16,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  pressed: { opacity: 0.75 },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  ref: { fontSize: 13, fontWeight: '700', color: colors.textTertiary, letterSpacing: 0.5 },
  pill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  pillText: { fontSize: 12, fontWeight: '600' },
  service: { fontSize: 16, fontWeight: '600', color: colors.text },
  meta: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  metaText: { flexShrink: 1, fontSize: 13, color: colors.textSecondary },
});

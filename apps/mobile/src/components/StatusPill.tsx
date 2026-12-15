import { StyleSheet, Text, View } from 'react-native';

import type { QuoteRequestStatus } from '@businessplus/shared-types';

import { REQUEST_STATUS } from '@/lib/labels';

export function StatusPill({ status }: { status: QuoteRequestStatus }) {
  const s = REQUEST_STATUS[status] ?? REQUEST_STATUS.active;
  return (
    <View style={[styles.pill, { backgroundColor: s.background }]} accessibilityLabel={`Status: ${s.label}`}>
      <Text style={[styles.text, { color: s.color }]}>{s.label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  text: { fontSize: 12, fontWeight: '700' },
});

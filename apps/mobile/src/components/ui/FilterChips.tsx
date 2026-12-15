import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { colors } from '@/theme';

export type ChipOption<T extends string> = { value: T; label: string };

/**
 * A row of filter chips that scrolls sideways.
 * The row has a fixed height so it never collapses or overlaps the content
 * below it (a horizontal ScrollView alone can measure 0 high on web).
 */
export function FilterChips<T extends string>({
  options,
  value,
  onChange,
  accessibilityLabel,
}: {
  options: readonly ChipOption<T>[];
  value: T;
  onChange: (value: T) => void;
  accessibilityLabel: string;
}) {
  return (
    <View style={styles.row} accessibilityLabel={accessibilityLabel}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled">
        {options.map((o) => {
          const on = o.value === value;
          return (
            <Pressable
              key={o.value}
              onPress={() => onChange(o.value)}
              style={({ pressed }) => [styles.chip, on && styles.chipOn, pressed && !on && styles.pressed]}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}>
              <Text style={[styles.text, on && styles.textOn]}>{o.label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const CHIP_HEIGHT = 36;
/** Space above and below the chips. */
const ROW_PADDING = 12;

const styles = StyleSheet.create({
  row: { height: CHIP_HEIGHT + ROW_PADDING * 2 },
  content: { alignItems: 'center', gap: 8, paddingHorizontal: 20 },
  chip: {
    height: CHIP_HEIGHT,
    paddingHorizontal: 14,
    borderRadius: CHIP_HEIGHT / 2,
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  pressed: { backgroundColor: colors.surfaceSubtle },
  text: { fontSize: 14, fontWeight: '600', color: colors.label },
  textOn: { color: colors.white },
});

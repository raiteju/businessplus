import Ionicons from '@expo/vector-icons/Ionicons';
import { forwardRef, useState, type ComponentRef } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';

import { colors, radius } from '@/theme';

type TextFieldProps = TextInputProps & {
  label: string;
  error?: string | null;
  /** Adds a show/hide button for passwords. */
  secureToggle?: boolean;
  /** Fixed text shown inside the field before the input, e.g. "+971". */
  prefix?: string | null;
};

/** The handle a ref gets (supports .focus()). */
export type TextFieldHandle = ComponentRef<typeof TextInput>;

export const TextField = forwardRef<TextFieldHandle, TextFieldProps>(function TextField(
  { label, error, secureToggle = false, prefix = null, style, onFocus, onBlur, ...inputProps },
  ref,
) {
  const [focused, setFocused] = useState(false);
  const [hidden, setHidden] = useState(true);
  const [prefixWidth, setPrefixWidth] = useState(0);

  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.inputWrap}>
        <TextInput
          ref={ref}
          placeholderTextColor={colors.textTertiary}
          {...inputProps}
          secureTextEntry={secureToggle ? hidden : inputProps.secureTextEntry}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
          style={[
            styles.input,
            secureToggle && styles.inputWithToggle,
            !!prefix && { paddingLeft: 16 + prefixWidth + 8 },
            focused && styles.inputFocused,
            !!error && styles.inputError,
            style,
          ]}
        />
        {!!prefix && (
          <Text
            style={styles.prefix}
            onLayout={(e) => setPrefixWidth(e.nativeEvent.layout.width)}
            pointerEvents="none">
            {prefix}
          </Text>
        )}
        {secureToggle && (
          <Pressable
            onPress={() => setHidden((v) => !v)}
            style={styles.toggle}
            accessibilityRole="button"
            accessibilityLabel={hidden ? 'Show password' : 'Hide password'}>
            <Ionicons name={hidden ? 'eye-outline' : 'eye-off-outline'} size={22} color={colors.textTertiary} />
          </Pressable>
        )}
      </View>
      {!!error && <Text style={styles.error}>{error}</Text>}
    </View>
  );
});

const styles = StyleSheet.create({
  field: { gap: 6 },
  label: { fontSize: 14, fontWeight: '500', color: colors.label },
  inputWrap: { position: 'relative', justifyContent: 'center' },
  input: {
    height: 52,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: radius.field,
    paddingHorizontal: 16,
    fontSize: 16,
    color: colors.text,
    backgroundColor: colors.surface,
  },
  inputWithToggle: { paddingRight: 52 },
  inputFocused: { borderColor: colors.primary },
  inputError: { borderColor: colors.danger },
  prefix: { position: 'absolute', left: 16, fontSize: 16, fontWeight: '600', color: colors.textSecondary },
  toggle: { position: 'absolute', right: 4, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  error: { fontSize: 13, color: colors.danger },
});

import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import type { FormField } from '@businessplus/shared-types';

import { colors, radius } from '@/theme';

/** A form answer: one value, or several for multi-select / checkboxes. */
export type FieldValue = string | string[];

type Props = {
  field: FormField;
  value: FieldValue;
  onChange: (value: FieldValue) => void;
  error?: string | null;
};

/**
 * One question from a service's form (Admin → Services → form builder),
 * rendered for the phone. Same field types and value formats as the website.
 */
export function FormFieldInput({ field, value, onChange, error }: Props) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>
        {field.label}
        {field.required && <Text style={styles.required}> *</Text>}
      </Text>
      {!!field.description && <Text style={styles.description}>{field.description}</Text>}
      <Control field={field} value={value} onChange={onChange} hasError={!!error} />
      {!!error && <Text style={styles.error}>{error}</Text>}
    </View>
  );
}

function Control({ field, value, onChange, hasError }: Omit<Props, 'error'> & { hasError: boolean }) {
  const text = typeof value === 'string' ? value : '';
  const list = Array.isArray(value) ? value : value ? [value] : [];

  switch (field.type) {
    case 'text':
    case 'textarea':
      return (
        <TextInput
          value={text}
          onChangeText={onChange}
          placeholder={field.placeholder ?? undefined}
          placeholderTextColor={colors.textTertiary}
          maxLength={field.maxLength ?? undefined}
          multiline={field.type === 'textarea'}
          style={[styles.input, field.type === 'textarea' && styles.textarea, hasError && styles.inputError]}
          textAlignVertical={field.type === 'textarea' ? 'top' : 'center'}
        />
      );
    case 'number':
      return (
        <TextInput
          value={text}
          onChangeText={(v) => onChange(v.replace(field.integerOnly ? /[^0-9-]/g : /[^0-9.-]/g, ''))}
          placeholder={field.placeholder ?? undefined}
          placeholderTextColor={colors.textTertiary}
          keyboardType={field.integerOnly ? 'number-pad' : 'decimal-pad'}
          style={[styles.input, hasError && styles.inputError]}
        />
      );
    case 'radio':
      return (
        <OptionList options={field.options} selected={text ? [text] : []} onToggle={(v) => onChange(v)} single />
      );
    case 'select':
      return field.multiple ? (
        <OptionList
          options={field.options}
          selected={list}
          onToggle={(v) => onChange(list.includes(v) ? list.filter((x) => x !== v) : [...list, v])}
        />
      ) : (
        <OptionList options={field.options} selected={text ? [text] : []} onToggle={(v) => onChange(v)} single />
      );
    case 'checkbox':
      return (
        <OptionList
          options={field.options}
          selected={list}
          onToggle={(v) => onChange(list.includes(v) ? list.filter((x) => x !== v) : [...list, v])}
        />
      );
    case 'date':
      return <DateControl field={field} value={text} onChange={onChange} hasError={hasError} />;
  }
}

function OptionList({
  options,
  selected,
  onToggle,
  single = false,
}: {
  options: readonly { value: string; label: string }[];
  selected: string[];
  onToggle: (value: string) => void;
  single?: boolean;
}) {
  return (
    <View style={styles.options}>
      {options.map((o) => {
        const on = selected.includes(o.value);
        return (
          <Pressable
            key={o.value}
            onPress={() => onToggle(o.value)}
            style={[styles.option, on && styles.optionOn]}
            accessibilityRole={single ? 'radio' : 'checkbox'}
            accessibilityState={single ? { selected: on } : { checked: on }}>
            <Ionicons
              name={single ? (on ? 'radio-button-on' : 'radio-button-off') : on ? 'checkbox' : 'square-outline'}
              size={20}
              color={on ? colors.primary : colors.textTertiary}
            />
            <Text style={[styles.optionText, on && styles.optionTextOn]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

// ── Date ────────────────────────────────────────────────────────────────────
// Value format matches the website's <input type="date"> / "datetime-local":
// "YYYY-MM-DD" or "YYYY-MM-DDTHH:mm" (local time).

function pad(n: number) {
  return String(n).padStart(2, '0');
}

function toValue(d: Date, withTime: boolean) {
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return withTime ? `${date}T${pad(d.getHours())}:${pad(d.getMinutes())}` : date;
}

function fromValue(v: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(v);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 9), Number(m[5] ?? 0));
}

function DateControl({
  field,
  value,
  onChange,
  hasError,
}: {
  field: Extract<FormField, { type: 'date' }>;
  value: string;
  onChange: (v: string) => void;
  hasError: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [androidStep, setAndroidStep] = useState<'date' | 'time'>('date');

  const minDate = new Date();
  minDate.setHours(0, 0, 0, 0);
  minDate.setDate(minDate.getDate() + (field.minDaysFromNow ?? 0));

  const current = fromValue(value) ?? minDate;
  const label = value
    ? (fromValue(value) ?? current).toLocaleString(undefined, {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        ...(field.includeTime ? { hour: '2-digit', minute: '2-digit' } : {}),
      })
    : (field.placeholder ?? (field.includeTime ? 'Choose date and time' : 'Choose a date'));

  const onPick = (event: DateTimePickerEvent, picked?: Date) => {
    if (Platform.OS === 'android') {
      if (event.type !== 'set' || !picked) {
        setOpen(false);
        setAndroidStep('date');
        return;
      }
      if (field.includeTime && androidStep === 'date') {
        onChange(toValue(picked, true));
        setAndroidStep('time');
        return;
      }
      setOpen(false);
      setAndroidStep('date');
    }
    if (picked) onChange(toValue(picked, field.includeTime));
  };

  // The native date picker has no browser version. In the desktop preview use the
  // browser's own calendar (<input type="date">), same as the website.
  if (Platform.OS === 'web') {
    return (
      <input
        type={field.includeTime ? 'datetime-local' : 'date'}
        value={value}
        min={toValue(minDate, field.includeTime)}
        onChange={(e) => onChange(e.currentTarget.value)}
        aria-label={field.label}
        style={{
          height: 52,
          boxSizing: 'border-box',
          border: `1.5px solid ${hasError ? colors.danger : colors.border}`,
          borderRadius: radius.field,
          padding: '0 16px',
          fontSize: 16,
          fontFamily: 'inherit',
          color: colors.text,
          backgroundColor: colors.surface,
        }}
      />
    );
  }

  return (
    <View>
      <Pressable
        onPress={() => setOpen((v) => !v)}
        style={[styles.input, styles.dateButton, hasError && styles.inputError]}
        accessibilityRole="button">
        <Text style={[styles.dateText, !value && styles.placeholder]}>{label}</Text>
        <Ionicons name="calendar-outline" size={20} color={colors.textTertiary} />
      </Pressable>
      {open && (
        <DateTimePicker
          value={current}
          minimumDate={minDate}
          mode={Platform.OS === 'ios' ? (field.includeTime ? 'datetime' : 'date') : androidStep}
          display={Platform.OS === 'ios' ? 'inline' : 'default'}
          onChange={onPick}
        />
      )}
    </View>
  );
}

// ── Validation (the API validates again on submit) ──────────────────────────

export function validateField(field: FormField, value: FieldValue): string | null {
  const empty = Array.isArray(value) ? value.length === 0 : value.trim() === '';
  if (empty) return field.required ? 'This field is required.' : null;
  if ((field.type === 'text' || field.type === 'textarea') && typeof value === 'string') {
    if (field.minLength && value.trim().length < field.minLength) {
      return `Please enter at least ${field.minLength} characters.`;
    }
  }
  if (field.type === 'date' && typeof value === 'string' && !fromValue(value)) {
    return field.includeTime ? 'Enter a date and time as YYYY-MM-DDTHH:mm.' : 'Enter a date as YYYY-MM-DD.';
  }
  if (field.type === 'number' && typeof value === 'string') {
    const n = Number(value);
    if (!Number.isFinite(n)) return 'Please enter a number.';
    if (field.min !== null && n < field.min) return `Must be at least ${field.min}.`;
    if (field.max !== null && n > field.max) return `Must be at most ${field.max}.`;
  }
  return null;
}

/** Starting value for a field, from the form's default. */
export function initialValue(field: FormField): FieldValue {
  const multi = field.type === 'checkbox' || (field.type === 'select' && field.multiple);
  if (multi) return field.defaultValue ? [field.defaultValue] : [];
  return field.defaultValue ?? '';
}

const styles = StyleSheet.create({
  field: { gap: 8 },
  label: { fontSize: 15, fontWeight: '600', color: colors.text },
  required: { color: colors.danger },
  description: { fontSize: 13, lineHeight: 19, color: colors.textSecondary },
  input: {
    minHeight: 52,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: radius.field,
    paddingHorizontal: 16,
    fontSize: 16,
    color: colors.text,
    backgroundColor: colors.surface,
  },
  textarea: { minHeight: 120, paddingTop: 14, paddingBottom: 14 },
  inputError: { borderColor: colors.danger },
  options: { gap: 8 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 14,
    borderRadius: radius.field,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  optionOn: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  optionText: { flex: 1, fontSize: 15, color: colors.text },
  optionTextOn: { fontWeight: '600' },
  dateButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  dateText: { fontSize: 16, color: colors.text },
  placeholder: { color: colors.textTertiary },
  error: { fontSize: 13, color: colors.danger },
});

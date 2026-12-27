'use client';

/**
 * PhoneField -- edit the signed-in user's phone number.
 *
 * Used on /account/profile (customers) and /provider/profile
 * (providers), under the display name. Saves on its own via the
 * `updatePhone` Server Action (`PATCH /auth/me`), and is NOT a <form>
 * for the same reason as DisplayNameField (the provider editor is
 * already a form).
 *
 * The number is optional. Clearing the box and saving removes it. The
 * API strips spaces/dashes and stores international format, so the
 * saved value can look different from what was typed
 * ("+971 50 123 4567" -> "+971501234567").
 *
 * The country code comes from the visitor's selected city (`countryCode`,
 * resolved on the server from the `bp_city` cookie) and is shown as a
 * fixed prefix, so people type only their local number. A number typed
 * with + or 00 is used as-is.
 */

import { useState, type KeyboardEvent } from 'react';

import { useRouter } from 'next/navigation';

import { composePhone, dialCodeFor, phoneInputValue } from '@businessplus/shared-types';

import { updatePhone } from '../../lib/actions/auth.action';

import styles from './DisplayNameField.module.css';

interface PhoneFieldProps {
  readonly initialPhone: string | null;
  /** ISO code of the selected city's country, e.g. "AE". */
  readonly countryCode: string;
}

export function PhoneField({ initialPhone, countryCode }: PhoneFieldProps) {
  const router = useRouter();
  const dialCode = dialCodeFor(countryCode);

  const [savedPhone, setSavedPhone] = useState(initialPhone ?? '');
  const [value, setValue] = useState(() => phoneInputValue(initialPhone, dialCode));
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState<'saved' | 'removed' | null>(null);

  const composed = composePhone(dialCode, value);
  const typedInternational = /^\s*(\+|00)/.test(value);
  const showPrefix = dialCode !== null && !typedInternational;
  const canSave =
    !isSaving && composed.replace(/[\s().-]/g, '') !== savedPhone;

  const save = async (): Promise<void> => {
    if (!canSave) {
      return;
    }
    setError(null);
    setJustSaved(null);
    setIsSaving(true);
    try {
      const result = await updatePhone(composed);
      if (!result.success) {
        setError(result.error);
        return;
      }
      const stored = result.profile.phone ?? '';
      setSavedPhone(stored);
      setValue(phoneInputValue(stored, dialCode));
      setJustSaved(stored === '' ? 'removed' : 'saved');
      router.refresh();
    } finally {
      setIsSaving(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void save();
    }
  };

  return (
    <div className={styles.field}>
      <div className={styles.row}>
        <div className={styles.inputGroup}>
        {showPrefix && (
          <span className={styles.prefix} aria-hidden="true">
            +{dialCode}
          </span>
        )}
        <input
          id="phone-number"
          type="tel"
          inputMode="tel"
          className={styles.input}
          value={value}
          maxLength={30}
          placeholder={showPrefix ? '50 123 4567' : '+971 50 123 4567'}
          autoComplete="tel"
          aria-label={showPrefix ? `Phone number, after +${dialCode}` : 'Phone number'}
          aria-invalid={error !== null}
          aria-describedby={error !== null ? 'phone-number-error' : undefined}
          disabled={isSaving}
          onChange={(event) => {
            setValue(event.target.value);
            setJustSaved(null);
            setError(null);
          }}
          onKeyDown={onKeyDown}
        />
        </div>
        <button
          type="button"
          className={styles.btnSave}
          disabled={!canSave}
          onClick={() => {
            void save();
          }}
        >
          {isSaving ? 'Saving...' : 'Save'}
        </button>
      </div>
      {showPrefix && (
        <p className={styles.hintMsg}>
          For a number in another country, start with + and its code.
        </p>
      )}
      {error !== null && (
        <p id="phone-number-error" className={styles.errorMsg} role="alert">
          {error}
        </p>
      )}
      {justSaved !== null && (
        <p className={styles.savedMsg} aria-live="polite">
          {justSaved === 'saved' ? 'Phone number saved.' : 'Phone number removed.'}
        </p>
      )}
    </div>
  );
}

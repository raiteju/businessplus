'use client';

/**
 * DisplayNameField -- edit the signed-in user's display name.
 *
 * Used on /account/profile (customers) and /provider/profile
 * (providers). Saves on its own via the `updateName` Server Action
 * (`PATCH /auth/me`), like the avatar picker.
 *
 * It is deliberately NOT a <form>: the provider profile editor is
 * already a <form>, and forms cannot be nested. Enter in the input
 * saves the name and is prevented from submitting the outer form.
 */

import { useState, type KeyboardEvent } from 'react';

import { useRouter } from 'next/navigation';

import { updateName } from '../../lib/actions/auth.action';

import styles from './DisplayNameField.module.css';

/** Same limit as the API (`nameSchema`). */
const MAX_NAME_LENGTH = 120;

interface DisplayNameFieldProps {
  readonly initialName: string;
}

export function DisplayNameField({ initialName }: DisplayNameFieldProps) {
  const router = useRouter();

  const [savedName, setSavedName] = useState(initialName);
  const [value, setValue] = useState(initialName);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);

  const trimmed = value.trim();
  const canSave = !isSaving && trimmed.length > 0 && trimmed !== savedName;

  const save = async (): Promise<void> => {
    if (!canSave) {
      return;
    }
    setError(null);
    setJustSaved(false);
    setIsSaving(true);
    try {
      const result = await updateName(trimmed);
      if (!result.success) {
        setError(result.error);
        return;
      }
      setSavedName(result.profile.name);
      setValue(result.profile.name);
      setJustSaved(true);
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
        <input
          id="display-name"
          type="text"
          className={styles.input}
          value={value}
          maxLength={MAX_NAME_LENGTH}
          autoComplete="name"
          aria-label="Display name"
          aria-invalid={error !== null}
          aria-describedby={error !== null ? 'display-name-error' : undefined}
          disabled={isSaving}
          onChange={(event) => {
            setValue(event.target.value);
            setJustSaved(false);
            setError(null);
          }}
          onKeyDown={onKeyDown}
        />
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
      {trimmed.length === 0 && (
        <p className={styles.errorMsg} role="alert">
          Name cannot be empty.
        </p>
      )}
      {error !== null && (
        <p id="display-name-error" className={styles.errorMsg} role="alert">
          {error}
        </p>
      )}
      {justSaved && (
        <p className={styles.savedMsg} aria-live="polite">
          Name saved.
        </p>
      )}
    </div>
  );
}

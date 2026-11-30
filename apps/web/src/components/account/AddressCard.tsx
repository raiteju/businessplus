'use client';

/**
 * @businessplus/web -- address card
 *
 * Client Component that renders one saved address with its actions:
 * edit, delete (with inline confirm), and set-as-default.
 *
 * ---------------------------------------------------------------------
 * WHY THIS IS A CLIENT COMPONENT
 * ---------------------------------------------------------------------
 *
 *   The card owns local state for:
 *     - `isConfirmingDelete` -- toggles the inline delete confirm UI.
 *     - `isDeleting`         -- pending state for the delete action.
 *     - `isSettingDefault`   -- pending state for the set-default action.
 *     - `error`              -- last failure message.
 *
 *   It calls Server Actions and uses `router.refresh()` on success.
 */

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import type { Address } from '@businessplus/shared-types';

import {
  deleteAddress,
  setDefaultAddress,
} from '../../lib/actions/address.action';

import styles from './AddressCard.module.css';

interface AddressCardProps {
  readonly address: Address;
  readonly onEdit: (address: Address) => void;
}

export function AddressCard({ address, onEdit }: AddressCardProps) {
  const router = useRouter();

  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isSettingDefault, setIsSettingDefault] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleDelete = async () => {
    setError(null);
    setIsDeleting(true);
    try {
      const result = await deleteAddress(address.id);
      if (result.success) {
        setIsConfirmingDelete(false);
        router.refresh();
      } else {
        setError(result.message);
      }
    } finally {
      setIsDeleting(false);
    }
  };

  const handleSetDefault = async () => {
    setError(null);
    setIsSettingDefault(true);
    try {
      const result = await setDefaultAddress(address.id);
      if (result.success) {
        router.refresh();
      } else {
        setError(result.message);
      }
    } finally {
      setIsSettingDefault(false);
    }
  };

  return (
    <div className={styles.card}>
      <div className={styles.header}>
        <h3 className={styles.label}>
          {address.label || 'Address'}
        </h3>
        {address.isDefault && (
          <span className={styles.defaultBadge}>Default</span>
        )}
      </div>

      <div className={styles.body}>
        <div className={styles.addressLine}>
          {address.streetAddress}
        </div>
        {(address.buildingName || address.aptNo) && (
          <div className={styles.addressLine}>
            {[address.buildingName, address.aptNo].filter(Boolean).join(', ')}
          </div>
        )}
        {/* 
          We don't have the city name denormalized on the Address object yet.
          In a future slice, the API should include city name in the response
          to avoid showing raw ObjectIds.
        */}
        <div className={styles.addressLineMuted}>
          City ID: {address.cityId}
        </div>
        {!address.geocoded && (
          <div className={styles.addressLineMuted}>
            (Approximate location)
          </div>
        )}
      </div>

      {error && (
        <div className={styles.errorBanner}>
          {error}
        </div>
      )}

      <div className={styles.actions}>
        {isConfirmingDelete ? (
          <div className={styles.confirmRow}>
            <span className={styles.confirmText}>Delete this address?</span>
            <button
              type="button"
              className={styles.btnCancel}
              onClick={() => setIsConfirmingDelete(false)}
              disabled={isDeleting}
            >
              Cancel
            </button>
            <button
              type="button"
              className={styles.btnConfirmDestructive}
              onClick={handleDelete}
              disabled={isDeleting}
            >
              {isDeleting ? 'Deleting...' : 'Confirm'}
            </button>
          </div>
        ) : (
          <>
            <div className={styles.actionGroup}>
              <button
                type="button"
                className={styles.btn}
                onClick={() => onEdit(address)}
              >
                Edit
              </button>
              <button
                type="button"
                className={styles.btnDanger}
                onClick={() => setIsConfirmingDelete(true)}
              >
                Delete
              </button>
            </div>
            {!address.isDefault && (
              <button
                type="button"
                className={styles.btnDefault}
                onClick={handleSetDefault}
                disabled={isSettingDefault}
              >
                {isSettingDefault ? 'Setting...' : 'Set as default'}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
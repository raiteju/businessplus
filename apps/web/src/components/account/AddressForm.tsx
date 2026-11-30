'use client';

/**
 * @businessplus/web -- address form
 *
 * Client Component for creating and editing saved addresses.
 * Renders an inline form panel above the address grid.
 *
 * ---------------------------------------------------------------------
 * CITY SELECTION
 * ---------------------------------------------------------------------
 *
 *   The form requires a `cityId`. Since the customer should not see
 *   raw ObjectIds, the parent Server Component fetches the list of
 *   active cities and passes them down as a `cities` prop.
 *
 * ---------------------------------------------------------------------
 * FORM STATE
 * ---------------------------------------------------------------------
 *
 *   The form seeds its state from the `address` prop (if provided).
 *   If `address` is undefined, it renders in "create" mode.
 *
 *   On submit, it calls the appropriate Server Action and triggers
 *   `router.refresh()` to sync the parent Server Component.
 */

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import type { Address, AddressInput } from '@businessplus/shared-types';

import {
  createAddress,
  updateAddress,
} from '../../lib/actions/address.action';

import styles from './AddressForm.module.css';

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

interface AddressFormProps {
  readonly address?: Address;
  readonly cities: readonly { readonly id: string; readonly name: string }[];
  readonly onCancel: () => void;
  readonly onSuccess?: () => void;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function AddressForm({
  address,
  cities,
  onCancel,
  onSuccess,
}: AddressFormProps) {
  const router = useRouter();

  // Initialize state from the address prop (if editing)
  const [label, setLabel] = useState(address?.label ?? '');
  const [streetAddress, setStreetAddress] = useState(address?.streetAddress ?? '');
  const [buildingName, setBuildingName] = useState(address?.buildingName ?? '');
  const [aptNo, setAptNo] = useState(address?.aptNo ?? '');
  const [cityId, setCityId] = useState(address?.cityId ?? (cities[0]?.id ?? ''));
  const [isDefault, setIsDefault] = useState(address?.isDefault ?? false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isEditing = !!address;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (isSubmitting) return;

    setError(null);

    // Basic validation
    if (!streetAddress.trim()) {
      setError('Street address is required.');
      return;
    }
    if (!cityId) {
      setError('Please select a city.');
      return;
    }

    const input: AddressInput = {
      streetAddress: streetAddress.trim(),
      cityId,
      isDefault,
      ...(label.trim() ? { label: label.trim() } : {}),
      ...(buildingName.trim() ? { buildingName: buildingName.trim() } : {}),
      ...(aptNo.trim() ? { aptNo: aptNo.trim() } : {}),
    };

    setIsSubmitting(true);
    try {
      const result = isEditing
        ? await updateAddress(address.id, input)
        : await createAddress(input);

      if (result.success) {
        router.refresh();
        if (onSuccess) onSuccess();
        else onCancel(); // Default to closing the form
      } else {
        setError(result.message);
      }
    } catch (err) {
      setError('An unexpected error occurred. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className={styles.panel}>
      <div className={styles.panelHeader}>
        <h2 className={styles.panelTitle}>
          {isEditing ? 'Edit address' : 'Add a new address'}
        </h2>
        <button
          type="button"
          className={styles.panelClose}
          onClick={onCancel}
          disabled={isSubmitting}
          aria-label="Close form"
        >
          &times;
        </button>
      </div>

      <form onSubmit={handleSubmit} className={styles.form}>
        {error && (
          <div className={styles.errorBanner} role="alert">
            {error}
          </div>
        )}

        <div className={styles.row}>
          <div className={styles.field}>
            <label htmlFor="label" className={styles.label}>
              Label <span className={styles.labelHint}>(optional)</span>
            </label>
            <input
              id="label"
              type="text"
              className={styles.input}
              placeholder="e.g., Home, Office"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              disabled={isSubmitting}
            />
          </div>

          <div className={styles.field}>
            <label htmlFor="cityId" className={styles.label}>
              City
            </label>
            <select
              id="cityId"
              className={styles.select}
              value={cityId}
              onChange={(e) => setCityId(e.target.value)}
              disabled={isSubmitting || cities.length === 0}
            >
              {cities.length === 0 && (
                <option value="">No cities available</option>
              )}
              {cities.map((city) => (
                <option key={city.id} value={city.id}>
                  {city.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className={styles.field}>
          <label htmlFor="streetAddress" className={styles.label}>
            Street Address
          </label>
          <input
            id="streetAddress"
            type="text"
            className={styles.input}
            placeholder="Street name and number"
            value={streetAddress}
            onChange={(e) => setStreetAddress(e.target.value)}
            disabled={isSubmitting}
            required
          />
        </div>

        <div className={styles.row}>
          <div className={styles.field}>
            <label htmlFor="buildingName" className={styles.label}>
              Building Name <span className={styles.labelHint}>(optional)</span>
            </label>
            <input
              id="buildingName"
              type="text"
              className={styles.input}
              placeholder="e.g., Burj Views Tower A"
              value={buildingName}
              onChange={(e) => setBuildingName(e.target.value)}
              disabled={isSubmitting}
            />
          </div>

          <div className={styles.field}>
            <label htmlFor="aptNo" className={styles.label}>
              Apt / Unit <span className={styles.labelHint}>(optional)</span>
            </label>
            <input
              id="aptNo"
              type="text"
              className={styles.input}
              placeholder="e.g., Apt 1204"
              value={aptNo}
              onChange={(e) => setAptNo(e.target.value)}
              disabled={isSubmitting}
            />
          </div>
        </div>

        <div className={styles.checkboxRow}>
          <input
            id="isDefault"
            type="checkbox"
            className={styles.checkbox}
            checked={isDefault}
            onChange={(e) => setIsDefault(e.target.checked)}
            disabled={isSubmitting}
          />
          <label htmlFor="isDefault" className={styles.checkboxLabel}>
            Set as default address
          </label>
        </div>

        <div className={styles.actions}>
          <button
            type="button"
            className={styles.btnCancel}
            onClick={onCancel}
            disabled={isSubmitting}
          >
            Cancel
          </button>
          <button
            type="submit"
            className={styles.btnSubmit}
            disabled={isSubmitting}
          >
            {isSubmitting ? 'Saving...' : 'Save Address'}
          </button>
        </div>
      </form>
    </div>
  );
}
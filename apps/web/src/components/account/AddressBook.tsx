'use client';

/**
 * @businessplus/web -- address book orchestrator
 *
 * Client Component that owns the create/edit form state for the
 * addresses page. Receives the already-fetched addresses and cities
 * from the parent Server Component, then renders:
 *
 *   1. The page header (title + "Add new address" button).
 *   2. The inline `AddressForm` (when adding or editing).
 *   3. The grid of `AddressCard` components.
 *
 * ---------------------------------------------------------------------
 * WHY A CLIENT COMPONENT
 * ---------------------------------------------------------------------
 *
 *   The page needs to toggle between "list view" and "form view" when
 *   the user clicks Add or Edit. That interaction requires useState.
 *   All data (addresses + cities) arrives as props from the Server
 *   Component, so no client-side fetching is needed.
 *
 * ---------------------------------------------------------------------
 * EDIT MODE
 * ---------------------------------------------------------------------
 *
 *   When the user clicks "Edit" on an `AddressCard`, we set
 *   `editingAddress` and pass it to the `AddressForm`, which seeds
 *   its local state from it. If they click "Add new address", we set
 *   `isAdding` and pass no address, which puts the form in create
 *   mode.
 *
 *   Both modes share the same form component and the same grid; only
 *   the seed data differs.
 */

import { useState } from 'react';

import type { Address } from '@businessplus/shared-types';

import { AddressCard } from './AddressCard';
import { AddressForm } from './AddressForm';

import styles from './AddressBook.module.css';

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

interface CityOption {
  readonly id: string;
  readonly name: string;
}

interface AddressBookProps {
  readonly addresses: readonly Address[];
  readonly cities: readonly CityOption[];
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function AddressBook({ addresses, cities }: AddressBookProps) {
  const [isAdding, setIsAdding] = useState(false);
  const [editingAddress, setEditingAddress] = useState<Address | null>(null);

  const handleCancel = () => {
    setIsAdding(false);
    setEditingAddress(null);
  };

  const showForm = isAdding || editingAddress !== null;

  return (
    <div className={styles.wrapper}>
      <header className={styles.header}>
        <div className={styles.titleContainer}>
          <h1 className={styles.title}>Saved Addresses</h1>
          <p className={styles.subtitle}>
            Manage where your jobs take place.
          </p>
        </div>
        {!showForm && (
          <button
            type="button"
            className={styles.btnPrimary}
            onClick={() => setIsAdding(true)}
          >
            + Add new address
          </button>
        )}
      </header>

      {showForm && (
        <AddressForm
          address={editingAddress ?? undefined}
          cities={cities}
          onCancel={handleCancel}
          onSuccess={handleCancel}
        />
      )}

      {addresses.length === 0 && !showForm ? (
        <div className={styles.emptyState}>
          <div className={styles.emptyIcon}>📍</div>
          <h2 className={styles.emptyTitle}>No addresses yet</h2>
          <p className={styles.emptyBody}>
            Add a saved address to quickly request quotes for services at
            this location.
          </p>
          <button
            type="button"
            className={styles.btnPrimary}
            onClick={() => setIsAdding(true)}
          >
            Add your first address
          </button>
        </div>
      ) : (
        <div className={styles.grid}>
          {addresses.map((address) => (
            <AddressCard
              key={address.id}
              address={address}
              onEdit={(addr) => setEditingAddress(addr)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
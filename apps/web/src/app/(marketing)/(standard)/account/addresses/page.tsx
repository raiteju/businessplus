/**
 * @businessplus/web -- account addresses
 *
 * Renders `/account/addresses` -- the customer's saved address book.
 *
 * ---------------------------------------------------------------------
 * ROUTE PLACEMENT & AUTH
 * ---------------------------------------------------------------------
 *
 *   Placed under `(marketing)/(standard)` to inherit the standard
 *   marketing chrome. The route is protected by `requireSession()`
 *   because the API's `GET /addresses` requires authentication and
 *   scopes the response to the caller.
 *
 * ---------------------------------------------------------------------
 * DATA FETCHING
 * ---------------------------------------------------------------------
 *
 *   Two fetches run in parallel:
 *
 *     1. `fetchAddresses()` -- the user's saved addresses.
 *     2. `fetchAllCitiesGrouped()` -- the list of active cities for
 *        the form's city selector. We flatten the grouped structure
 *        into a single list of `{ id, name }` options for the form.
 *
 *   `fetchAddresses()` returns `null` when the session drops mid-render.
 *   We treat that as an empty list so the page renders the empty state
 *   rather than crashing.
 *
 * ---------------------------------------------------------------------
 * CLIENT ORCHESTRATION
 * ---------------------------------------------------------------------
 *
 *   All interaction (toggling the create form, seeding the edit form)
 *   lives in the `<AddressBook>` Client Component. This page is a thin
 *   Server Component that fetches the data and passes it down.
 */

import type { Metadata } from 'next';

import { AddressBook } from '../../../../../components/account/AddressBook';
import { fetchAddresses } from '../../../../../lib/addresses';
import { fetchAllCitiesGrouped } from '../../../../../lib/geo';
import { requireSession } from '../../../../../lib/session';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Saved Addresses | BusinessPlus',
  description: 'Manage your saved addresses for faster quote requests.',
};

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function AccountAddressesPage() {
  await requireSession();

  const [addresses, cityGroups] = await Promise.all([
    fetchAddresses(),
    fetchAllCitiesGrouped(),
  ]);

  // Flatten the grouped city list into a single array for the form's
  // <select>. We only need the id and name.
  const cities = cityGroups.flatMap((group) =>
    group.cities.map((city) => ({
      id: city.id,
      name: city.name,
    })),
  );

  return (
    <AddressBook
      addresses={addresses ?? []}
      cities={cities}
    />
  );
}
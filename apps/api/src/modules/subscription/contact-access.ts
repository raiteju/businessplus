/**
 * @businessplus/api -- contact access (paid-plan contact sharing)
 *
 * THE RULES
 *
 *   - A provider with an active paid plan (Limited or Full) sees the
 *     customer's name, email and phone on every lead, as soon as it
 *     arrives. Free and credits-only providers get nothing -- the data
 *     never leaves the server for them.
 *
 *   - A customer sees a provider's email and phone on a quotation when
 *     that provider has an active paid plan, or once the customer has
 *     accepted that quotation. Otherwise the quotation is marked
 *     `contactLocked`.
 *
 *   "Paid" deliberately ignores platform mode: in launch/free mode
 *   everyone can respond to leads, but only real subscribers get
 *   contact details.
 *
 *   Phones are optional and unverified (SMS verification is on hold
 *   until launch), so `phone` can be null.
 */

import { Types } from 'mongoose';

import { User } from '../../shared/models/User.model';

import { resolveActiveSubscription } from './subscription-lifecycle';

export interface ContactCard {
  readonly name: string;
  readonly email: string;
  readonly phone: string | null;
}

/** True when the provider has an active Limited or Full subscription. */
export async function hasPaidPlan(providerUserId: string): Promise<boolean> {
  return (await resolveActiveSubscription(providerUserId)) !== null;
}

/**
 * Load name/email/phone for a set of users in one query, keyed by user
 * id. Unknown or malformed ids are simply missing from the map.
 */
export async function loadContactCards(
  userIds: readonly string[],
): Promise<Map<string, ContactCard>> {
  const ids = [...new Set(userIds)].filter((id) => Types.ObjectId.isValid(id));
  const map = new Map<string, ContactCard>();
  if (ids.length === 0) {
    return map;
  }
  const rows = await User.find({ _id: { $in: ids } })
    .select('name email phone')
    .lean<{ _id: Types.ObjectId; name: string; email: string; phone?: string | null }[]>()
    .exec();
  for (const row of rows) {
    map.set(row._id.toString(), {
      name: row.name,
      email: row.email,
      phone: row.phone ?? null,
    });
  }
  return map;
}

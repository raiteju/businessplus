/**
 * @businessplus/api — cart service (business logic)
 *
 * Orchestrates the cart module: reads through `cart.repository`, snapshots
 * live Service/Category data into cart items, enforces the city lock,
 * and projects the stored flat item list into the grouped wire shape.
 *
 * RESPONSIBILITIES
 *
 *   1. WIRE MAPPING — `LeanCart` (flat items array of storage subdocs)
 *      → `Cart` (items nested under `groups[]`, one group per category).
 *      The contract in shared-types/cart.ts describes groups as a
 *      PROJECTION, not a stored shape. This file is where that
 *      projection happens.
 *
 *   2. SNAPSHOTTING — when the customer adds an item, we read the live
 *      Service + Category and freeze their display-relevant fields into
 *      the cart item. Subsequent renames/deactivations do not
 *      retroactively change what the customer sees in their cart.
 *
 *   3. AVAILABILITY CHECK — a service can only be added if it is
 *      currently offered in the cart's city (via ServiceArea). The
 *      catalog repository's `isServiceAvailableInCity` is the source
 *      of truth. A service not offered here → 422, not 404 — the
 *      service exists, just not for this customer.
 *
 *   4. CITY LOCK — a cart's city is set on first add and never changes.
 *      A request that tries to add an item with a different city
 *      receives a 409 Conflict. Silent re-scoping was considered and
 *      rejected (see Cart.model.ts header): mixing cities in one quote
 *      request produces provider matching that makes no sense.
 *
 *   5. GET MATERIALIZES AN EMPTY CART — `getCartForUser` uses
 *      `findOrCreateCartForUser`. This deviates from the "no side
 *      effects on read" policy that the repository header mentions in
 *      passing; the deviation is deliberate and documented below.
 *
 * WHY GET CREATES THE CART (deviation from repo's stated policy)
 *
 *   The wire contract requires `Cart.id: string` (non-null). A GET that
 *   returns a synthesized shell with an empty id would force every
 *   downstream client (web, mobile, future admin) to handle two Cart
 *   shapes. That is exactly the class of bug that survives until
 *   production.
 *
 *   Materializing on first GET:
 *     - Keeps a single shape everywhere.
 *     - Is idempotent — the unique userId index guarantees at most one
 *       cart regardless of concurrent requests.
 *     - Matches how every first-party e-commerce cart behaves
 *       (Shopify, Amazon).
 *
 *   Cost: a logged-in customer who never adds anything still owns one
 *   empty cart document. The Phase 12 abandonment sweep deletes carts
 *   untouched for 30 days, so the cost is bounded and self-cleaning.
 *
 * GROUPING ORDER
 *
 *   Groups are sorted by the category's `order` field (editorial
 *   priority — "Cleaning" before "Plumbing" if the admin set it that
 *   way). The `order` value lives on Category, not on the cart item
 *   snapshot, so we fetch the categories for the distinct categoryIds
 *   in one batch. Missing/inactive categories default to a very high
 *   order value (9999) so they sink to the bottom rather than
 *   disappearing — an inactive category's items still belong in the
 *   cart and the customer needs to see them to remove them.
 *
 * APIERROR USAGE
 *
 *   All failures use the static factories on `ApiError` (see
 *   `shared/core/ApiError.ts`). The constructor form is
 *   `new ApiError(message, options)` — NEVER a single-object form.
 *   Factories encapsulate the status code and enforce per-status
 *   invariants (e.g. `unprocessableEntity` requires an `errors` array).
 */

import { tryGetRedisClient } from '../../config/redis';
import { ApiError } from '../../shared/core/ApiError';

import * as catalogRepo from '../catalog/catalog.repository';
import * as repo from './cart.repository';

import type {
  AddToCartInput,
  Cart,
  CartGroup,
  CartItem,
  CartItemServiceSnapshot,
} from '@businessplus/shared-types';
import type {
  CartItemServiceSnapshotSubdoc,
  CartItemSubdoc,
} from '../../shared/models/Cart.model';
import type { LeanCart, UpdateCartItemPatch } from './cart.repository';

// ─────────────────────────────────────────────────────────────────────────────
// Mappers (storage → wire)
//
// Private. Only this file knows both shapes. If a future module needs
// the wire cart from a different entry point, it goes through the
// exported service functions below, not through these mappers.
// ─────────────────────────────────────────────────────────────────────────────

function toWireServiceSnapshot(
  sub: CartItemServiceSnapshotSubdoc,
): CartItemServiceSnapshot {
  return {
    serviceId: sub.serviceId.toString(),
    serviceName: sub.serviceName,
    serviceSlug: sub.serviceSlug,
    categoryId: sub.categoryId.toString(),
    categoryName: sub.categoryName,
    categorySlug: sub.categorySlug,
    thumbnailPublicId: sub.thumbnailPublicId,
    startingPrice: sub.startingPrice
      ? {
          amountMinor: sub.startingPrice.amountMinor,
          currency: sub.startingPrice.currency,
        }
      : null,
  };
}

function toWireCartItem(lean: CartItemSubdoc): CartItem {
  return {
    id: lean.id,
    service: toWireServiceSnapshot(lean.service),
    formData: lean.formData,
    attachmentPublicIds: lean.attachmentPublicIds,
    addedAt: lean.addedAt.toISOString(),
  };
}

/**
 * Project a lean cart into the grouped wire shape.
 *
 * Empty carts short-circuit: no DB call for category order, no grouping
 * work — the response is well-defined from the lean doc alone.
 *
 * The category-order lookup is a single batched read. Because the
 * catalog repository caches its category loads in Redis, this is a
 * no-op query on warm caches.
 */
async function toWireCart(lean: LeanCart): Promise<Cart> {
  const base = {
    id: lean._id.toString(),
    userId: lean.userId.toString(),
    cityId: lean.cityId.toString(),
    totalItemCount: lean.items.length,
    createdAt: lean.createdAt.toISOString(),
    updatedAt: lean.updatedAt.toISOString(),
  } as const;

  if (lean.items.length === 0) {
    return { ...base, groups: [] };
  }

  // Distinct categoryIds — needed to fetch the category order map.
  const categoryIds = Array.from(
    new Set(lean.items.map((i) => i.service.categoryId.toString())),
  );

  const categoryLeans = await catalogRepo.listActiveCategoriesByIds(categoryIds);
  const orderByCategoryId = new Map<string, number>(
    categoryLeans.map((c) => [c._id.toString(), c.order]),
  );

  // Group items by category, preserving add-order within each group.
  const itemsByCategory = new Map<string, CartItem[]>();
  for (const item of lean.items) {
    const catId = item.service.categoryId.toString();
    const bucket = itemsByCategory.get(catId);
    if (bucket) {
      bucket.push(toWireCartItem(item));
    } else {
      itemsByCategory.set(catId, [toWireCartItem(item)]);
    }
  }

  // Build groups. Every item in a bucket shares the same category, so
  // we can read the category name/slug off the first item's snapshot.
  const groups: CartGroup[] = [];
  for (const [catId, items] of itemsByCategory) {
    const first = items[0];
    if (!first) {
      // Unreachable: itemsByCategory only holds buckets we just created
      // with at least one element. The guard satisfies
      // `noUncheckedIndexedAccess` and keeps the loop total.
      continue;
    }
    groups.push({
      categoryId: catId,
      categoryName: first.service.categoryName,
      categorySlug: first.service.categorySlug,
      items,
    });
  }

  // Sort groups by the category's editorial order. Categories whose
  // order is unknown (inactive, or deleted since the item was added)
  // sink to the bottom — see file header.
  const DEFAULT_ORDER = 9999;
  groups.sort((a, b) => {
    const oa = orderByCategoryId.get(a.categoryId) ?? DEFAULT_ORDER;
    const ob = orderByCategoryId.get(b.categoryId) ?? DEFAULT_ORDER;
    return oa - ob;
  });

  return { ...base, groups };
}

// ─────────────────────────────────────────────────────────────────────────────
// Reads
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Return the user's cart, materializing an empty one if it does not yet
 * exist. The 200-with-empty-groups response is the correct answer to
 * "show me my cart" for a customer who has never added anything —
 * there is no meaningful 404 to give.
 *
 * See file header for why GET has this side-effect.
 */
export async function getCartForUser(
  userId: string,
  cityId: string,
): Promise<Cart> {
  const lean = await repo.findOrCreateCartForUser(userId, cityId);
  return toWireCart(lean);
}

// ─────────────────────────────────────────────────────────────────────────────
// Writes
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Add a service to the customer's cart.
 *
 * Steps:
 *   1. Load the live Service and reject if it is missing or inactive.
 *   2. Reject if the service is not currently offered in `cityId` (422).
 *   3. Load the parent Category — needed for the item snapshot.
 *   4. Load-or-create the cart and enforce the city lock (409 on
 *      mismatch; see file header).
 *   5. Persist an atomic `$push` with a repository-generated item id.
 *
 * The order of (1)–(3) before (4) is deliberate: if we created the
 * cart first and then discovered the service was unavailable, an
 * unauthenticated probe could not cause harm but an authenticated
 * client could rack up empty carts. Reading first means the cart
 * write only happens when we know the add will succeed.
 */
export async function addItemToCart(
  userId: string,
  cityId: string,
  input: AddToCartInput,
): Promise<Cart> {
  // Step 1 — service must exist and be active.
  const serviceLean = await catalogRepo.findActiveServiceById(input.serviceId);
  if (!serviceLean) {
    throw ApiError.notFound('Service not found');
  }

  // Step 2 — service must be offered in the target city.
  const available = await catalogRepo.isServiceAvailableInCity(
    input.serviceId,
    cityId,
  );
  if (!available) {
    throw ApiError.unprocessableEntity(
      'Service is not available in your city',
      [`serviceId: '${input.serviceId}' is not offered in this city`],
      { code: 'SERVICE_NOT_IN_CITY' },
    );
  }

  // Step 3 — parent category, required for the item snapshot.
  const categoryLean = await catalogRepo.findActiveCategoryById(
    serviceLean.categoryId.toString(),
  );
  if (!categoryLean) {
    // Data-integrity problem: a service's parent category is missing or
    // inactive. This is not the customer's fault and not something they
    // can fix — but we must not silently add an item whose snapshot
    // would have a dangling category. The error surfaces a signal to
    // ops that the catalog needs attention.
    //
    // Uses `ApiError.internal` (isOperational: false) so errorHandler
    // masks the message in production while still logging `metadata`.
    throw ApiError.internal('Service category is unavailable', {
      code: 'CATEGORY_UNAVAILABLE',
      metadata: {
        serviceId: input.serviceId,
        categoryId: serviceLean.categoryId.toString(),
      },
    });
  }

  // Step 4 — cart exists (or is created) and is locked to this city.
  const cart = await repo.findOrCreateCartForUser(userId, cityId);
  if (cart.cityId.toString() !== cityId) {
    // Uses `ApiError.conflict` (409). The message is user-facing and
    // actionable — the frontend renders it as a prompt with the
    // "clear cart / stay in original city" choice.
    throw ApiError.conflict(
      'Your cart is currently for a different city. Clear it to start in ' +
        'this city, or switch back to submit in the original city.',
      {
        code: 'CART_CITY_MISMATCH',
        metadata: {
          cartCityId: cart.cityId.toString(),
          requestCityId: cityId,
        },
      },
    );
  }

  // Step 5 — snapshot + persist.
  const snapshot: CartItemServiceSnapshotSubdoc = {
    serviceId: serviceLean._id,
    serviceName: serviceLean.name,
    serviceSlug: serviceLean.slug,
    categoryId: categoryLean._id,
    categoryName: categoryLean.name,
    categorySlug: categoryLean.slug,
    thumbnailPublicId: serviceLean.mediaPublicIds[0] ?? null,
    startingPrice: serviceLean.startingPrice,
  };

  const updated = await repo.addItem(userId, {
    service: snapshot,
    formData: input.formData,
    attachmentPublicIds: input.attachmentPublicIds ?? [],
  });

  if (!updated) {
    // The cart was just created/loaded, so a null here means the repo
    // and service disagree about the world. Loud failure, not silence.
    throw new Error(
      'cart.service.addItemToCart: repository returned null after cart was ' +
        'materialized. This indicates a state desync between cart and service layers.',
    );
  }

  return toWireCart(updated);
}

/**
 * Apply a partial update to one item.
 *
 * The repository handles atomicity and ownership scoping. A `null`
 * return means the (userId, itemId) pair did not resolve — the caller
 * gets a 404 for both "no cart" and "no such item", same discipline as
 * address ownership scoping.
 */
export async function updateCartItem(
  userId: string,
  itemId: string,
  patch: UpdateCartItemPatch,
): Promise<Cart> {
  const updated = await repo.updateItem(userId, itemId, patch);
  if (!updated) {
    throw ApiError.notFound('Cart item not found');
  }
  return toWireCart(updated);
}

/**
 * Remove one item from the cart.
 *
 * Removing a nonexistent item id is idempotent — the repository's `$pull`
 * is a no-op on the array and still returns the cart. The service does
 * NOT 404 on this: a client retrying a DELETE after a network blip
 * should get a success, not an error.
 *
 * If the user has no cart at all, we 404 — that IS a meaningful "nothing
 * to operate on" case, distinct from "cart exists but item is already
 * gone."
 */
export async function removeCartItem(
  userId: string,
  itemId: string,
): Promise<Cart> {
  const updated = await repo.removeItem(userId, itemId);
  if (!updated) {
    throw ApiError.notFound('Cart not found');
  }
  return toWireCart(updated);
}

/**
 * Empty the cart's items, keeping the document (and its city lock).
 *
 * Backs `POST /cart/clear`. Returns the emptied cart so the frontend
 * can update its local state without a follow-up GET.
 */
export async function clearCartForUser(userId: string): Promise<Cart> {
  const updated = await repo.clearCart(userId);
  if (!updated) {
    throw ApiError.notFound('Cart not found');
  }
  return toWireCart(updated);
}

// ─────────────────────────────────────────────────────────────────────────────
// Redis note
//
// Cart data is intentionally NOT cached. Carts are user-scoped, change
// frequently, and every read is a single indexed `findOne` on the
// `user_unique` index — well within the budget of the hot path. Adding
// a cache would require invalidating on every mutation (add, update,
// remove, clear) and would have to be scoped per-user, which is exactly
// the shape of cache that goes stale in subtle ways.
//
// We DO benefit from Redis indirectly: `catalogRepo.listActiveCategoriesByIds`
// (called in `toWireCart`) hits the catalog cache layer. So the category
// order lookups that underpin cart grouping are cached, without us
// adding a cache concern to this module.
//
// `tryGetRedisClient` is imported for future use — if we ever add a
// "cart revision" counter or idempotency keys on mutations, they'll go
// through the same client. Currently unused; kept here so the import
// path is obvious when needed.
// ─────────────────────────────────────────────────────────────────────────────

// The unused import is silenced by referencing the function's type. This
// pattern keeps the import resolvable (so it does not get removed by a
// careless "organize imports") while satisfying `noUnusedLocals`.
void tryGetRedisClient;
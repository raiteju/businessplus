/**
 * @businessplus/api — cart service (business logic)
 *
 * Orchestrates the cart module: reads through `cart.repository`, snapshots
 * live Service/Category data into cart items, resolves the presentation
 * projection (`formDisplay`), enforces the city lock, and projects the
 * stored flat item list into the grouped wire shape.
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
 *   3. FORMDISPLAY RESOLUTION — the cart page renders each item as a
 *      compact row with a small set of (label, value-label) pairs
 *      drawn from the service's FormSchema. We resolve those pairs
 *      ONCE at add-time from `(live formSchema, submitted formData)`
 *      and freeze them into the item. See "buildFormDisplay" below.
 *
 *   4. AVAILABILITY CHECK — a service can only be added if it is
 *      currently offered in the cart's city (via ServiceArea). The
 *      catalog repository's `isServiceAvailableInCity` is the source
 *      of truth. A service not offered here → 422, not 404 — the
 *      service exists, just not for this customer.
 *
 *   5. CITY LOCK — a cart's city is set on first add and never changes.
 *      A request that tries to add an item with a different city
 *      receives a 409 Conflict. Silent re-scoping was considered and
 *      rejected (see Cart.model.ts header): mixing cities in one quote
 *      request produces provider matching that makes no sense.
 *
 *   6. GET MATERIALIZES AN EMPTY CART — `getCartForUser` uses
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
 * FORMDISPLAY — WHERE IT'S BUILT AND WHY
 *
 *   `buildFormDisplay(fields, formData)` is a module-private helper
 *   that turns the raw answers a customer submitted into the
 *   presentation-ready entries the cart page renders. It walks the
 *   service's `FormSchema.fields` in order, and for every field the
 *   customer answered:
 *
 *     - For select/radio/checkbox: resolves each value to its
 *       `FormFieldOption.label` and joins multi-select values with
 *       `', '`. Values without a matching option are DROPPED (a
 *       data-integrity symptom — schema drift or a hand-crafted
 *       client — but not a reason to refuse the whole add).
 *
 *     - For text/textarea/number/date: uses the trimmed raw string
 *       verbatim. Free-text has no label mapping — the customer's
 *       own words are the label.
 *
 *   Fields the customer left BLANK are omitted from the output array.
 *   This keeps the cart row compact — the design shows three fixed
 *   value columns, not eight.
 *
 *   The result is written to the item at add-time and re-computed on
 *   any subsequent `formData` patch (see `updateCartItem`). Once
 *   stored, it never changes unless the customer edits their answers —
 *   the schema is only consulted at write time.
 *
 * FORMDISPLAY SOURCE — WHY `extractFormFields` EXISTS
 *
 *   `Service.formSchema` is stored as `Schema.Types.Mixed` on the
 *   Service document (see Service.model.ts — dynamic schemas don't fit
 *   Mongoose's typed subdocument model cleanly). At the type level that
 *   means `LeanService.formSchema` is `unknown` — TypeScript cannot
 *   narrow it without help.
 *
 *   `extractFormFields(serviceLean)` is that help. It performs a
 *   runtime structural check ("does this thing have a `fields` array?")
 *   and returns `readonly FormField[]` — the narrow type
 *   `buildFormDisplay` needs. When the check fails (malformed data,
 *   schema drift), it logs a warning and returns `[]` so the item still
 *   persists with an empty `formDisplay`, and the cart page falls back
 *   to a minimal name-only row.
 *
 * LEGACY ITEMS — WHY THE READ MAPPERS GUARD EVERY FIELD
 *
 *   Cart documents written before the `formDisplay` field existed do
 *   NOT have `formDisplay` on their items. Mongoose's schema
 *   `default: []` applies only to subdocuments created via the
 *   schema — it does NOT retroactively populate documents that are
 *   already in MongoDB.
 *
 *   At the TYPE level, `CartItemSubdoc.formDisplay` is declared as a
 *   non-optional array. At the RUNTIME level, a legacy item's
 *   `formDisplay` is `undefined`. That lie is a real crash: an
 *   unguarded `.map()` on `undefined` throws, the error handler
 *   masks it as a 500, and every cart read fails until the item is
 *   re-added or edited.
 *
 *   Every read mapper in this file therefore treats the storage shape
 *   as a CONTRACT THAT MAY BE VIOLATED, not a fact:
 *
 *     - `toWireFormDisplay(subdocs)` — accepts `undefined` / `null`
 *       and returns `[]`.
 *     - `toWireCartItem` — passes `lean.formDisplay` through the
 *       above guard; also normalizes `attachmentPublicIds` (another
 *       field whose schema `default: []` won't reach legacy items).
 *     - `toWireServiceSnapshot` — already guards `startingPrice`
 *       with a ternary.
 *
 *   The trade: we accept that TypeScript is under-telling us about
 *   the storage shape, and we pay for it with one `Array.isArray`
 *   check per field per item. Cheap, and it eliminates an entire
 *   class of "worked on new data, crashed on legacy data" bugs.
 *
 *   The alternative — a one-time backfill migration that sets
 *   `formDisplay: []` on every legacy item — was considered and
 *   rejected for now. The cart has no production data; a migration
 *   would be dead code the moment it shipped. The defensive read
 *   path is the correct fix at this stage. If the cart ever has
 *   production data that needs a schema migration, this becomes the
 *   first place to revisit.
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
import { assertOwnsMedia } from '../upload/media.service';
import * as repo from './cart.repository';

import type {
  AddToCartInput,
  Cart,
  CartGroup,
  CartItem,
  CartItemFormDisplayEntry,
  CartItemServiceSnapshot,
  FormField,
} from '@businessplus/shared-types';
import type {
  CartItemFormDisplayEntrySubdoc,
  CartItemServiceSnapshotSubdoc,
  CartItemSubdoc,
} from '../../shared/models/Cart.model';
import type { LeanCart, UpdateCartItemPatch } from './cart.repository';

// ─────────────────────────────────────────────────────────────────────────────
// Schema extraction — narrow `Mixed` to a domain type
//
// See "FORMDISPLAY SOURCE — WHY extractFormFields EXISTS" in the file header.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Narrow `serviceLean.formSchema` (typed `unknown` because the storage
 * layer declares it `Mixed`) to a `readonly FormField[]`.
 *
 * Structural runtime check, not a cast with a lie. Three shapes are
 * accepted:
 *
 *   1. `{ fields: FormField[] }` — the current, correct shape.
 *      Returned as-is (the array is frozen at the type level via the
 *      `readonly` return).
 *   2. `{ fields: [] }`           — an empty schema (edge case for
 *      services with no customer-facing questions). Returns `[]`.
 *   3. Anything else              — logs a warning and returns `[]`.
 *
 * Returning `[]` on failure (rather than throwing) is deliberate: a
 * missing schema should not block a customer from adding an item to
 * their cart. The item persists with an empty `formDisplay` and the
 * cart page falls back to a minimal row. The warning is the signal
 * ops needs to fix the underlying data.
 *
 * The `console.warn` here is one of the two documented app-code
 * exceptions to the "no console" rule (§26): an error path that needs
 * a human-visible signal without crashing the request.
 */
function extractFormFields(serviceLean: {
  readonly formSchema?: unknown;
}): readonly FormField[] {
  const schema = serviceLean.formSchema;

  // Shape 1 / 2: an object with a `fields` array.
  if (
    schema !== null &&
    typeof schema === 'object' &&
    'fields' in schema &&
    Array.isArray((schema as { fields: unknown }).fields)
  ) {
    return (schema as { fields: readonly FormField[] }).fields;
  }

  // Shape 3: unrecognised. Log once per request, return empty.
  // eslint-disable-next-line no-console
  console.warn(
    '[cart] Service is missing a valid formSchema. The item will be ' +
      'added with an empty formDisplay. First 200 chars of the offending ' +
      `value: ${JSON.stringify(schema)?.slice(0, 200) ?? 'undefined'}`,
  );
  return [];
}

// ─────────────────────────────────────────────────────────────────────────────
// formDisplay builder
//
// Module-private. Called at add-time and on any `formData` patch. See
// the file header "FORMDISPLAY — WHERE IT'S BUILT AND WHY" for the
// contract this implements.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Resolve the display label for one raw answer value.
 *
 * Returns `null` when the value should be omitted from the display
 * array entirely — either because it's a blank free-text answer, or
 * because a select/radio/checkbox value doesn't match any of the
 * field's declared options (schema drift). Omission is the correct
 * failure mode: the cart page can render around a missing entry, but
 * a broken label would surface a "Value not found" placeholder to
 * the customer.
 *
 * `raw` is normally a `string`, but multi-select fields arrive as
 * arrays. The union is resolved here so `buildFormDisplay` doesn't
 * need to branch on it.
 */
function resolveValueLabel(
  field: FormField,
  raw: string | readonly string[],
): string | null {
  switch (field.type) {
    case 'select':
    case 'radio':
    case 'checkbox': {
      // Multi-select fields (checkbox groups, `<select multiple>`) and
      // single-select fields share the same resolution path — the
      // difference is whether `raw` is an array. Both branches produce
      // an array of matching labels, then join.
      const rawValues = Array.isArray(raw) ? raw : [raw];
      const labels: string[] = [];
      for (const value of rawValues) {
        // Guard against non-string entries in a malformed payload.
        if (typeof value !== 'string') {
          continue;
        }
        const option = field.options.find((o) => o.value === value);
        if (option) {
          labels.push(option.label);
        }
      }
      if (labels.length === 0) {
        return null;
      }
      return labels.join(', ');
    }

    case 'text':
    case 'textarea':
    case 'number':
    case 'date': {
      // Free-text / numeric / date: the customer's own value is the
      // label. Multi-value never applies to these types — anything
      // other than a plain string is a malformed payload, so we drop
      // it rather than stringify something nonsensical.
      if (typeof raw !== 'string') {
        return null;
      }
      const trimmed = raw.trim();
      return trimmed.length > 0 ? trimmed : null;
    }

    default: {
      // Exhaustive guard. When a new `FormField` variant is added, the
      // compiler will not error here (the switch has no return
      // statement), but `field` will be typed `never` and every usage
      // below fails to compile — a signal to extend the switch. This
      // is intentional; see Cart.model.ts "FIELD TYPE ENUM — MANUAL
      // SYNC REQUIRED" for the full extension checklist.
      const _exhaustive: never = field;
      void _exhaustive;
      return null;
    }
  }
}

/**
 * Build the presentation-ready projection of `(fields, formData)`.
 *
 * Walks `fields` in ORDER — the resulting array preserves the same
 * sequence the customer saw on the service detail page. Answered
 * fields become entries; blank fields are omitted.
 *
 * The shape matches `CartItemFormDisplayEntrySubdoc` from
 * `Cart.model.ts` — this is the value that gets stored. The wire
 * shape (`CartItemFormDisplayEntry` in shared-types) is structurally
 * identical; the mapper `toWireFormDisplay` below is a straight copy.
 */
function buildFormDisplay(
  fields: readonly FormField[],
  formData: Record<string, string | readonly string[]>,
): CartItemFormDisplayEntrySubdoc[] {
  const entries: CartItemFormDisplayEntrySubdoc[] = [];

  for (const field of fields) {
    const raw = formData[field.id];
    if (raw === undefined) {
      continue;
    }

    const valueLabel = resolveValueLabel(field, raw);
    if (valueLabel === null) {
      continue;
    }

    entries.push({
      fieldId: field.id,
      fieldType: field.type,
      label: field.label,
      valueLabel,
    });
  }

  return entries;
}

// ─────────────────────────────────────────────────────────────────────────────
// Mappers (storage → wire)
//
// Private. Only this file knows both shapes. If a future module needs
// the wire cart from a different entry point, it goes through the
// exported service functions below, not through these mappers.
//
// Every mapper treats the STORAGE shape as a contract that may be
// violated by legacy documents — see "LEGACY ITEMS" in the file header
// for the crash this specifically prevents.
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

/**
 * Storage subdoc array → wire entry array.
 *
 * Accepts `undefined` / `null` at runtime and returns `[]`. This is
 * NOT a redundant type check — legacy items written before
 * `formDisplay` existed do not have the field on disk, even though
 * the TS interface declares it non-optional. See "LEGACY ITEMS" in
 * the file header for the crash this specific guard prevents.
 */
function toWireFormDisplay(
  subdocs: readonly CartItemFormDisplayEntrySubdoc[] | undefined | null,
): CartItemFormDisplayEntry[] {
  if (!Array.isArray(subdocs)) {
    return [];
  }
  return subdocs.map((entry) => ({
    fieldId: entry.fieldId,
    fieldType: entry.fieldType,
    label: entry.label,
    valueLabel: entry.valueLabel,
  }));
}

/**
 * Storage subdoc → wire cart item.
 *
 * Every array-typed field is normalized through a defensive guard —
 * see "LEGACY ITEMS" in the file header. `attachmentPublicIds` gets
 * the same treatment as `formDisplay` because its schema
 * `default: []` also does not reach pre-existing documents.
 */
function toWireCartItem(lean: CartItemSubdoc): CartItem {
  return {
    id: lean.id,
    service: toWireServiceSnapshot(lean.service),
    formData: lean.formData,
    formDisplay: toWireFormDisplay(lean.formDisplay),
    attachmentPublicIds: Array.isArray(lean.attachmentPublicIds)
      ? lean.attachmentPublicIds
      : [],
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
 *   5. Resolve the formDisplay projection from the live schema and the
 *      submitted answers. See "FORMDISPLAY" in the file header.
 *   6. Persist an atomic `$push` with a repository-generated item id.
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
  // Attachments must come from the customer's own media library.
  await assertOwnsMedia(userId, input.attachmentPublicIds);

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

  // Step 5 — snapshot + formDisplay projection.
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

  const formDisplay = buildFormDisplay(
    extractFormFields(serviceLean),
    input.formData,
  );

  // Step 6 — persist.
  const updated = await repo.addItem(userId, {
    service: snapshot,
    formData: input.formData,
    formDisplay,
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
 * When `patch.formData` is present, the item's `formDisplay` is
 * recomputed against the LIVE service schema before the write — the
 * two must always move together, or the display would describe
 * answers that no longer exist.
 *
 * The service re-fetch is the price of correctness: we don't store the
 * FormSchema on the cart item (the shared-types contract explicitly
 * excludes it — see CartItemServiceSnapshot JSDoc), so any edit needs
 * a fresh read. The catalog repository caches service reads in Redis,
 * so on warm caches this is a no-op network hop.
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
  // Attachments must come from the customer's own media library.
  await assertOwnsMedia(userId, patch.attachmentPublicIds);

  // If the customer is editing their answers, recompute formDisplay
  // against the live schema. Otherwise pass the patch through verbatim
  // — a patch that only updates attachments does not touch the display.
  let effectivePatch: UpdateCartItemPatch = patch;

  if (patch.formData !== undefined) {
    const existing = await repo.findCartByUserId(userId);
    if (!existing) {
      throw ApiError.notFound('Cart item not found');
    }
    const item = existing.items.find((i) => i.id === itemId);
    if (!item) {
      throw ApiError.notFound('Cart item not found');
    }

    const serviceLean = await catalogRepo.findActiveServiceById(
      item.service.serviceId.toString(),
    );
    if (!serviceLean) {
      // The service was deactivated or deleted while the item was in
      // the cart. We cannot resolve the new formDisplay without a
      // schema, and silently dropping the display would corrupt the
      // row. Surface this as an internal error — the customer cannot
      // fix it, but ops can (re-activate the service, or the customer
      // removes the item and re-adds a fresh one).
      throw ApiError.internal('Service unavailable for cart item', {
        code: 'SERVICE_UNAVAILABLE',
        metadata: {
          itemId,
          serviceId: item.service.serviceId.toString(),
        },
      });
    }

    effectivePatch = {
      ...patch,
      formDisplay: buildFormDisplay(
        extractFormFields(serviceLean),
        patch.formData,
      ),
    };
  }

  const updated = await repo.updateItem(userId, itemId, effectivePatch);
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
// (called in `toWireCart`) and `catalogRepo.findActiveServiceById`
// (called in `addItemToCart` and `updateCartItem`) both hit the catalog
// cache layer. So the schema reads that underpin formDisplay resolution
// are cached, without us adding a cache concern to this module.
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
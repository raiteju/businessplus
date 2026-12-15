/**
 * @businessplus/api — cart repository (data access)
 *
 * The ONLY module that imports the `Cart` Mongoose model. Services call
 * these functions; they never touch Mongoose directly. Same discipline
 * as auth/geo/address/catalog repositories: lean returns, explicit
 * ObjectId validation, no throws.
 *
 * ONE CART PER USER (enforced by the unique index on `userId`)
 *
 *   Every function here takes `userId` and treats it as the sole key
 *   into "the user's cart". There is no `cartId` parameter — the model
 *   enforces at most one cart per user, so `userId` is sufficient and
 *   ownership scoping is structural, not a runtime check.
 *
 * ATOMIC ITEM OPERATIONS — NO READ-MODIFY-WRITE
 *
 *   `addItem`, `updateItem`, and `removeItem` use MongoDB's positional
 *   and `$push`/`$pull` operators instead of:
 *     1. reading the cart
 *     2. mutating the items array in JS
 *     3. writing the whole document back
 *
 *   The read-modify-write pattern has a race condition: two concurrent
 *   "add to cart" requests read the same initial state and one overwrites
 *   the other's item. It also has a subtler bug we specifically want to
 *   avoid: replacing the whole `items` array regenerates any subdoc
 *   `_id` — which we've already disabled (see Cart.model.ts) precisely
 *   to keep item ids stable. But even with `_id: false`, a full-array
 *   write would still require the caller to send back every existing
 *   item intact, which is error-prone.
 *
 *   Atomic operators push against the current state. Two parallel adds
 *   both land. Positional updates only touch the matched item. `$pull`
 *   only removes the targeted one.
 *
 * FIND-OR-CREATE IS A SINGLE UPSERT
 *
 *   `findOrCreateCartForUser` uses `findOneAndUpdate` with `upsert: true`
 *   and `$setOnInsert`, so the "which cart?" lookup and the "create if
 *   missing" insert are one round-trip and one atomic operation. Two
 *   parallel "add to cart" requests on a fresh account both result in
 *   exactly one cart — the loser of the race finds the winner's cart
 *   and adds its item to it.
 *
 *   `cityId` is set ONLY on insert. An existing cart's city is never
 *   overwritten — the contract (see Cart.model.ts header) is that the
 *   cart locks to the city of the FIRST add and city-switching is
 *   handled in the service layer, not silently here.
 *
 * FORMDISPLAY — PASSED THROUGH, NOT COMPUTED HERE
 *
 *   `formDisplay` is a presentation-ready projection of
 *   `(live FormSchema, submitted formData)`. It is computed by the
 *   SERVICE layer at write time — this repository treats it as an
 *   opaque array of subdocuments and persists it verbatim.
 *
 *   Why not compute here: the repository has no access to the live
 *   Service document (it only knows the Cart collection), so it cannot
 *   resolve option values to display labels. The service layer already
 *   loads the Service for the snapshot; it resolves formDisplay in the
 *   same pass. See `cart.service.ts` for `buildFormDisplay`.
 *
 *   `AddCartItemPayload.formDisplay` is REQUIRED — every item must
 *   carry its display projection, even if it's the empty array (a
 *   service whose schema has no non-blank answers). Making it required
 *   means the compiler catches any code path that forgets to resolve
 *   it — a silent `[]` default would hide the bug until a customer
 *   saw a cart row with no value labels.
 *
 *   `UpdateCartItemPatch.formDisplay` is OPTIONAL — a patch that only
 *   updates attachments does not change the answers, so it does not
 *   change the display either. The service layer supplies it whenever
 *   `formData` is in the patch.
 *
 * TYPES IMPORT — RUNTIME, NOT TYPE-ONLY
 *
 *   We import `Types` WITHOUT a `type` prefix because this repository
 *   constructs ObjectIds at runtime (`new Types.ObjectId()` for the new
 *   item id, and for the filter values). Type-only imports are erased at
 *   compile time and cannot be used as values — TS1361. Same reason as
 *   Cart.model.ts.
 */

import { Types } from 'mongoose';

import { Cart } from '../../shared/models/Cart.model';

import type {
  CartSchema,
  CartItemServiceSnapshotSubdoc,
  CartItemFormDisplayEntrySubdoc,
} from '../../shared/models/Cart.model';

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export type LeanCart = CartSchema;

/**
 * Payload for adding one item. The caller (service layer) has already
 * built the service snapshot AND resolved the formDisplay projection
 * from the live Service/Category documents; the repository only
 * persists them.
 *
 * `id` and `addedAt` are NOT part of this payload — the repository
 * generates them atomically so two concurrent adds never collide on an
 * item id.
 */
export interface AddCartItemPayload {
  readonly service: CartItemServiceSnapshotSubdoc;
  readonly formData: Record<string, string | readonly string[]>;
  readonly formDisplay: readonly CartItemFormDisplayEntrySubdoc[];
  readonly attachmentPublicIds: readonly string[];
}

/**
 * Patch for an existing item. Mirrors `UpdateCartItemInput` from the
 * shared-types cart contract, plus the server-side `formDisplay`
 * projection the service recomputes whenever `formData` changes.
 *
 * All fields optional; omitted = unchanged. The `service` snapshot and
 * `addedAt` are deliberately NOT updatable — changing the service means
 * removing the item and adding a new one (different FormSchema, no
 * well-defined merge). `addedAt` reflects the original add, not the
 * last edit.
 *
 * `formDisplay` coupling: whenever the service sets `formData` in a
 * patch, it MUST also set `formDisplay` — the two must move together
 * or the display would describe answers that no longer exist. This is
 * enforced at the service layer, not here; the repository treats them
 * as independent fields.
 */
export interface UpdateCartItemPatch {
  readonly formData?: Record<string, string | readonly string[]>;
  readonly formDisplay?: readonly CartItemFormDisplayEntrySubdoc[];
  readonly attachmentPublicIds?: readonly string[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Reads
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch the user's cart, or null if none exists.
 *
 * Backs `GET /cart` on a fresh account — the service layer treats null
 * as "empty cart" and returns an empty shell without creating a
 * document. We do NOT auto-create on read; a GET should not have write
 * side-effects.
 */
export async function findCartByUserId(userId: string): Promise<LeanCart | null> {
  if (!Types.ObjectId.isValid(userId)) {
    return null;
  }
  return Cart.findOne({ userId })
    .lean<LeanCart>()
    .exec();
}

// ─────────────────────────────────────────────────────────────────────────────
// Writes
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Return the user's cart, creating it if it does not yet exist.
 *
 * Single-round-trip upsert. `cityId` is applied ONLY on insert; an
 * existing cart's city is never touched (see file header).
 *
 * Called by the service layer BEFORE any mutation (`addItem`,
 * `updateItem`, etc.) so those functions can assume a cart exists. Also
 * called on `GET /cart` when the service wants to materialize an empty
 * cart for the client to interact with — the caller decides.
 */
export async function findOrCreateCartForUser(
  userId: string,
  cityId: string,
): Promise<LeanCart> {
  if (!Types.ObjectId.isValid(userId)) {
    throw new Error(`findOrCreateCartForUser: invalid userId '${userId}'`);
  }
  if (!Types.ObjectId.isValid(cityId)) {
    throw new Error(`findOrCreateCartForUser: invalid cityId '${cityId}'`);
  }

  const cart = await Cart.findOneAndUpdate(
    { userId: new Types.ObjectId(userId) },
    {
      $setOnInsert: {
        userId: new Types.ObjectId(userId),
        cityId: new Types.ObjectId(cityId),
      },
    },
    {
      returnDocument: 'after',
      upsert: true,
      setDefaultsOnInsert: true,
    },
  )
    .lean<LeanCart>()
    .exec();

  // `upsert: true` + `returnDocument: 'after'` guarantees a document, but the type
  // signature of findOneAndUpdate allows null. The explicit check gives
  // TypeScript the narrowing and turns a truly impossible state into a
  // loud, actionable error rather than a silent `null` propagating.
  if (!cart) {
    throw new Error(
      `findOrCreateCartForUser: upsert returned null for userId '${userId}'`,
    );
  }
  return cart;
}

/**
 * Append one item to the cart.
 *
 * Atomic `$push` — two concurrent adds both land. The generated `id`
 * and `addedAt` are set here (not left to schema defaults), because
 * schema defaults do NOT fire on `$push`-created subdocuments.
 *
 * `formDisplay` is copied (`[...payload.formDisplay]`) so the caller's
 * frozen array is never handed to Mongoose. Same defensive copy the
 * `attachmentPublicIds` field already does.
 *
 * Returns the updated lean cart, or null if the user has no cart.
 * The service layer should call `findOrCreateCartForUser` first to
 * guarantee a cart exists.
 */
export async function addItem(
  userId: string,
  payload: AddCartItemPayload,
): Promise<LeanCart | null> {
  if (!Types.ObjectId.isValid(userId)) {
    return null;
  }

  const itemId = new Types.ObjectId().toString();
  const addedAt = new Date();

  return Cart.findOneAndUpdate(
    { userId: new Types.ObjectId(userId) },
    {
      $push: {
        items: {
          id: itemId,
          service: payload.service,
          formData: payload.formData,
          formDisplay: [...payload.formDisplay],
          attachmentPublicIds: [...payload.attachmentPublicIds],
          addedAt,
        },
      },
    },
    { returnDocument: 'after' },
  )
    .lean<LeanCart>()
    .exec();
}

/**
 * Apply a partial update to one item, scoped to the owning user.
 *
 * Uses the positional `$` operator, matched by the compound filter
 * `{ userId, 'items.id': itemId }`. Returns null if the user has no
 * cart, or if the item id does not exist within that cart — the caller
 * cannot distinguish those cases, which is deliberate (same discipline
 * as address ownership scoping).
 *
 * `formData` and `formDisplay` are independent fields at this layer,
 * but the service layer always sets them together — see
 * `UpdateCartItemPatch` JSDoc.
 *
 * If the patch is empty (all fields undefined), returns the current
 * cart without issuing a write — avoids a useless round-trip and a
 * misleading `updatedAt` bump on the parent.
 */
export async function updateItem(
  userId: string,
  itemId: string,
  patch: UpdateCartItemPatch,
): Promise<LeanCart | null> {
  if (!Types.ObjectId.isValid(userId)) {
    return null;
  }
  if (itemId.length === 0) {
    return null;
  }

  const $set: Record<string, unknown> = {};

  if (patch.formData !== undefined) {
    $set['items.$.formData'] = patch.formData;
  }
  if (patch.formDisplay !== undefined) {
    $set['items.$.formDisplay'] = [...patch.formDisplay];
  }
  if (patch.attachmentPublicIds !== undefined) {
    $set['items.$.attachmentPublicIds'] = [...patch.attachmentPublicIds];
  }

  // No-op patch — return the current cart rather than issuing a write
  // that would bump `updatedAt` for nothing.
  if (Object.keys($set).length === 0) {
    return findCartByUserId(userId);
  }

  return Cart.findOneAndUpdate(
    { userId: new Types.ObjectId(userId), 'items.id': itemId },
    { $set },
    { returnDocument: 'after' },
  )
    .lean<LeanCart>()
    .exec();
}

/**
 * Remove one item from the cart.
 *
 * Atomic `$pull`. Returns the updated cart, or null if the user has no
 * cart. Removing a nonexistent item id is a no-op on the array but still
 * returns the cart — a client calling DELETE twice on the same id
 * should get a 200 with the current state, not a 404.
 */
export async function removeItem(
  userId: string,
  itemId: string,
): Promise<LeanCart | null> {
  if (!Types.ObjectId.isValid(userId)) {
    return null;
  }
  if (itemId.length === 0) {
    return null;
  }

  return Cart.findOneAndUpdate(
    { userId: new Types.ObjectId(userId) },
    { $pull: { items: { id: itemId } } },
    { returnDocument: 'after' },
  )
    .lean<LeanCart>()
    .exec();
}

/**
 * Empty the cart's items array, keeping the cart document itself.
 *
 * Kept as a separate operation from `deleteCart` because the two have
 * different lifecycles:
 *   - `clearCart`  → "Clear my cart" button, or post-submit cleanup.
 *                    The city lock is preserved (the user is still in
 *                    the same session).
 *   - `deleteCart` → abandonment cleanup, or a fresh start after a
 *                    city switch. Removes the whole document, including
 *                    the city lock, so the next add re-locks to the
 *                    then-current city.
 *
 * Returns the emptied cart, or null if no cart existed.
 */
export async function clearCart(userId: string): Promise<LeanCart | null> {
  if (!Types.ObjectId.isValid(userId)) {
    return null;
  }

  return Cart.findOneAndUpdate(
    { userId: new Types.ObjectId(userId) },
    { $set: { items: [] } },
    { returnDocument: 'after' },
  )
    .lean<LeanCart>()
    .exec();
}

/**
 * Delete the entire cart document.
 *
 * Used after a successful quote-request submission (the cart has been
 * snapshot-copied into the QuoteRequest, so the working state is no
 * longer needed) and by the Phase 12 abandonment sweep.
 *
 * Returns `true` if a document was deleted, `false` otherwise. Both
 * are valid outcomes from the caller's perspective — deleting a
 * nonexistent cart is idempotent success, not an error.
 */
export async function deleteCart(userId: string): Promise<boolean> {
  if (!Types.ObjectId.isValid(userId)) {
    return false;
  }
  const result = await Cart.deleteOne({ userId: new Types.ObjectId(userId) }).exec();
  return result.deletedCount === 1;
}
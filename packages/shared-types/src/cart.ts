/**
 * Cart contracts — the customer's working set of services before
 * they're submitted as a quote request.
 *
 * The cart is the bridge between browsing and requesting quotes:
 *
 *   Service Details page  →  Add to Cart  →  Cart (grouped by category)
 *                                            →  Select Location
 *                                            →  Submit Quote Request
 *
 * DESIGN DECISIONS:
 *
 * 1. Cart items carry a *snapshot* of the service, not just its ID.
 *    When rendering the cart, we need the service name, category,
 *    thumbnail, and starting price. Looking these up on every render
 *    would mean N+1 queries. We denormalize the display-relevant
 *    fields into the cart item at add-to-cart time.
 *
 *    Snapshot staleness is acceptable: if the service is renamed
 *    while sitting in someone's cart, they see the old name until
 *    they refresh the cart. When they submit, the API re-reads the
 *    live service and validates current availability.
 *
 * 2. Cart items are grouped by category on the way out.
 *    The mockup shows "Plumbing" and "Cleaning" as visual section
 *    headers, with items nested underneath. The stored shape is flat
 *    (array of items); the grouping is a projection applied by the
 *    `cart.service` before returning. This keeps storage simple and
 *    lets the grouping rules evolve without a data migration.
 *
 * 3. `formData` is deliberately loosely typed.
 *    It's `Record<string, string | readonly string[]>`, not a
 *    discriminated union per service. Two reasons:
 *      a. The cart layer doesn't know which service's schema each
 *         item belongs to — that lives on the Service document.
 *      b. Runtime validation against the correct schema happens at
 *         submit time, when we load the service and check its
 *         `FormSchema` version. The cart accepts what the frontend
 *         sends; the quote-request layer enforces the contract.
 *
 * 4. Attachments are stored as Cloudinary public IDs.
 *    Same reasoning as services and banners — store the identifier,
 *    construct the URL on read. Keeps cart documents small.
 *
 * 5. Carts are authenticated-only in v1.
 *    Guest carts add significant complexity (session IDs, merge-on-
 *    login logic, cross-device sync conflicts) for modest conversion
 *    gains. The customer logs in before adding to cart. If we later
 *    find conversion is meaningfully hurt, we add guest carts as a
 *    Phase 14+ feature.
 *
 * 6. `formDisplay` is a resolved, presentation-ready projection of
 *    `(formSchema, formData)` computed once at add-to-cart time.
 *    See "WHY formDisplay EXISTS" below.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY formDisplay EXISTS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The cart page renders each item as a compact row with a small
 *   set of (label, value) pairs — e.g. "Residence Type: Home /
 *   Residence", "Estimated Budget: 0 - 500 AED", "When: Urgent /
 *   Emergency". The design mockup shows these as three fixed-width
 *   columns between the item name and the Remove button.
 *
 *   Those values come from two sources:
 *
 *     - `formData` carries the RAW answer values: `"urgent"`,
 *       `"2_bedroom"`, `"0_500_aed"`.
 *     - The service's `formSchema.fields[].options` carries the
 *       DISPLAY labels: `"Urgent / Emergency"`, `"2 Bedroom Apartment"`,
 *       `"0 - 500 AED"`.
 *
 *   The raw values are meaningless to a customer. Rendering them
 *   requires joining the two — a schema lookup per field per item.
 *
 *   There are three ways to make that join available to the cart page:
 *
 *     (A) `CartItem.formDisplay` — resolved at add-time, stored on
 *         the item, carried in the wire response. ← CHOSEN
 *
 *     (B) Each item carries its own mini-schema (the FormSchema
 *         subset it needs). Bloat: every item duplicates the schema,
 *         and the whole schema (with every option for every field)
 *         is overkill when the customer answered 3 of the 8 fields.
 *
 *     (C) The cart page N+1 fetches each item's service to get the
 *         live schema. Anti-pattern: cart reads stop being self-
 *         contained, cache coupling to `catalog:service:<slug>` tags
 *         invalidates cart renders on unrelated catalog edits, and
 *         the mobile client (Phase 15) inherits the same N+1 cost.
 *
 *   Option (A) is what the cart's existing snapshot pattern already
 *   commits to — the codebase never re-reads live Service data on
 *   cart renders, and the quote-request submission is where the
 *   current schema is re-validated. This field is the last piece of
 *   that same pattern: resolve what the customer SAW at add time,
 *   freeze it alongside the raw answers.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY formDisplay LIVES ON CartItem, NOT CartItemServiceSnapshot
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The service snapshot describes WHICH SERVICE an item refers to.
 *   It's identical for two items that add the same service with
 *   different answers.
 *
 *   `formDisplay` describes WHAT THE CUSTOMER ANSWERED — it's
 *   derived from `(formSchema, formData)`, and two items for the
 *   same service can have different `formData`. Putting it on the
 *   service snapshot would be wrong the moment that happens.
 *
 *   Example: a customer adds "Deep Cleaning" for two apartments.
 *   Both items share one `service` snapshot (same serviceId, same
 *   categoryName). Their `formData` differs — one has `2_bedroom`,
 *   the other `3_bedroom`. Their `formDisplay` must therefore differ
 *   too.
 *
 *   Correct placement: on `CartItem`, alongside `formData`.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY formDisplay IS COMPUTED SERVER-SIDE, NOT IN THE UI
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The API computes `formDisplay` from `(live Service.formSchema,
 *   customer-submitted formData)` at add-to-cart time. The client
 *   never sends it — `AddToCartInput` has no `formDisplay` field.
 *
 *   Two reasons:
 *
 *     1. TRUST — the client could send a display label that doesn't
 *        correspond to the value it submitted ("urgent" → "Cheap and
 *        fast!"). The cart is a customer-visible preview of what will
 *        go into a quote request. Its labels must be the schema's.
 *
 *     2. CONSISTENCY — two clients (Web today, Mobile in Phase 15)
 *        would otherwise implement the label-resolution logic twice.
 *        Every place that resolves `option.value → option.label`
 *        would be its own source of subtle bugs (case-sensitivity,
 *        ordering of multi-select arrays, blank-value filtering).
 *
 *   Server-side derivation means there is exactly one implementation.
 *
 * ═════════════════════════════════════════════════════════════════════
 * LEGACY ITEMS — MISSING formDisplay
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Cart items created before this field existed have no `formDisplay`
 *   stored. The wire mapper (`cart.service.ts`) defaults them to an
 *   empty array on read so the response shape stays consistent — the
 *   client sees `formDisplay: []` rather than `undefined`.
 *
 *   The cart page falls back to a minimal row (name + Remove) for
 *   those items. This is a dev-only concern: production has no pre-
 *   existing cart data. For a local dev environment, clear-and-re-add
 *   produces items with the field populated.
 */

import type { FormField } from './catalog';
import type { Money } from './currency';

// ─────────────────────────────────────────────────────────────
// Cart item — display projection
// ─────────────────────────────────────────────────────────────

/**
 * A single presentation-ready entry derived from one answered form
 * field. Combines the field's schema label with the value's resolved
 * option label.
 *
 * Example, for a select field with `id: 'whenNeeded'`, `label: 'When
 * do you need it?'`, and options including `{ value: 'urgent', label:
 * 'Urgent / Emergency' }`, when the customer answered `'urgent'`:
 *
 *     {
 *       fieldId: 'whenNeeded',
 *       fieldType: 'select',
 *       label: 'When do you need it?',
 *       valueLabel: 'Urgent / Emergency',
 *     }
 *
 * Entries appear in `CartItem.formDisplay` in the ORDER the fields
 * appear in the service's `formSchema.fields`. The order is stable
 * and matches the service detail page's form layout — the customer
 * sees their answers in the same sequence they filled them in.
 *
 * Fields the customer left BLANK are omitted from the array entirely
 * (see cart.service.ts's builder). This keeps the row compact and
 * avoids rendering empty (label, "") pairs.
 *
 * The `fieldType` discriminant lets the cart page style different
 * field kinds differently without re-consulting the schema:
 *
 *     - 'textarea' entries are typically long free text and might be
 *       truncated or rendered as a second line under the item name.
 *     - 'select' / 'radio' / 'checkbox' entries are short labels and
 *       fit in fixed-width columns.
 *     - 'date' entries are ISO strings but the `valueLabel` carries
 *       the formatted date the customer saw.
 *
 * TypeScript note: `fieldType` is typed as `FormField['type']` (the
 * union of every literal type in the catalog field union) rather than
 * a hardcoded string union. When a new field type is added to
 * `FormField`, this type widens automatically and every `switch
 * (entry.fieldType)` in the cart page must be extended to compile —
 * the same exhaustiveness guarantee the schema itself provides.
 */
export interface CartItemFormDisplayEntry {
  /**
   * The originating field's `id` from the service's `FormSchema`.
   * Matches the key in `CartItem.formData`. Consumers rarely need
   * this today (the display entry is self-describing), but it's kept
   * for two reasons: it makes debugging the wire response trivial,
   * and a future "edit this answer" affordance can use it to scroll
   * the customer to the right form field.
   */
  readonly fieldId: string;

  /**
   * The field's type. See the interface JSDoc above for how the cart
   * page uses this to style entries differently.
   */
  readonly fieldType: FormField['type'];

  /**
   * The field's label from the schema — e.g. "Residence Type",
   * "When do you need it?". This is what the customer saw above the
   * input on the service detail page.
   *
   * The cart page MAY render this alongside `valueLabel` (e.g. as a
   * `title` tooltip), or ignore it if the design uses fixed-width
   * columns with no room for the label. It's provided unconditionally
   * because the cost is a few bytes and the alternative — a second
   * schema lookup on the client — is the anti-pattern this field
   * exists to avoid.
   */
  readonly label: string;

  /**
   * The customer-facing value label. For select/radio/checkbox fields
   * this is the matched `FormFieldOption.label`; for free-text fields
   * it's the value verbatim; for date fields it's the ISO string
   * reformatted to the visitor's locale at add time.
   *
   * Multi-select fields (checkbox groups, `<select multiple>`) have
   * their labels joined with `', '` — `["one", "two"]` becomes
   * `"One, Two"`. Arrays are collapsed to a single string so the wire
   * shape is uniform regardless of field type; the cart row never
   * needs to render multiple values side by side.
   *
   * Never empty. A field whose value resolves to an empty label is
   * omitted from the display array — see the interface JSDoc.
   */
  readonly valueLabel: string;
}

// ─────────────────────────────────────────────────────────────
// Cart item
// ─────────────────────────────────────────────────────────────

/**
 * A denormalized snapshot of the service attached to a cart item.
 *
 * Only the fields needed to render the cart UI are included. Notably
 * absent: `formSchema`, `description`, `mediaPublicIds` (full gallery).
 * Those are fetched on demand when the customer re-opens the service
 * to edit their answers.
 */
export interface CartItemServiceSnapshot {
  readonly serviceId: string;
  readonly serviceName: string;
  readonly serviceSlug: string;
  readonly categoryId: string;
  readonly categoryName: string;
  readonly categorySlug: string;

  /**
   * Cloudinary public ID for the service's thumbnail image. The frontend
   * constructs the full URL via the media service. Null if the service
   * has no images yet.
   */
  readonly thumbnailPublicId: string | null;

  /**
   * Snapshot of the service's "starting from" price, if any. Purely
   * informational — it's what the customer saw when they added the
   * item, not what they'll actually pay. Real prices come from provider
   * quotations after submission.
   */
  readonly startingPrice: Money | null;
}

/**
 * A single line item in the cart.
 *
 * One cart item = one service the customer wants quotes for.
 * The customer can add the same service multiple times (e.g., cleaning
 * for two different apartments), in which case there are two cart
 * items with the same `service.serviceId` but different `id` values
 * and different `formData`.
 */
export interface CartItem {
  /**
   * Unique identifier for this line item. Distinct from `service.serviceId`
   * — a customer can have two cart items for the same service.
   *
   * Generated server-side as an ObjectId string when the item is added.
   * Used as the target for update and remove operations.
   */
  readonly id: string;

  /**
   * The service this cart item refers to, denormalized for rendering.
   */
  readonly service: CartItemServiceSnapshot;

  /**
   * The customer's answers to the service's form fields.
   *
   * Keys are `FormField.id` values from the service's `FormSchema`.
   * Values are strings for single-value fields and arrays of strings
   * for multi-select fields (checkbox groups, multi-select dropdowns).
   *
   * Stored as-is at add-to-cart time. Validated against the current
   * `FormSchema` at quote-request submission time. If a schema changed
   * between add and submit, the customer is asked to review the
   * affected fields before proceeding.
   *
   * Example:
   * ```json
   * {
   *   "serviceType": "deep_clean",
   *   "residenceType": "2_bedroom",
   *   "whenNeeded": "urgent",
   *   "estimatedBudget": "500_1000_aed",
   *   "details": "Kitchen and two bathrooms, please bring supplies."
   * }
   * ```
   */
  readonly formData: Readonly<Record<string, string | readonly string[]>>;

  /**
   * Presentation-ready projection of `(formSchema, formData)` — one
   * entry per non-blank answered field, in schema order.
   *
   * Computed server-side at add-to-cart time and frozen into the cart
   * document. This is what the cart page renders as the row's compact
   * value badges (e.g. "Home / Residence", "0 - 500 AED", "Urgent /
   * Emergency").
   *
   * Empty array when either (a) the customer answered no fields, or
   * (b) the item was created before this field existed (see the file
   * header "LEGACY ITEMS"). The cart page falls back to a minimal
   * name-only row in case (b).
   *
   * See `CartItemFormDisplayEntry` for the entry shape and the file
   * header's "WHY formDisplay EXISTS" section for why this is a
   * frozen projection rather than a live schema lookup.
   */
  readonly formDisplay: readonly CartItemFormDisplayEntry[];

  /**
   * Cloudinary public IDs for any files the customer attached.
   *
   * Files are uploaded to Cloudinary directly by the client (using a
   * signed upload request from our API), and only the resulting public
   * IDs are sent here. This keeps cart documents small and avoids
   * streaming binary data through our server.
   */
  readonly attachmentPublicIds: readonly string[];

  /**
   * When the item was added. Used for stable sort order in the cart
   * (oldest first) and for the "added X minutes ago" hint in the UI.
   */
  readonly addedAt: string;
}

// ─────────────────────────────────────────────────────────────
// Cart groups (projected view)
// ─────────────────────────────────────────────────────────────

/**
 * A group of cart items belonging to the same category.
 *
 * This is a *projection*, not a stored shape. The cart is stored as a
 * flat list of items; when returning it to the client, the service
 * layer groups items by category and orders the groups by the
 * category's `order` field.
 *
 * The mockup renders categories as visual section headers
 * ("Plumbing", "Cleaning") with items listed underneath. That's
 * exactly this shape.
 */
export interface CartGroup {
  readonly categoryId: string;
  readonly categoryName: string;
  readonly categorySlug: string;

  /**
   * Items in this category, in the order they were added.
   */
  readonly items: readonly CartItem[];
}

// ─────────────────────────────────────────────────────────────
// Cart
// ─────────────────────────────────────────────────────────────

/**
 * The complete cart for a user.
 *
 * Exactly one cart exists per user. It's created lazily the first
 * time the user adds an item and persists until quote-request
 * submission clears it. Deleted automatically if empty for 30 days
 * (swept by a background job — Phase 12).
 *
 * A cart is city-scoped: the `cityId` is set from the user's resolved
 * geo context at the moment of first add. If the user switches cities
 * mid-session, they're prompted with two options: (a) clear the cart
 * and start fresh in the new city, or (b) keep the current cart and
 * submit in the original city. We chose this over silently re-scoping
 * because mixing cities in one quote request produces confusing
 * provider assignments.
 */
export interface Cart {
  readonly id: string;
  readonly userId: string;

  /**
   * The city all items in this cart belong to. Set from the user's
   * geo context when the first item is added.
   */
  readonly cityId: string;

  /**
   * Items grouped by category, ordered by category `order`. This is
   * the shape the frontend consumes directly — no client-side grouping
   * needed.
   */
  readonly groups: readonly CartGroup[];

  /**
   * Total number of items across all groups.
   *
   * Redundant with `sum(groups[].items.length)` but included so the
   * header cart badge can render without iterating. When a cart has
   * 30+ items across 8 categories, that sum starts to matter on
   * mobile.
   */
  readonly totalItemCount: number;

  readonly createdAt: string;
  readonly updatedAt: string;
}

// ─────────────────────────────────────────────────────────────
// Input DTOs
// ─────────────────────────────────────────────────────────────

/**
 * Request body for `POST /cart/items`.
 *
 * Note: this DTO does NOT include a `categoryId` — the server derives
 * it from the referenced service. It also does NOT include `cityId` —
 * the server reads it from the request's `GeoContext`. Trusting the
 * client for either would invite inconsistency.
 *
 * It also does NOT include `formDisplay` — the server computes it
 * from the live `FormSchema` and the submitted `formData`. See the
 * file header "WHY formDisplay IS COMPUTED SERVER-SIDE".
 */
export interface AddToCartInput {
  readonly serviceId: string;
  readonly formData: Record<string, string | readonly string[]>;
  readonly attachmentPublicIds?: readonly string[];
}

/**
 * Request body for `PATCH /cart/items/:itemId`.
 *
 * Used when the customer edits their answers from the cart page.
 * Partial update — omitted fields retain their current values.
 *
 * The `serviceId` is not updatable. Changing the service means
 * removing the item and adding a new one — the form schemas are
 * different, and merging answers across schemas doesn't have a
 * well-defined behavior.
 *
 * When `formData` is present in the patch, the server recomputes
 * `formDisplay` from the item's service schema. The client never
 * sends `formDisplay` — same trust and consistency argument as
 * `AddToCartInput`.
 */
export interface UpdateCartItemInput {
  readonly formData?: Record<string, string | readonly string[]>;
  readonly attachmentPublicIds?: readonly string[];
}

/**
 * Request body for `POST /cart/clear`.
 *
 * Explicit user action ("Clear cart" button). No fields — the
 * request itself is the instruction.
 */
export type ClearCartInput = Record<string, never>;
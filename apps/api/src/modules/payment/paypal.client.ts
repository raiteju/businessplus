/**
 * @businessplus/api — PayPal REST client (thin typed wrapper)
 *
 * The single place that talks to PayPal over HTTP. Every outbound
 * call from the payment service goes through this module. The client
 * has NO business logic — it makes requests, parses responses,
 * translates errors, and returns typed results.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY NO OFFICIAL SDK
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The PayPal Business SDK for Node pulls in ~50 transitive
 *   dependencies for typed wrappers around six endpoints. Node 20
 *   ships native `fetch` and `AbortSignal.timeout`. The total surface
 *   we need is:
 *
 *     - OAuth2 client_credentials grant       → 1 endpoint
 *     - Orders create / get / capture         → 3 endpoints
 *     - Subscriptions create / get            → 2 endpoints
 *     - Webhook signature verification        → 1 endpoint
 *
 *   Seven endpoints, all JSON over HTTPS. Writing them directly keeps
 *   the dependency graph flat and makes the retry / error-translation
 *   behavior visible instead of hidden inside SDK internals.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY RUNTIME GUARDS ON OPTIONAL ENV VARS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `env.ts` declares `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, and
 *   `PAYPAL_WEBHOOK_ID` as OPTIONAL. That is deliberate: a deployment
 *   with the payment feature disabled must still cold-start cleanly.
 *   The API and worker boot in a "no PayPal" mode that works fine
 *   until someone calls a payment endpoint.
 *
 *   The client asserts the vars at call-time. A deployment that never
 *   calls PayPal is never affected. A deployment that does call PayPal
 *   but forgot the creds fails with a clear `PaypalConfigError` at the
 *   first call — not at boot — so a partial deploy (e.g. forgot to set
 *   creds on a new environment) fails only the payments feature, not
 *   the entire API.
 *
 * ═════════════════════════════════════════════════════════════════════
 * TOKEN CACHE — WHY 8 HOURS, WHY RETRY ON 401
 * ═════════════════════════════════════════════════════════════════════
 *
 *   PayPal access tokens are valid for ~9 hours (32,400 seconds). We
 *   cache for 8 hours to leave a safety margin. The cache is
 *   IN-MEMORY, per process:
 *
 *     - No Redis. Each API instance having its own token is fine —
 *       PayPal allows multiple live tokens per client.
 *     - No cross-process coordination. On a Vercel cold start, the
 *       cache is empty and the first call fetches a token; subsequent
 *       calls on the same instance reuse it.
 *
 *   A token can be revoked mid-flight (rare but real — a PayPal-side
 *   security action, a client_secret rotation). The client handles
 *   this by catching `401 Unauthorized` on any authenticated call,
 *   clearing the cache, and retrying ONCE. If the retry also 401s,
 *   the error propagates — a persistent 401 means a config problem
 *   the operator must fix, not a transient token blip.
 *
 *   The retry is scoped to 401 ONLY. Other errors (400 validation,
 *   404 missing resource, 422 unprocessable) propagate untouched —
 *   those are business responses, not token problems.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ERROR TRANSLATION — `PaypalApiError` VS `PaypalConfigError`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Two distinct error classes, both exported:
 *
 *     - `PaypalConfigError` — thrown when a required env var is
 *       missing, or a call is otherwise impossible to make. The caller
 *       (payment service) surfaces this as a 500 to the client, since
 *       it is a server misconfiguration the operator must fix.
 *
 *     - `PaypalApiError` — thrown when PayPal returns a non-2xx
 *       response. Carries `httpStatus`, `paypalErrorName` (e.g.
 *       `INSTRUMENT_DECLINED`, `PAYER_ACTION_REQUIRED`), `message`,
 *       and the raw response body. The service discriminates on
 *       `paypalErrorName` to decide user-facing messaging.
 *
 *   These are NOT `ApiError` instances. The API's `errorHandler`
 *   middleware does not know PayPal semantics; the payment service
 *   translates `PaypalApiError` into the appropriate `ApiError`
 *   (typically 502 `badGateway` or 422 `unprocessableEntity`).
 *
 * ═════════════════════════════════════════════════════════════════════
 * TIMEOUTS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Every call uses `AbortSignal.timeout(30_000)`. A hung PayPal
 *   endpoint must not hold an API worker open — Vercel Functions cap
 *   at 10 seconds on the Hobby tier, so a hung call would consume the
 *   entire budget. 30s is PayPal's own recommended timeout; well
 *   under the worker's budget even if we miss the 10s Vercel cap.
 *
 * ═════════════════════════════════════════════════════════════════════
 * IDEMPOTENCY HEADERS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   PayPal supports the `PayPal-Request-Id` header for idempotent
 *   mutations (create order, capture, refund). When the caller passes
 *   a `requestId` argument, the client forwards it. When they do not,
 *   no header is sent — the mutation is not idempotent at the PayPal
 *   layer, and a double-submit produces two resources. The payment
 *   service ALWAYS passes an idempotency key derived from the Order
 *   (see `payment.service.ts`); the client makes it optional only
 *   because some read-only calls have no meaningful key.
 *
 * ESM import note:
 *   Node 20 provides `fetch` and `AbortSignal` as globals. No import
 *   is needed for either.
 */

import { env } from '../../config/env';

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

/**
 * PayPal REST API base URLs per environment. `env.PAYPAL_MODE` selects
 * the correct pair. There is no shared "test" endpoint — sandbox and
 * live are entirely separate universes on PayPal's side.
 */
const PAYPAL_BASE_URLS = {
  sandbox: 'https://api-m.sandbox.paypal.com',
  live: 'https://api-m.paypal.com',
} as const;

/**
 * Cache TTL for the OAuth2 access token. PayPal tokens live ~9 hours
 * (32,400s); we cache for 8 hours to leave a safety margin for clock
 * skew and PayPal-side TTL variance.
 */
const TOKEN_CACHE_TTL_MS = 8 * 60 * 60 * 1000;

/**
 * Per-request timeout. Matches PayPal's own recommended ceiling. See
 * "TIMEOUTS" in the file header.
 */
const REQUEST_TIMEOUT_MS = 30_000;

// ─────────────────────────────────────────────────────────────────────────────
// Error classes
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Thrown when a required PayPal env var is missing, or the client
 * cannot even attempt the call. Signals a SERVER MISCONFIGURATION —
 * the operator must fix it, not the caller.
 */
export class PaypalConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PaypalConfigError';
  }
}

/**
 * Thrown when PayPal returns a non-2xx response. Carries structured
 * information so the payment service can discriminate on
 * `paypalErrorName` (e.g. `INSTRUMENT_DECLINED`) and choose
 * user-facing messaging.
 *
 * `rawBody` is the full parsed response — callers may persist it on
 * `PaymentTransaction.providerPayload` for the audit trail.
 */
export class PaypalApiError extends Error {
  public readonly httpStatus: number;
  public readonly paypalErrorName: string;
  public readonly rawBody: Record<string, unknown>;

  constructor(
    httpStatus: number,
    paypalErrorName: string,
    message: string,
    rawBody: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'PaypalApiError';
    this.httpStatus = httpStatus;
    this.paypalErrorName = paypalErrorName;
    this.rawBody = rawBody;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Public types — inputs and outputs
// ─────────────────────────────────────────────────────────────────────────────

/**
 * One line item in a PayPal order. Matches PayPal's `purchase_units[].items[]`
 * shape (name, quantity, unit_amount).
 */
export interface PaypalOrderItemInput {
  readonly name: string;
  readonly quantity: number;
  /** Amount in MINOR units (cents/fils). Converted to PayPal's decimal string internally. */
  readonly unitAmountMinor: number;
  readonly currency: string;
  readonly description?: string;
}

/**
 * Input for `createOrder`. Amounts are in MINOR units; the client
 * converts to PayPal's decimal format before sending.
 */
export interface CreatePaypalOrderInput {
  readonly intent?: 'CAPTURE' | 'AUTHORIZE';
  readonly items: readonly PaypalOrderItemInput[];
  readonly currency: string;
  readonly referenceId: string;
  readonly returnUrl: string;
  readonly cancelUrl: string;
  readonly requestId?: string;
}

/**
 * The subset of PayPal's order response we actually consume. PayPal
 * returns a much larger object; the rest is preserved via
 * `rawResponse` for the caller to store if desired.
 */
export interface PaypalOrderResult {
  readonly id: string;
  readonly status: string;
  readonly approvalUrl: string | null;
  readonly rawResponse: Record<string, unknown>;
}

export interface CapturePaypalOrderInput {
  readonly orderId: string;
  readonly requestId?: string;
}

export interface PaypalCaptureResult {
  readonly id: string;
  readonly status: string;
  readonly captureId: string | null;
  readonly rawResponse: Record<string, unknown>;
}

export interface CreatePaypalSubscriptionInput {
  readonly planId: string;
  readonly subscriberEmail?: string;
  readonly returnUrl: string;
  readonly cancelUrl: string;
  readonly requestId?: string;
}

export interface PaypalSubscriptionResult {
  readonly id: string;
  readonly status: string;
  readonly approvalUrl: string | null;
  readonly rawResponse: Record<string, unknown>;
}

/**
 * Input for webhook signature verification. The `transmission*` fields
 * come from the HTTP headers PayPal sends with every webhook delivery
 * (`paypal-transmission-id`, `paypal-transmission-time`,
 * `paypal-transmission-sig`, `paypal-cert-url`, `paypal-auth-algo`).
 */
export interface VerifyWebhookSignatureInput {
  readonly transmissionId: string;
  readonly transmissionTime: string;
  readonly transmissionSig: string;
  readonly certUrl: string;
  readonly authAlgo: string;
  readonly webhookId: string;
  readonly webhookEvent: Record<string, unknown>;
}

// ─────────────────────────────────────────────────────────────────────────────
// Token cache
// ─────────────────────────────────────────────────────────────────────────────

interface CachedToken {
  readonly accessToken: string;
  readonly expiresAt: number;
}

/**
 * In-memory token cache. See "TOKEN CACHE" in the file header for why
 * this is not Redis-backed.
 */
let cachedToken: CachedToken | null = null;

/**
 * Clear the cached access token. Called on 401 to force a fresh fetch
 * on the retry attempt.
 */
function invalidateToken(): void {
  cachedToken = null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Internal helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Assert that the PayPal client credentials are configured. Throws
 * `PaypalConfigError` with a clear message when they are not — the
 * service surfaces this as a 500 because it is a server-side
 * misconfiguration.
 */
function requireCredentials(): { clientId: string; clientSecret: string } {
  const clientId = env.PAYPAL_CLIENT_ID;
  const clientSecret = env.PAYPAL_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    throw new PaypalConfigError(
      'PayPal is not configured. Set PAYPAL_CLIENT_ID and ' +
        'PAYPAL_CLIENT_SECRET in the environment.',
    );
  }

  return { clientId, clientSecret };
}

/**
 * Resolve the correct base URL for the current mode.
 */
function getBaseUrl(): string {
  return PAYPAL_BASE_URLS[env.PAYPAL_MODE];
}

/**
 * Fetch (or return the cached) OAuth2 access token via the
 * client_credentials grant.
 *
 * The token endpoint uses HTTP Basic auth (`client_id:client_secret`
 * base64-encoded), NOT a bearer token — that is the only PayPal
 * endpoint authenticated this way.
 */
async function getAccessToken(): Promise<string> {
  // Cache hit + not expired → return.
  if (cachedToken !== null && cachedToken.expiresAt > Date.now()) {
    return cachedToken.accessToken;
  }

  const { clientId, clientSecret } = requireCredentials();
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');

  const response = await fetch(`${getBaseUrl()}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basic}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: 'grant_type=client_credentials',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  const body = (await response.json()) as Record<string, unknown>;

  if (!response.ok) {
    throw new PaypalApiError(
      response.status,
      typeof body.error === 'string' ? body.error : 'OAUTH_FAILED',
      `PayPal OAuth token request failed (HTTP ${response.status}).`,
      body,
    );
  }

  const accessToken = body.access_token;
  if (typeof accessToken !== 'string' || accessToken.length === 0) {
    throw new PaypalApiError(
      response.status,
      'MALFORMED_TOKEN_RESPONSE',
      'PayPal returned a token response without an access_token.',
      body,
    );
  }

  cachedToken = {
    accessToken,
    expiresAt: Date.now() + TOKEN_CACHE_TTL_MS,
  };

  return accessToken;
}

interface PaypalFetchOptions {
  readonly method: 'GET' | 'POST' | 'PATCH';
  readonly path: string;
  readonly body?: unknown;
  readonly requestId?: string;
}

/**
 * Internal fetch wrapper. Adds the bearer token, JSON headers, and
 * the idempotency header when a request ID is provided. Translates
 * non-2xx responses into `PaypalApiError`.
 *
 * Retry policy: on `401 Unauthorized`, invalidate the token cache and
 * retry ONCE. A second 401 propagates — persistent auth failures are
 * config problems, not transient blips. See "TOKEN CACHE" in the
 * header.
 */
async function paypalFetch(
  options: PaypalFetchOptions,
): Promise<Record<string, unknown>> {
  const makeRequest = async (): Promise<Response> => {
    const token = await getAccessToken();

    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (options.requestId !== undefined && options.requestId.length > 0) {
      headers['PayPal-Request-Id'] = options.requestId;
    }

    return fetch(`${getBaseUrl()}${options.path}`, {
      method: options.method,
      headers,
      ...(options.body !== undefined
        ? { body: JSON.stringify(options.body) }
        : {}),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  };

  let response = await makeRequest();

  // Single retry on 401 — the token may have been revoked mid-flight.
  if (response.status === 401) {
    invalidateToken();
    response = await makeRequest();
  }

  // 204 No Content — some PayPal endpoints return empty bodies on
  // success. Normalize to an empty object so callers can always
  // read fields without null-checking.
  if (response.status === 204) {
    return {};
  }

  const rawText = await response.text();
  let parsed: Record<string, unknown>;
  try {
    parsed = rawText.length > 0
      ? (JSON.parse(rawText) as Record<string, unknown>)
      : {};
  } catch {
    // Non-JSON body (rare, but PayPal's edge cases include HTML error
    // pages from their load balancer). Wrap the raw text so the error
    // is still diagnosable.
    parsed = { _rawResponseText: rawText };
  }

  if (!response.ok) {
    const errorName =
      typeof parsed.name === 'string' ? parsed.name : 'PAYPAL_ERROR';
    const errorMessage =
      typeof parsed.message === 'string'
        ? parsed.message
        : `PayPal API error (HTTP ${response.status}).`;

    throw new PaypalApiError(response.status, errorName, errorMessage, parsed);
  }

  return parsed;
}

/**
 * Convert an integer-minor-units amount to PayPal's decimal string
 * format (e.g. 25000 → "250.00").
 *
 * WHY WE STORE MINOR UNITS BUT SEND DECIMAL STRINGS
 *
 *   The platform's internal money convention is integer minor units
 *   (see `money.schema.ts`). PayPal's REST API expects a decimal
 *   string with two fractional digits. The conversion is done HERE
 *   once, at the boundary — never at the call site — so no caller
 *   has to remember the rule.
 *
 *   Two decimal digits are correct for every currency the platform
 *   supports (AED, USD, NPR all use 100 minor units per major). If a
 *   zero-decimal currency (JPY) or a three-decimal currency (KWD) is
 *   ever added, this function becomes the single place to branch.
 */
function minorToDecimalString(amountMinor: number): string {
  if (!Number.isInteger(amountMinor) || amountMinor < 0) {
    throw new PaypalConfigError(
      `minorToDecimalString: amountMinor must be a non-negative integer, got ${amountMinor}.`,
    );
  }
  const major = Math.floor(amountMinor / 100);
  const minor = amountMinor % 100;
  return `${major}.${minor.toString().padStart(2, '0')}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API — Orders
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Create a PayPal order. Returns the order ID and the approval URL
 * the customer must be redirected to.
 *
 * `intent: 'CAPTURE'` is the default — we capture immediately on
 * approval. `intent: 'AUTHORIZE'` is supported for a future flow
 * where we authorize now and capture on fulfillment.
 */
export async function createOrder(
  input: CreatePaypalOrderInput,
): Promise<PaypalOrderResult> {
  requireCredentials();

  if (input.items.length === 0) {
    throw new PaypalConfigError('createOrder: at least one item is required.');
  }

  const items = input.items.map((item) => ({
    name: item.name,
    description: item.description ?? item.name,
    quantity: String(item.quantity),
    unit_amount: {
      currency_code: input.currency,
      value: minorToDecimalString(item.unitAmountMinor),
    },
  }));

  const totalMinor = input.items.reduce(
    (sum, item) => sum + item.unitAmountMinor * item.quantity,
    0,
  );

  const body = {
    intent: input.intent ?? 'CAPTURE',
    purchase_units: [
      {
        reference_id: input.referenceId,
        items,
        amount: {
          currency_code: input.currency,
          value: minorToDecimalString(totalMinor),
          breakdown: {
            item_total: {
              currency_code: input.currency,
              value: minorToDecimalString(totalMinor),
            },
          },
        },
      },
    ],
    application_context: {
      return_url: input.returnUrl,
      cancel_url: input.cancelUrl,
      user_action: 'PAY_NOW',
      shipping_preference: 'NO_SHIPPING',
    },
  };

  const response = await paypalFetch({
    method: 'POST',
    path: '/v2/checkout/orders',
    body,
    ...(input.requestId !== undefined ? { requestId: input.requestId } : {}),
  });

  const id = response.id;
  const status = response.status;
  if (typeof id !== 'string' || typeof status !== 'string') {
    throw new PaypalApiError(
      200,
      'MALFORMED_ORDER_RESPONSE',
      'PayPal returned an order response without id or status.',
      response,
    );
  }

  return {
    id,
    status,
    approvalUrl: extractApprovalUrl(response),
    rawResponse: response,
  };
}

/**
 * Capture a previously-created PayPal order. Called after the customer
 * approves the order on PayPal's site.
 *
 * PayPal may return `status: 'COMPLETED'` (success), `PENDING` (async
 * review), or various failure statuses. The service interprets the
 * status; this client does not.
 */
export async function captureOrder(
  input: CapturePaypalOrderInput,
): Promise<PaypalCaptureResult> {
  requireCredentials();

  const response = await paypalFetch({
    method: 'POST',
    path: `/v2/checkout/orders/${encodeURIComponent(input.orderId)}/capture`,
    body: {},
    ...(input.requestId !== undefined ? { requestId: input.requestId } : {}),
  });

  const id = response.id;
  const status = response.status;
  if (typeof id !== 'string' || typeof status !== 'string') {
    throw new PaypalApiError(
      200,
      'MALFORMED_CAPTURE_RESPONSE',
      'PayPal returned a capture response without id or status.',
      response,
    );
  }

  return {
    id,
    status,
    captureId: extractCaptureId(response),
    rawResponse: response,
  };
}

/**
 * Read a PayPal order by ID. Used for reconciliation ("the customer
 * says they paid but we have no record") and for the return_url flow
 * where we want to verify status before showing the success page.
 */
export async function getOrder(
  orderId: string,
): Promise<PaypalOrderResult> {
  requireCredentials();

  const response = await paypalFetch({
    method: 'GET',
    path: `/v2/checkout/orders/${encodeURIComponent(orderId)}`,
  });

  const id = response.id;
  const status = response.status;
  if (typeof id !== 'string' || typeof status !== 'string') {
    throw new PaypalApiError(
      200,
      'MALFORMED_ORDER_RESPONSE',
      'PayPal returned an order response without id or status.',
      response,
    );
  }

  return {
    id,
    status,
    approvalUrl: extractApprovalUrl(response),
    rawResponse: response,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API — Subscriptions
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Create a PayPal subscription. Requires a pre-created PayPal billing
 * plan (`planId`), which must be provisioned separately in the PayPal
 * dashboard or via their Plans API. Plan provisioning is a one-time
 * setup step, not part of the runtime flow.
 *
 * The returned `approvalUrl` is where the provider is redirected to
 * approve the recurring billing mandate.
 */
export async function createSubscription(
  input: CreatePaypalSubscriptionInput,
): Promise<PaypalSubscriptionResult> {
  requireCredentials();

  const body = {
    plan_id: input.planId,
    application_context: {
      return_url: input.returnUrl,
      cancel_url: input.cancelUrl,
      user_action: 'SUBSCRIBE_NOW',
      shipping_preference: 'NO_SHIPPING',
    },
    ...(input.subscriberEmail !== undefined
      ? { subscriber: { email_address: input.subscriberEmail } }
      : {}),
  };

  const response = await paypalFetch({
    method: 'POST',
    path: '/v1/billing/subscriptions',
    body,
    ...(input.requestId !== undefined ? { requestId: input.requestId } : {}),
  });

  const id = response.id;
  const status = response.status;
  if (typeof id !== 'string' || typeof status !== 'string') {
    throw new PaypalApiError(
      200,
      'MALFORMED_SUBSCRIPTION_RESPONSE',
      'PayPal returned a subscription response without id or status.',
      response,
    );
  }

  return {
    id,
    status,
    approvalUrl: extractApprovalUrl(response),
    rawResponse: response,
  };
}

/**
 * Read a PayPal subscription by ID. Used by the webhook handler to
 * reconcile state when an event arrives, and by the return_url flow
 * to verify before showing success.
 */
export async function getSubscription(
  subscriptionId: string,
): Promise<PaypalSubscriptionResult> {
  requireCredentials();

  const response = await paypalFetch({
    method: 'GET',
    path: `/v1/billing/subscriptions/${encodeURIComponent(subscriptionId)}`,
  });

  const id = response.id;
  const status = response.status;
  if (typeof id !== 'string' || typeof status !== 'string') {
    throw new PaypalApiError(
      200,
      'MALFORMED_SUBSCRIPTION_RESPONSE',
      'PayPal returned a subscription response without id or status.',
      response,
    );
  }

  return {
    id,
    status,
    approvalUrl: null, // GET responses do not include approval links.
    rawResponse: response,
  };
}

/**
 * Input for switching an existing subscription to another plan.
 */
export interface RevisePaypalSubscriptionInput {
  readonly subscriptionId: string;
  readonly planId: string;
  readonly returnUrl: string;
  readonly cancelUrl: string;
}

/**
 * Switch a subscription to another plan (upgrade or downgrade).
 *
 * PayPal bills the new price from the NEXT billing cycle -- there is
 * no automatic proration. For PayPal-wallet subscribers the change
 * only takes effect after the subscriber re-consents at the returned
 * `approvalUrl`; if they never do, billing continues on the old plan.
 * `approvalUrl` is null when no consent is needed (card subscribers).
 */
export async function reviseSubscription(
  input: RevisePaypalSubscriptionInput,
): Promise<{ approvalUrl: string | null; rawResponse: Record<string, unknown> }> {
  requireCredentials();

  const response = await paypalFetch({
    method: 'POST',
    path: `/v1/billing/subscriptions/${encodeURIComponent(input.subscriptionId)}/revise`,
    body: {
      plan_id: input.planId,
      application_context: {
        return_url: input.returnUrl,
        cancel_url: input.cancelUrl,
        user_action: 'CONTINUE',
        shipping_preference: 'NO_SHIPPING',
      },
    },
  });

  return {
    approvalUrl: extractApprovalUrl(response),
    rawResponse: response,
  };
}

/**
 * Cancel a subscription. PayPal stops all future billing immediately
 * and sends `BILLING.SUBSCRIPTION.CANCELLED`. Returns nothing (PayPal
 * answers 204). Cancelling an already-cancelled subscription is
 * rejected by PayPal with `SUBSCRIPTION_STATUS_INVALID` -- callers
 * that want idempotency should catch that name.
 */
export async function cancelSubscription(
  subscriptionId: string,
  reason: string,
): Promise<void> {
  requireCredentials();

  await paypalFetch({
    method: 'POST',
    path: `/v1/billing/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`,
    body: { reason: reason.slice(0, 127) },
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API — Webhooks
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Verify the authenticity of an incoming webhook by calling PayPal's
 * verify-signature endpoint. The webhook is only trusted after this
 * returns `{ valid: true }`.
 *
 * PayPal's verification requires the exact raw body PayPal sent, not
 * a re-serialized version. The caller (webhook controller) must
 * capture the request body as a string BEFORE any JSON parsing.
 * Node's Express `express.json({ verify: ... })` middleware pattern
 * is the standard way to obtain both — see the payment controller for
 * the wiring.
 *
 * Returns `{ valid: false }` for a bad signature (200 from PayPal
 * with `verification_status: 'FAILURE'`). Throws `PaypalApiError` only
 * when PayPal itself rejects the request (misconfigured webhook ID,
 * malformed input).
 */
export async function verifyWebhookSignature(
  input: VerifyWebhookSignatureInput,
): Promise<{ readonly valid: boolean; readonly rawResponse: Record<string, unknown> }> {
  requireCredentials();

  const body = {
    auth_algo: input.authAlgo,
    cert_url: input.certUrl,
    transmission_id: input.transmissionId,
    transmission_sig: input.transmissionSig,
    transmission_time: input.transmissionTime,
    webhook_id: input.webhookId,
    webhook_event: input.webhookEvent,
  };

  const response = await paypalFetch({
    method: 'POST',
    path: '/v1/notifications/verify-webhook-signature',
    body,
  });

  const verificationStatus = response.verification_status;
  return {
    valid: verificationStatus === 'SUCCESS',
    rawResponse: response,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Internal response parsers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Extract the `approve` link from a PayPal order or subscription
 * response.
 *
 * PayPal returns a `links` array with entries like
 * `{ href, rel: 'approve', method: 'GET' }`. The `approve` link is
 * where the customer is redirected. Some responses (a GET on an
 * already-approved order) have no `approve` link — returns null then.
 */
function extractApprovalUrl(
  response: Record<string, unknown>,
): string | null {
  const links = response.links;
  if (!Array.isArray(links)) {
    return null;
  }
  for (const link of links) {
    if (
      typeof link === 'object' &&
      link !== null &&
      (link as { rel?: unknown }).rel === 'approve' &&
      typeof (link as { href?: unknown }).href === 'string'
    ) {
      return (link as { href: string }).href;
    }
  }
  return null;
}

/**
 * Extract the capture ID from a PayPal capture response.
 *
 * A capture response nests the capture under
 * `purchase_units[0].payments.captures[0].id`. This is the ID used
 * later for refunds; it is distinct from the order ID and from the
 * authorization ID.
 *
 * Returns null when the response has no captures array (e.g. the
 * order was never captured, or the shape is unexpected). The caller
 * treats null as "capture ID not available" — it is not an error, and
 * the raw response is still preserved for support.
 */
function extractCaptureId(
  response: Record<string, unknown>,
): string | null {
  const purchaseUnits = response.purchase_units;
  if (!Array.isArray(purchaseUnits) || purchaseUnits.length === 0) {
    return null;
  }
  const payments = (purchaseUnits[0] as { payments?: unknown }).payments;
  if (typeof payments !== 'object' || payments === null) {
    return null;
  }
  const captures = (payments as { captures?: unknown }).captures;
  if (!Array.isArray(captures) || captures.length === 0) {
    return null;
  }
  const captureId = (captures[0] as { id?: unknown }).id;
  return typeof captureId === 'string' ? captureId : null;
}
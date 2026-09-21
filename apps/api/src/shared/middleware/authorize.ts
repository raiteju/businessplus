/**
 * @businessplus/api — role-based authorization middleware
 *
 * Sits AFTER `authenticate` in the middleware chain. Reads `req.user.role`
 * and either passes through or rejects with 403.
 *
 * Usage:
 *
 *   router.get(
 *     '/admin/users',
 *     authenticate,
 *     authorize('admin'),
 *     asyncHandler(async (req, res) => { ... }),
 *   );
 *
 *   router.post(
 *     '/leads/:id/quotation',
 *     authenticate,
 *     authorize('provider'),
 *     asyncHandler(async (req, res) => { ... }),
 *   );
 *
 * Why a factory (`authorize(...roles)` returns middleware) and not a
 * single middleware that reads some config:
 *   - The role requirements are declared at the route site, right next
 *     to the handler. Reading the route file top-to-bottom tells you who
 *     can call what. No indirection through a table elsewhere.
 *   - TypeScript can narrow the roles parameter to `UserRole`, catching
 *     typos at compile time — `authorize('adminn')` fails to build.
 *   - Composable: multiple roles in one call, and different routes can
 *     require different combinations without conditionals.
 *
 * Ordering requirement:
 *   `authorize` MUST run after `authenticate` (or `optionalAuthenticate`
 *   if you're very sure — see caveat below). If `req.user` is undefined
 *   when `authorize` runs, it returns 401, not 403 — because "you aren't
 *   logged in" is categorically different from "you're logged in but
 *   lack the role." The former should prompt a login; the latter should
 *   say "you don't have permission."
 *
 * Why not use `optionalAuthenticate` with `authorize`:
 *   It works mechanically — `authorize` would 401 on missing user — but
 *   it obscures intent. If a route requires a specific role, it also
 *   requires authentication. Using `authenticate` first makes that
 *   explicit. The `optionalAuthenticate` variant exists for routes that
 *   genuinely serve both anonymous and authenticated users; those routes
 *   should NOT call `authorize`, they should branch inside the handler.
 *
 * What this middleware does NOT do:
 *   - Does not check user.status (active/suspended/deleted). A suspended
 *     admin with a valid token passes the role check. Status enforcement
 *     is a separate concern — either a `requireActiveUser` middleware or
 *     route-specific logic. Keeping status out of `authorize` means the
 *     two concerns stay independent: you can suspend a user without
 *     silently changing what roles exist.
 *   - Does not check resource ownership. "Can this provider edit THIS
 *     particular quotation?" is a domain rule that belongs in the service
 *     layer, where it has access to the document. `authorize` handles
 *     only the coarse "does this role have access to this class of
 *     endpoint" question.
 */

import { ApiError } from '../core/ApiError';

import type { RequestHandler } from 'express';
import type { AuthContext, UserRole } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Middleware factory
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Return a middleware that allows the request only if `req.user.role`
 * is one of the supplied roles.
 *
 * @param allowedRoles one or more roles permitted to access the route.
 *                     Must be non-empty; passing zero roles would silently
 *                     reject every request, which is never what the
 *                     caller intended. The check runs at factory time
 *                     (module load), so a mistake surfaces immediately.
 */
export function authorize(...allowedRoles: readonly UserRole[]): RequestHandler {
  if (allowedRoles.length === 0) {
    // Fail fast at construction time. A route with `authorize()` and no
    // roles is a bug — it would 403 every request. Crashing here during
    // boot is better than a mysteriously dead endpoint in production.
    throw new Error(
      'authorize() requires at least one role. Called with zero arguments.',
    );
  }

  // Freeze the allowed set. Prevents a caller from mutating the array
  // after the middleware is created — e.g. if the same array reference
  // were reused across two authorize() calls with different intentions.
  const allowed: ReadonlySet<UserRole> = new Set(allowedRoles);

  // Precompute the display string for the error message once, at factory
  // time, rather than on every rejected request.
  const allowedList = allowedRoles.join(', ');

  return (req, _res, next): void => {
    const user = req.user;

    // No req.user — authenticate didn't run, or ran and passed through
    // (which it never does on failure). This is a middleware-ordering
    // bug: authorize was mounted without authenticate before it.
    // 401, not 403, because the semantic is "identity missing", not
    // "role insufficient". The developer should see this immediately.
    if (!user) {
      next(
        ApiError.unauthorized('Authentication required', {
          code: 'AUTH_REQUIRED_FOR_AUTHORIZE',
          metadata: {
            path: req.originalUrl,
            allowedRoles: allowedList,
          },
        }),
      );
      return;
    }

    if (!isRoleAllowed(user, allowed)) {
      next(
        ApiError.forbidden(
          `This action requires one of the following roles: ${allowedList}`,
          {
            code: 'AUTH_INSUFFICIENT_ROLE',
            metadata: {
              path: req.originalUrl,
              userRole: user.role,
              allowedRoles: allowedList,
            },
          },
        ),
      );
      return;
    }

    next();
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Internal
// ─────────────────────────────────────────────────────────────────────────────

function isRoleAllowed(
  user: AuthContext,
  allowed: ReadonlySet<UserRole>,
): boolean {
  return allowed.has(user.role);
}

// ─────────────────────────────────────────────────────────────────────────────
// Convenience: composite middleware for admin-only routes
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Shorthand for `authenticate` + `authorize('admin')` mounted together.
 * Provided as a named export so admin routers don't repeat the pair on
 * every route.
 *
 * Note: we do NOT import `authenticate` at the top of this file — that
 * would create a circular import risk if `authenticate.ts` ever needed
 * to import from `authorize.ts` (it doesn't today, but circular
 * imports are easy to introduce accidentally and painful to debug).
 * Instead, the consumer writes:
 *
 *   router.use('/admin', authenticate);
 *   router.use('/admin', authorize('admin'));
 *
 * ...at the router level, applying both to every admin route in one
 * place. This is the idiomatic Express pattern and avoids the composite
 * export entirely. The comment above exists to document why we didn't
 * do it — a future contributor tempted to add `requireAdmin` should see
 * this reasoning first.
 */
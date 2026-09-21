/**
 * @businessplus/ui-tokens — web.css
 *
 * Projects the platform-agnostic token tree (`./tokens`) into a block of
 * CSS custom properties for Next.js.
 *
 * Output shape:
 *
 *   :root {
 *     --bp-color-surface-canvas: #f8fafc;
 *     --bp-space-4: 16px;
 *     --bp-font-size-lg: 18px;
 *     --bp-shadow-md: 0px 4px 6px -1px rgba(15, 23, 42, 0.1);
 *     ...
 *   }
 *
 * Usage (Next.js App Router):
 *
 *   import { cssCustomProperties } from '@businessplus/ui-tokens/web.css';
 *   // Server-side: emit once at build time into `app/tokens.css`, or inline
 *   // into a `<style>` tag during SSR. Do NOT re-emit per request.
 *
 * Contract:
 *  - Pure function. No I/O, no globals, no environment reads.
 *  - Deterministic — the same token tree always yields byte-identical CSS.
 *  - Prefix `--bp-` is namespaced. Change `CSS_VAR_PREFIX` if a collision
 *    with third-party CSS ever arises.
 *  - Shadow tokens flatten to a single `box-shadow` value; the RN-only
 *    `elevation` field is intentionally omitted.
 *  - `fontFamily.*.native` is intentionally omitted — web only consumes `.web`.
 */

import {
  breakpoints,
  colors,
  duration,
  easing,
  fontFamily,
  fontSize,
  fontWeight,
  letterSpacing,
  lineHeight,
  opacity,
  palette,
  radii,
  shadows,
  spacing,
  zIndex,
  type ShadowToken,
} from './tokens';

// ─────────────────────────────────────────────────────────────────────────────
// Configuration
// ─────────────────────────────────────────────────────────────────────────────

export const CSS_VAR_PREFIX = 'bp';

const INDENT = '  ';

// ─────────────────────────────────────────────────────────────────────────────
// Internals
// ─────────────────────────────────────────────────────────────────────────────

function kebab(key: string): string {
  return key.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

function formatValue(value: string | number, unit: string): string {
  if (typeof value === 'string') {
    return value;
  }
  if (unit === '' || value === 0) {
    return String(value);
  }
  return `${value}${unit}`;
}

function emitLeaf(name: string, formattedValue: string): string {
  return `${INDENT}--${CSS_VAR_PREFIX}-${name}: ${formattedValue};`;
}

function walk(
  obj: unknown,
  prefix: string,
  unit: string,
  emit: (line: string) => void,
): void {
  if (obj === null || typeof obj !== 'object') {
    return;
  }
  for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
    const name = prefix ? `${prefix}-${kebab(key)}` : kebab(key);
    if (typeof value === 'string' || typeof value === 'number') {
      emit(emitLeaf(name, formatValue(value, unit)));
    } else if (value !== null && typeof value === 'object') {
      walk(value, name, unit, emit);
    }
  }
}

function shadowToCss(shadow: ShadowToken): string {
  if (shadow.elevation === 0 && shadow.color === 'transparent') {
    return 'none';
  }
  return `${shadow.offsetX}px ${shadow.offsetY}px ${shadow.blurRadius}px ${shadow.spreadRadius}px ${shadow.color}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Public emitter
// ─────────────────────────────────────────────────────────────────────────────

export function emitCssCustomProperties(): string {
  const lines: string[] = [];
  const emit = (line: string): void => {
    lines.push(line);
  };

  // Simple tree-walk groups — units applied uniformly per group.
  walk(palette, 'palette', '', emit);
  walk(colors, 'color', '', emit);
  walk(spacing, 'space', 'px', emit);
  walk(radii, 'radius', 'px', emit);
  walk(fontSize, 'font-size', 'px', emit);
  walk(fontWeight, 'font-weight', '', emit);
  walk(lineHeight, 'line-height', '', emit);
  walk(letterSpacing, 'letter-spacing', 'em', emit);
  walk(duration, 'duration', 'ms', emit);
  walk(easing, 'easing', '', emit);
  walk(opacity, 'opacity', '', emit);
  walk(zIndex, 'z-index', '', emit);
  walk(breakpoints, 'breakpoint', 'px', emit);

  // Font families — web variant only.
  for (const [name, stack] of Object.entries(fontFamily)) {
    emit(emitLeaf(`font-family-${kebab(name)}`, stack.web));
  }

  // Shadows — flatten to a composite `box-shadow` string.
  for (const [name, shadow] of Object.entries(shadows)) {
    emit(emitLeaf(`shadow-${kebab(name)}`, shadowToCss(shadow)));
  }

  return `:root {\n${lines.join('\n')}\n}\n`;
}

/**
 * Pre-computed CSS block. Import this in app-level stylesheets or SSR
 * injection points to avoid re-running the emitter on every cold start.
 */
export const cssCustomProperties: string = emitCssCustomProperties();
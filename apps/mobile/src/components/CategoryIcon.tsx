import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';

type IconName = ComponentProps<typeof Ionicons>['name'];

/**
 * Category.icon is a free-text identifier set in Admin. Like the website,
 * look it up by icon value first, then by slug, then fall back.
 */
const ICONS: Record<string, IconName> = {
  cleaning: 'sparkles-outline',
  sparkles: 'sparkles-outline',
  plumbing: 'construct-outline',
  wrench: 'construct-outline',
  maintenance: 'settings-outline',
  gear: 'settings-outline',
  electrical: 'flash-outline',
  electrician: 'flash-outline',
  painting: 'color-palette-outline',
  moving: 'cube-outline',
  'ac-repair': 'snow-outline',
  ac: 'snow-outline',
  'pest-control': 'bug-outline',
  gardening: 'leaf-outline',
  beauty: 'cut-outline',
  carpentry: 'hammer-outline',
};

export function categoryIconName(icon: string, slug: string): IconName {
  return ICONS[icon.toLowerCase()] ?? ICONS[slug.toLowerCase()] ?? 'grid-outline';
}

export function CategoryIcon({ icon, slug, size, color }: { icon: string; slug: string; size: number; color: string }) {
  return <Ionicons name={categoryIconName(icon, slug)} size={size} color={color} />;
}

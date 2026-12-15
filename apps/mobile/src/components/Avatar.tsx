import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { CLOUDINARY_CLOUD_NAME } from '@/lib/config';
import { colors } from '@/theme';

/** Two initials from a name, e.g. "Aisha Al Mansoori" → "AM". */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0] ?? '?';
  const last = parts.length > 1 ? parts[parts.length - 1] : undefined;
  return (last ? `${first.charAt(0)}${last.charAt(0)}` : first.slice(0, 2)).toUpperCase();
}

/**
 * Image address for a stored avatar. It is usually a Cloudinary publicId
 * (cropped to the face, like the website); older accounts may hold a full
 * https URL, which is used as it is.
 */
export function avatarImageUrl(avatarUrl: string | null | undefined, size: number): string | null {
  const value = avatarUrl?.trim();
  if (!value) return null;
  if (/^https:\/\//i.test(value)) return value;
  if (/^[a-z]+:/i.test(value) || !CLOUDINARY_CLOUD_NAME) return null;
  const px = Math.round(size * 3);
  const path = value.split('/').map(encodeURIComponent).join('/');
  return `https://res.cloudinary.com/${encodeURIComponent(CLOUDINARY_CLOUD_NAME)}/image/upload/c_fill,g_face,w_${px},h_${px},f_auto,q_auto/${path}`;
}

/** Round profile photo, or the person's initials when there is none. */
export function Avatar({ name, avatarUrl, size = 56 }: { name: string; avatarUrl: string | null | undefined; size?: number }) {
  const uri = avatarImageUrl(avatarUrl, size);
  const [failed, setFailed] = useState(false);

  useEffect(() => setFailed(false), [uri]);

  const box = { width: size, height: size, borderRadius: size / 2 };
  if (uri && !failed) {
    return (
      <Image
        source={{ uri }}
        style={[styles.image, box]}
        contentFit="cover"
        transition={150}
        onError={() => setFailed(true)}
        accessibilityLabel={`${name}’s profile photo`}
      />
    );
  }
  return (
    <View style={[styles.fallback, box]}>
      <Text style={[styles.initials, { fontSize: Math.round(size * 0.36) }]}>{initials(name)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  image: { backgroundColor: colors.surfaceSubtle },
  fallback: { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
  initials: { fontWeight: '700', color: colors.primary },
});

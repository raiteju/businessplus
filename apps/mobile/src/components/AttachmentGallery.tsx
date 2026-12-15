import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CLOUDINARY_CLOUD_NAME } from '@/lib/config';
import { colors, radius } from '@/theme';

/** Same document extensions the website treats as files, not images. */
const FILE_EXTENSIONS = ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.zip'];
const TILE = 88;

type Item = { publicId: string; isFile: boolean; thumb: string | null; full: string; name: string };

function buildItems(publicIds: readonly string[]): Item[] {
  if (!CLOUDINARY_CLOUD_NAME) return [];
  const base = `https://res.cloudinary.com/${encodeURIComponent(CLOUDINARY_CLOUD_NAME)}`;
  return publicIds.map((publicId) => {
    const path = publicId.split('/').map(encodeURIComponent).join('/');
    const lower = publicId.toLowerCase();
    const isFile = FILE_EXTENSIONS.some((ext) => lower.endsWith(ext));
    const name = publicId.slice(publicId.lastIndexOf('/') + 1);
    if (isFile) return { publicId, isFile, thumb: null, full: `${base}/raw/upload/${path}`, name };
    return {
      publicId,
      isFile,
      thumb: `${base}/image/upload/c_fill,w_240,h_240,f_auto,q_auto/${path}`,
      full: `${base}/image/upload/c_limit,w_1600,h_1600,f_auto,q_auto/${path}`,
      name,
    };
  });
}

/**
 * Shows attached photos (and files) the way the website does: thumbnails,
 * tap a photo to see it full screen, tap a file to open it.
 */
export function AttachmentGallery({ publicIds }: { publicIds: readonly string[] }) {
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState<Item | null>(null);
  const items = buildItems(publicIds);

  if (items.length === 0) {
    return (
      <Text style={styles.fallback}>
        {publicIds.length} {publicIds.length === 1 ? 'file' : 'files'} attached
      </Text>
    );
  }

  return (
    <>
      <View style={styles.grid}>
        {items.map((item) =>
          item.isFile ? (
            <Pressable
              key={item.publicId}
              onPress={() => void WebBrowser.openBrowserAsync(item.full)}
              style={({ pressed }) => [styles.tile, styles.file, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel={`Open ${item.name}`}>
              <Ionicons name="document-text-outline" size={26} color={colors.primary} />
              <Text style={styles.fileName} numberOfLines={2}>
                {item.name}
              </Text>
            </Pressable>
          ) : (
            <Pressable
              key={item.publicId}
              onPress={() => setOpen(item)}
              style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
              accessibilityRole="imagebutton"
              accessibilityLabel="View photo">
              <Image source={{ uri: item.thumb ?? item.full }} style={styles.image} contentFit="cover" transition={150} />
            </Pressable>
          ),
        )}
      </View>

      <Modal visible={open !== null} animationType="fade" onRequestClose={() => setOpen(null)}>
        <View style={styles.viewer}>
          {open && <Image source={{ uri: open.full }} style={styles.full} contentFit="contain" />}
          <Pressable
            onPress={() => setOpen(null)}
            hitSlop={12}
            style={[styles.close, { top: insets.top + 12 }]}
            accessibilityRole="button"
            accessibilityLabel="Close photo">
            <Ionicons name="close" size={26} color={colors.white} />
          </Pressable>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: { width: TILE, height: TILE, borderRadius: radius.field, overflow: 'hidden' },
  image: { width: '100%', height: '100%', backgroundColor: colors.surfaceSubtle },
  file: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    padding: 6,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.surfaceSubtle,
  },
  fileName: { fontSize: 11, color: colors.textSecondary, textAlign: 'center' },
  pressed: { opacity: 0.7 },
  fallback: { fontSize: 15, lineHeight: 21, color: colors.text },
  viewer: { flex: 1, backgroundColor: '#000', justifyContent: 'center' },
  full: { width: '100%', height: '100%' },
  close: {
    position: 'absolute',
    right: 16,
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
  },
});

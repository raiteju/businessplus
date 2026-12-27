import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import * as WebBrowser from 'expo-web-browser';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { MediaAsset } from '@businessplus/shared-types';

import { Button } from '@/components/ui/Button';
import { FormError } from '@/components/ui/FormError';
import { Screen } from '@/components/ui/Screen';
import { StackHeader } from '@/components/ui/StackHeader';
import { useApiData } from '@/hooks/useApiData';
import { ApiError } from '@/lib/api';
import { deleteUpload, fetchMyUploads, formatBytes, fullSizeUrl, thumbnailUrl } from '@/lib/uploads';
import { colors, radius, space } from '@/theme';

const COLUMNS = 3;
const GAP = 10;

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * The app version of the website's /account/media page: every photo,
 * video and file the user has uploaded, from any screen, with delete.
 * Like the website there is no upload button here — uploads happen where
 * they are used, so the library never fills with unused files.
 */
export default function UploadsScreen() {
  const { width } = useWindowDimensions();
  const load = useCallback(() => fetchMyUploads(), []);
  const { data, error, loading, reload } = useApiData(load, [load]);
  const [open, setOpen] = useState<MediaAsset | null>(null);
  const [deleting, setDeleting] = useState(false);

  const tile = Math.floor((width - space.xl * 2 - GAP * (COLUMNS - 1)) / COLUMNS);

  const remove = (asset: MediaAsset) =>
    Alert.alert('Delete this upload?', `“${asset.originalName}” will be permanently deleted. This can’t be undone.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          setDeleting(true);
          try {
            await deleteUpload(asset.id);
            setOpen(null);
            reload();
          } catch (err) {
            if (err instanceof ApiError && err.status === 404) {
              // Already gone (deleted on the website): just refresh.
              setOpen(null);
              reload();
            } else {
              Alert.alert('Not deleted', err instanceof Error ? err.message : 'Please try again.');
            }
          } finally {
            setDeleting(false);
          }
        },
      },
    ]);

  const items = data?.items ?? [];
  const total = data?.totalItems ?? 0;

  return (
    <Screen background="#f8fafc">
      <StackHeader title="My uploads" />

      {!data ? (
        loading ? (
          <ActivityIndicator style={styles.loader} color={colors.primary} />
        ) : (
          <View style={styles.block}>
            <FormError message={error ?? 'Could not load your uploads.'} />
            <Button title="Try again" variant="outline" onPress={reload} />
          </View>
        )
      ) : items.length === 0 ? (
        <View style={styles.empty}>
          <Ionicons name="images-outline" size={40} color={colors.textTertiary} />
          <Text style={styles.emptyTitle}>No uploads yet</Text>
          <Text style={styles.emptyText}>
            Photos and files you add to your profile, quote requests and quotations will appear here. You can reuse them from
            any photo picker in the app.
          </Text>
        </View>
      ) : (
        <View style={styles.block}>
          <Text style={styles.summary}>
            {items.length < total ? `Showing ${items.length} of ${total} uploads` : `${total} ${total === 1 ? 'upload' : 'uploads'}`}
          </Text>
          <View style={styles.grid}>
            {items.map((asset) => (
              <Pressable
                key={asset.id}
                onPress={() => setOpen(asset)}
                style={({ pressed }) => [styles.tile, { width: tile, height: tile }, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel={`Open ${asset.originalName}`}>
                {asset.resourceType === 'image' ? (
                  <Image source={{ uri: thumbnailUrl(asset) }} style={styles.image} contentFit="cover" transition={150} />
                ) : (
                  <View style={styles.file}>
                    <Ionicons
                      name={asset.resourceType === 'video' ? 'videocam-outline' : 'document-text-outline'}
                      size={26}
                      color={colors.primary}
                    />
                    <Text style={styles.fileFormat}>{asset.format.toUpperCase()}</Text>
                  </View>
                )}
              </Pressable>
            ))}
          </View>
        </View>
      )}

      <Viewer asset={open} deleting={deleting} onClose={() => setOpen(null)} onDelete={remove} />
    </Screen>
  );
}

function Viewer({
  asset,
  deleting,
  onClose,
  onDelete,
}: {
  asset: MediaAsset | null;
  deleting: boolean;
  onClose: () => void;
  onDelete: (asset: MediaAsset) => void;
}) {
  const insets = useSafeAreaInsets();
  const isImage = asset?.resourceType === 'image';

  return (
    <Modal visible={asset !== null} animationType="fade" onRequestClose={onClose}>
      <View style={styles.viewer}>
        {asset && (
          <>
            <View style={styles.stage}>
              {isImage ? (
                <Image source={{ uri: fullSizeUrl(asset) }} style={styles.full} contentFit="contain" />
              ) : (
                <View style={styles.fileStage}>
                  <Ionicons
                    name={asset.resourceType === 'video' ? 'videocam-outline' : 'document-text-outline'}
                    size={56}
                    color={colors.white}
                  />
                  <Button title="Open file" variant="outline" onPress={() => void WebBrowser.openBrowserAsync(asset.secureUrl)} style={styles.openButton} />
                </View>
              )}
            </View>

            <View style={[styles.bar, { paddingBottom: insets.bottom + 16 }]}>
              <View style={styles.barText}>
                <Text style={styles.name} numberOfLines={1}>
                  {asset.originalName}
                </Text>
                <Text style={styles.meta}>
                  {formatBytes(asset.bytes)} · {formatDate(asset.createdAt)}
                </Text>
              </View>
              <Pressable
                onPress={() => onDelete(asset)}
                disabled={deleting}
                hitSlop={8}
                style={({ pressed }) => [styles.delete, (pressed || deleting) && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel={`Delete ${asset.originalName}`}>
                {deleting ? <ActivityIndicator color="#fca5a5" /> : <Ionicons name="trash-outline" size={20} color="#fca5a5" />}
                <Text style={styles.deleteText}>Delete</Text>
              </Pressable>
            </View>
          </>
        )}

        <Pressable
          onPress={onClose}
          hitSlop={12}
          style={[styles.close, { top: insets.top + 12 }]}
          accessibilityRole="button"
          accessibilityLabel="Close">
          <Ionicons name="close" size={26} color={colors.white} />
        </Pressable>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  loader: { paddingTop: 32 },
  block: { gap: 12 },
  empty: { alignItems: 'center', gap: 10, paddingTop: 40 },
  emptyTitle: { fontSize: 18, fontWeight: '700', color: colors.text },
  emptyText: { fontSize: 15, lineHeight: 22, color: colors.textSecondary, textAlign: 'center' },
  summary: { fontSize: 14, color: colors.textSecondary },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP },
  tile: { borderRadius: radius.field, overflow: 'hidden', backgroundColor: colors.surfaceSubtle },
  image: { width: '100%', height: '100%' },
  file: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    borderRadius: radius.field,
  },
  fileFormat: { fontSize: 12, fontWeight: '700', color: colors.textSecondary },
  pressed: { opacity: 0.6 },
  viewer: { flex: 1, backgroundColor: '#000' },
  stage: { flex: 1, justifyContent: 'center' },
  full: { width: '100%', height: '100%' },
  fileStage: { alignItems: 'center', gap: 20, paddingHorizontal: 40 },
  openButton: { alignSelf: 'stretch', backgroundColor: colors.white },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    paddingTop: 16,
    paddingHorizontal: 20,
    backgroundColor: 'rgba(17, 24, 39, 0.92)',
  },
  barText: { flex: 1, gap: 2 },
  name: { fontSize: 15, fontWeight: '600', color: colors.white },
  meta: { fontSize: 13, color: '#9ca3af' },
  delete: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 },
  deleteText: { fontSize: 15, fontWeight: '600', color: '#fca5a5' },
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

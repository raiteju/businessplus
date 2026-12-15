import { Image } from 'expo-image';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { MediaAsset } from '@businessplus/shared-types';

import { Button } from '@/components/ui/Button';
import { fetchMyPhotos, MAX_ATTACHMENTS, pickPhotos, thumbnailUrl, uploadPhoto, type PhotoSource } from '@/lib/uploads';
import { colors, radius } from '@/theme';

type Props = {
  value: readonly MediaAsset[];
  onChange: (next: MediaAsset[]) => void;
  /** Told when uploads start and finish, so the form can wait before sending. */
  onBusyChange?: (busy: boolean) => void;
  label?: string;
  help?: string;
  max?: number;
};

const TILE = 88;

/**
 * Photo attachments, like the website's picker: take a photo, choose from
 * the phone, or reuse something already in the user's media library.
 */
export function AttachmentPicker({
  value,
  onChange,
  onBusyChange,
  label = 'Photos (optional)',
  help = `Add up to ${MAX_ATTACHMENTS} site photos or sketches.`,
  max = MAX_ATTACHMENTS,
}: Props) {
  const [uploading, setUploading] = useState(0);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // Uploads finish after a delay; always merge into the latest list.
  const latest = useRef(value);
  latest.current = value;
  const remaining = Math.max(0, max - value.length - uploading);

  useEffect(() => {
    onBusyChange?.(uploading > 0);
  }, [uploading, onBusyChange]);

  const addFromPhone = async (source: PhotoSource) => {
    let picked;
    try {
      picked = await pickPhotos(source, remaining);
    } catch (err) {
      Alert.alert('Can’t open photos', err instanceof Error ? err.message : 'Please try again.');
      return;
    }
    if (picked.length === 0) return;

    setUploading((n) => n + picked.length);
    const added: MediaAsset[] = [];
    let failure: string | null = null;
    for (const asset of picked) {
      try {
        added.push(await uploadPhoto(asset));
      } catch (err) {
        failure = err instanceof Error ? err.message : 'A photo could not be uploaded.';
      } finally {
        setUploading((n) => n - 1);
      }
    }
    if (added.length > 0) onChange(mergeUnique(latest.current, added, max));
    if (failure) Alert.alert('Upload problem', failure);
  };

  const openMenu = () => {
    if (remaining > 0) setMenuOpen(true);
  };

  // The menu closes first; the picker or sheet opens once it has gone.
  const choose = (action: () => void) => {
    setMenuOpen(false);
    setTimeout(action, 350);
  };

  const remove = (publicId: string) => onChange(value.filter((a) => a.publicId !== publicId));

  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.help}>{help}</Text>

      <View style={styles.grid}>
        {value.map((asset) => (
          <View key={asset.publicId} style={styles.tile}>
            <Image source={{ uri: thumbnailUrl(asset) }} style={styles.image} contentFit="cover" transition={150} />
            <Pressable
              onPress={() => remove(asset.publicId)}
              hitSlop={8}
              style={styles.remove}
              accessibilityRole="button"
              accessibilityLabel={`Remove ${asset.originalName}`}>
              <Text style={styles.removeText}>×</Text>
            </Pressable>
          </View>
        ))}

        {Array.from({ length: uploading }, (_, i) => (
          <View key={`uploading-${i}`} style={[styles.tile, styles.placeholder]}>
            <ActivityIndicator color={colors.primary} />
          </View>
        ))}

        {remaining > 0 && (
          <Pressable
            onPress={openMenu}
            style={({ pressed }) => [styles.tile, styles.add, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel="Add photos">
            <Text style={styles.addPlus}>+</Text>
            <Text style={styles.addText}>Add</Text>
          </Pressable>
        )}
      </View>

      <ChoiceSheet
        visible={menuOpen}
        onClose={() => setMenuOpen(false)}
        options={[
          { label: 'Take photo', onPress: () => choose(() => void addFromPhone('camera')) },
          { label: 'Choose from phone', onPress: () => choose(() => void addFromPhone('library')) },
          { label: 'From my uploads', onPress: () => choose(() => setLibraryOpen(true)) },
        ]}
      />

      <LibrarySheet
        visible={libraryOpen}
        selected={value}
        max={max - uploading}
        onClose={() => setLibraryOpen(false)}
        onDone={(next) => {
          onChange(next);
          setLibraryOpen(false);
        }}
      />
    </View>
  );
}

function mergeUnique(current: readonly MediaAsset[], added: readonly MediaAsset[], max: number): MediaAsset[] {
  const seen = new Set(current.map((a) => a.publicId));
  const merged = [...current];
  for (const asset of added) {
    if (merged.length >= max) break;
    if (seen.has(asset.publicId)) continue;
    seen.add(asset.publicId);
    merged.push(asset);
  }
  return merged;
}

/** A small bottom menu that looks the same on iPhone and Android. */
export function ChoiceSheet({
  visible,
  onClose,
  options,
  title = 'Add photos',
}: {
  visible: boolean;
  onClose: () => void;
  options: readonly { label: string; onPress: () => void; destructive?: boolean }[];
  title?: string;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close menu">
        <Pressable style={[styles.menu, { paddingBottom: insets.bottom + 12 }]} onPress={() => undefined}>
          <Text style={styles.menuTitle}>{title}</Text>
          {options.map((option) => (
            <Pressable
              key={option.label}
              onPress={option.onPress}
              style={({ pressed }) => [styles.menuItem, pressed && styles.menuItemPressed]}
              accessibilityRole="button">
              <Text style={[styles.menuText, option.destructive && styles.menuDestructive]}>{option.label}</Text>
            </Pressable>
          ))}
          <Pressable
            onPress={onClose}
            style={({ pressed }) => [styles.menuItem, styles.menuCancel, pressed && styles.menuItemPressed]}
            accessibilityRole="button">
            <Text style={styles.menuCancelText}>Cancel</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

export function LibrarySheet({
  visible,
  selected,
  max,
  onClose,
  onDone,
}: {
  visible: boolean;
  selected: readonly MediaAsset[];
  max: number;
  onClose: () => void;
  onDone: (next: MediaAsset[]) => void;
}) {
  const insets = useSafeAreaInsets();
  const [photos, setPhotos] = useState<readonly MediaAsset[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<MediaAsset[]>([]);

  const load = useCallback(async () => {
    setError(null);
    setPhotos(null);
    try {
      setPhotos(await fetchMyPhotos());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load your uploads.');
    }
  }, []);

  useEffect(() => {
    if (!visible) return;
    setPicked([...selected]);
    void load();
  }, [visible, selected, load]);

  const toggle = (asset: MediaAsset) => {
    setPicked((current) => {
      if (current.some((a) => a.publicId === asset.publicId)) {
        return current.filter((a) => a.publicId !== asset.publicId);
      }
      // Choosing a single photo (e.g. a profile photo) simply replaces it.
      if (max === 1) return [asset];
      if (current.length >= max) {
        Alert.alert('Limit reached', `You can attach up to ${max} photos.`);
        return current;
      }
      return [...current, asset];
    });
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={[styles.sheet, { paddingBottom: insets.bottom + 12 }]}>
        <View style={styles.sheetHeader}>
          <Pressable onPress={onClose} hitSlop={8} accessibilityRole="button">
            <Text style={styles.sheetCancel}>Cancel</Text>
          </Pressable>
          <Text style={styles.sheetTitle}>My uploads</Text>
          <Pressable onPress={() => onDone(picked)} hitSlop={8} accessibilityRole="button">
            <Text style={styles.sheetDone}>Done</Text>
          </Pressable>
        </View>

        {photos === null && !error && <ActivityIndicator style={styles.sheetLoader} color={colors.primary} />}

        {error && (
          <View style={styles.sheetMessage}>
            <Text style={styles.help}>{error}</Text>
            <Button title="Try again" variant="outline" onPress={() => void load()} />
          </View>
        )}

        {photos !== null && photos.length === 0 && (
          <View style={styles.sheetMessage}>
            <Text style={styles.help}>You haven’t uploaded any photos yet.</Text>
          </View>
        )}

        {photos !== null && photos.length > 0 && (
          <FlatList
            data={photos}
            keyExtractor={(a) => a.id}
            numColumns={3}
            contentContainerStyle={styles.sheetGrid}
            columnWrapperStyle={styles.sheetRow}
            renderItem={({ item }) => {
              const index = picked.findIndex((a) => a.publicId === item.publicId);
              const isPicked = index !== -1;
              return (
                <Pressable
                  onPress={() => toggle(item)}
                  style={[styles.sheetTile, isPicked && styles.sheetTilePicked]}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: isPicked }}
                  accessibilityLabel={item.originalName}>
                  <Image source={{ uri: thumbnailUrl(item, 300) }} style={styles.image} contentFit="cover" />
                  {isPicked && (
                    <View style={styles.badge}>
                      <Text style={styles.badgeText}>{index + 1}</Text>
                    </View>
                  )}
                </Pressable>
              );
            }}
          />
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  field: { gap: 6 },
  label: { fontSize: 14, fontWeight: '500', color: colors.label },
  help: { fontSize: 13, lineHeight: 18, color: colors.textTertiary },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 4 },
  tile: { width: TILE, height: TILE, borderRadius: radius.field, overflow: 'hidden' },
  image: { width: '100%', height: '100%', backgroundColor: colors.surfaceSubtle },
  placeholder: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  remove: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(17, 24, 39, 0.72)',
  },
  removeText: { color: colors.white, fontSize: 18, lineHeight: 20, fontWeight: '600' },
  add: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  addPlus: { fontSize: 24, lineHeight: 26, color: colors.primary, fontWeight: '500' },
  addText: { fontSize: 13, fontWeight: '600', color: colors.primary },
  pressed: { opacity: 0.6 },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(17, 24, 39, 0.4)' },
  menu: {
    paddingTop: 16,
    paddingHorizontal: 16,
    gap: 8,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    backgroundColor: colors.surface,
  },
  menuTitle: { fontSize: 15, fontWeight: '600', color: colors.textSecondary, textAlign: 'center', marginBottom: 4 },
  menuItem: {
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.button,
    backgroundColor: colors.surfaceSubtle,
  },
  menuItemPressed: { opacity: 0.7 },
  menuText: { fontSize: 16, fontWeight: '500', color: colors.text },
  menuDestructive: { color: colors.danger },
  menuCancel: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  menuCancelText: { fontSize: 16, fontWeight: '600', color: colors.textSecondary },
  sheet: { flex: 1, backgroundColor: colors.surface },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  sheetTitle: { fontSize: 17, fontWeight: '600', color: colors.text },
  sheetCancel: { fontSize: 16, color: colors.textSecondary },
  sheetDone: { fontSize: 16, fontWeight: '600', color: colors.primary },
  sheetLoader: { marginTop: 32 },
  sheetMessage: { padding: 24, gap: 16, alignItems: 'center' },
  sheetGrid: { padding: 12, gap: 8 },
  sheetRow: { gap: 8 },
  sheetTile: {
    flex: 1 / 3,
    aspectRatio: 1,
    borderRadius: 10,
    overflow: 'hidden',
    borderWidth: 3,
    borderColor: 'transparent',
  },
  sheetTilePicked: { borderColor: colors.primary },
  badge: {
    position: 'absolute',
    top: 6,
    right: 6,
    minWidth: 24,
    height: 24,
    paddingHorizontal: 6,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
  },
  badgeText: { color: colors.white, fontSize: 13, fontWeight: '700' },
});

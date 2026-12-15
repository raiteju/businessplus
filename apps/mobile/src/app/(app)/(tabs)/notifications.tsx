import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { Notification } from '@businessplus/shared-types';

import { Button } from '@/components/ui/Button';
import { FilterChips, type ChipOption } from '@/components/ui/FilterChips';
import { formatDateTime } from '@/lib/labels';
import {
  fetchNotifications,
  markNotificationsRead,
  notificationPreview,
  notificationTarget,
  refreshUnreadCount,
  setUnreadCount,
  useUnreadCount,
} from '@/lib/notifications';
import { colors } from '@/theme';

const PAGE_SIZE = 20;
type Filter = 'all' | 'unread';
const FILTERS: ChipOption<Filter>[] = [
  { value: 'all', label: 'All' },
  { value: 'unread', label: 'Unread' },
];

/** The app version of the website's /notifications page. Read state is shared with the web. */
export default function NotificationsTab() {
  const unread = useUnreadCount();
  const [filter, setFilter] = useState<Filter>('all');
  const [items, setItems] = useState<Notification[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);

  const load = useCallback(async (f: Filter, nextPage: number) => {
    const id = ++requestId.current;
    if (nextPage === 1) setLoading(true);
    else setLoadingMore(true);
    setError(null);
    try {
      const result = await fetchNotifications({ page: nextPage, pageSize: PAGE_SIZE, unreadOnly: f === 'unread' });
      if (id !== requestId.current) return; // a newer request replaced this one
      setItems((prev) => (nextPage === 1 ? result.items.slice() : [...prev, ...result.items]));
      setPage(nextPage);
      setHasMore(result.hasNextPage);
    } catch (err) {
      if (id !== requestId.current) return;
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      if (id === requestId.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, []);

  // Reload whenever the tab is shown, so new notifications appear.
  useFocusEffect(
    useCallback(() => {
      void load(filter, 1);
      void refreshUnreadCount();
    }, [filter, load]),
  );

  const refresh = () => {
    void load(filter, 1);
    void refreshUnreadCount();
  };

  const open = (n: Notification) => {
    if (n.readAt === null) {
      const now = new Date().toISOString();
      setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, readAt: now } : x)));
      setUnreadCount(unread - 1);
      // The server's answer sets the exact count; on failure, re-sync from the server.
      markNotificationsRead([n.id]).catch(() => void refreshUnreadCount());
    }
    const target = notificationTarget(n.deepLink);
    if (target) router.push(target);
  };

  const markAll = async () => {
    setMarkingAll(true);
    try {
      await markNotificationsRead();
      const now = new Date().toISOString();
      setItems((prev) => prev.map((x) => (x.readAt === null ? { ...x, readAt: now } : x)));
      if (filter === 'unread') void load(filter, 1);
    } catch (err) {
      Alert.alert('Could not mark as read', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setMarkingAll(false);
    }
  };

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <Text style={styles.title} accessibilityRole="header">
            Notifications
          </Text>
          {unread > 0 && (
            <Pressable
              onPress={() => void markAll()}
              disabled={markingAll}
              hitSlop={8}
              style={({ pressed }) => [styles.markAll, (pressed || markingAll) && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel="Mark all notifications as read">
              <Text style={styles.markAllText}>Mark all read</Text>
            </Pressable>
          )}
        </View>
        <Text style={styles.subtitle}>
          {unread > 0 ? `${unread} unread` : 'Quotations, job updates and account news.'}
        </Text>
      </View>

      <FilterChips
        options={FILTERS}
        value={filter}
        onChange={(f) => {
          // Clear the old list so results from the previous filter never show under the new one.
          setItems([]);
          setFilter(f);
        }}
        accessibilityLabel="Filter notifications"
      />

      {loading && items.length === 0 ? (
        <ActivityIndicator style={styles.loader} color={colors.primary} />
      ) : error && items.length === 0 ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
          <Button title="Try again" variant="outline" onPress={refresh} />
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(n) => n.id}
          contentContainerStyle={styles.list}
          refreshing={loading}
          onRefresh={refresh}
          onEndReachedThreshold={0.4}
          onEndReached={() => {
            if (hasMore && !loadingMore && !loading) void load(filter, page + 1);
          }}
          ListFooterComponent={loadingMore ? <ActivityIndicator color={colors.primary} /> : undefined}
          renderItem={({ item }) => <NotificationRow notification={item} onPress={() => open(item)} />}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons name="notifications-outline" size={36} color={colors.primary} />
              <Text style={styles.emptyTitle}>{filter === 'all' ? 'No notifications yet' : "You're all caught up"}</Text>
              <Text style={styles.emptyText}>
                {filter === 'all'
                  ? 'Quotations, replies and account updates will appear here as they happen.'
                  : 'No unread notifications right now.'}
              </Text>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}

function NotificationRow({ notification: n, onPress }: { notification: Notification; onPress: () => void }) {
  const isUnread = n.readAt === null;
  const hasTarget = notificationTarget(n.deepLink) !== null;
  const preview = notificationPreview(n.body);
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.row, isUnread && styles.rowUnread, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={`${isUnread ? 'Unread. ' : ''}${n.title}. ${preview}`}>
      <View style={styles.rowTop}>
        {isUnread && <View style={styles.dot} />}
        <Text style={[styles.rowTitle, isUnread && styles.rowTitleUnread]} numberOfLines={2}>
          {n.title}
        </Text>
        {hasTarget && <Ionicons name="chevron-forward" size={18} color={colors.textTertiary} />}
      </View>
      <Text style={styles.body} numberOfLines={3}>
        {preview}
      </Text>
      <Text style={styles.time}>{formatDateTime(n.createdAt)}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f8fafc' },
  header: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 4, gap: 6 },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  title: { flexShrink: 1, fontSize: 30, fontWeight: '700', color: colors.text, letterSpacing: -0.5 },
  markAll: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: 999, backgroundColor: colors.primarySoft },
  markAllText: { fontSize: 13, fontWeight: '600', color: colors.primary },
  subtitle: { fontSize: 15, color: colors.textSecondary },
  list: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 24, gap: 12 },
  row: {
    gap: 6,
    padding: 14,
    borderRadius: 16,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  rowUnread: { backgroundColor: colors.primarySoft, borderColor: '#c7d7fe' },
  pressed: { opacity: 0.75 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.primary },
  rowTitle: { flex: 1, fontSize: 15, fontWeight: '600', color: colors.text },
  rowTitleUnread: { fontWeight: '700' },
  body: { fontSize: 14, lineHeight: 20, color: colors.textSecondary },
  time: { fontSize: 12, color: colors.textTertiary },
  loader: { paddingTop: 32 },
  errorBox: { padding: 20, gap: 12 },
  errorText: { fontSize: 14, color: colors.danger },
  empty: { alignItems: 'center', gap: 8, paddingTop: 32, paddingHorizontal: 12 },
  emptyTitle: { fontSize: 17, fontWeight: '700', color: colors.text },
  emptyText: { fontSize: 14, lineHeight: 20, color: colors.textSecondary, textAlign: 'center' },
});

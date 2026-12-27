import Ionicons from '@expo/vector-icons/Ionicons';
import { Tabs } from 'expo-router';
import { useEffect, type ComponentProps } from 'react';
import { AppState, type ColorValue } from 'react-native';

import { useSession } from '@/context/session';
import { refreshUnreadCount, setUnreadCount, useUnreadCount } from '@/lib/notifications';
import { colors } from '@/theme';

const UNREAD_POLL_MS = 60_000;

type IconName = ComponentProps<typeof Ionicons>['name'];

function tabIcon(outline: IconName, filled: IconName) {
  return ({ color, focused, size }: { color: ColorValue; focused: boolean; size: number }) => (
    <Ionicons name={focused ? filled : outline} size={size} color={color as string} />
  );
}

/**
 * Bottom tabs. Customers and providers see different tabs, like the
 * website's menus. A tab with `href: null` is hidden for that account type.
 */
export default function TabsLayout() {
  const { user } = useSession();
  const isProvider = user?.role === 'provider';
  // A guest browsing without an account only has Home and Account.
  const signedIn = user !== null;
  const customerOnly = isProvider || !signedIn ? null : undefined;
  const providerOnly = isProvider ? undefined : null;
  const accountOnly = signedIn ? undefined : null;
  const unread = useUnreadCount();

  // Keep the Notifications badge current: on open, every minute, and when the app returns to the foreground.
  useEffect(() => {
    if (!user) return undefined; // guests have no notifications
    void refreshUnreadCount();
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void refreshUnreadCount();
    }, UNREAD_POLL_MS);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refreshUnreadCount();
    });
    return () => {
      clearInterval(timer);
      sub.remove();
      setUnreadCount(0); // never show one account's count to the next account
    };
  }, [user?.id]);

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textTertiary,
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
        tabBarStyle: { borderTopColor: colors.borderSubtle, backgroundColor: colors.surface },
        tabBarBadgeStyle: { backgroundColor: colors.danger, color: colors.white, fontSize: 11, fontWeight: '700' },
      }}
      screenListeners={{
        focus: () => {
          if (signedIn) void refreshUnreadCount();
        },
      }}>
      <Tabs.Screen
        name="index"
        options={{
          title: isProvider ? 'Dashboard' : 'Home',
          tabBarIcon: isProvider ? tabIcon('grid-outline', 'grid') : tabIcon('home-outline', 'home'),
        }}
      />
      <Tabs.Screen
        name="jobs"
        options={{ title: 'My jobs', href: customerOnly, tabBarIcon: tabIcon('briefcase-outline', 'briefcase') }}
      />
      <Tabs.Screen
        name="leads"
        options={{ title: 'Leads', href: providerOnly, tabBarIcon: tabIcon('flash-outline', 'flash') }}
      />
      <Tabs.Screen
        name="quotations"
        options={{
          title: 'Quotations',
          href: providerOnly,
          tabBarIcon: tabIcon('document-text-outline', 'document-text'),
        }}
      />
      <Tabs.Screen
        name="notifications"
        options={{
          href: accountOnly,
          title: isProvider ? 'Alerts' : 'Notifications',
          tabBarBadge: unread > 0 ? (unread > 99 ? '99+' : unread) : undefined,
          tabBarIcon: tabIcon('notifications-outline', 'notifications'),
        }}
      />
      <Tabs.Screen
        name="account"
        options={{ title: 'Account', tabBarIcon: tabIcon('person-circle-outline', 'person-circle') }}
      />
    </Tabs>
  );
}

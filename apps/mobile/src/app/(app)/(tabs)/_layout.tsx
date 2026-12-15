import Ionicons from '@expo/vector-icons/Ionicons';
import { Tabs } from 'expo-router';
import type { ComponentProps } from 'react';
import type { ColorValue } from 'react-native';

import { useSession } from '@/context/session';
import { colors } from '@/theme';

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
  const customerOnly = isProvider ? null : undefined;
  const providerOnly = isProvider ? undefined : null;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textTertiary,
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
        tabBarStyle: { borderTopColor: colors.borderSubtle, backgroundColor: colors.surface },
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
        name="notifications"
        options={{
          title: 'Notifications',
          href: customerOnly,
          tabBarIcon: tabIcon('notifications-outline', 'notifications'),
        }}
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
        name="account"
        options={{ title: 'Account', tabBarIcon: tabIcon('person-circle-outline', 'person-circle') }}
      />
    </Tabs>
  );
}

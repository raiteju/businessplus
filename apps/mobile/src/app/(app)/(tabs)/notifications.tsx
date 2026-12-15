import { ComingSoon } from '@/components/ui/ComingSoon';
import { Screen } from '@/components/ui/Screen';
import { ScreenTitle } from '@/components/ui/ScreenTitle';

export default function NotificationsTab() {
  return (
    <Screen edges={['top']}>
      <ScreenTitle title="Notifications" />
      <ComingSoon
        icon="notifications-outline"
        title="No notifications yet"
        text="New quotations, messages and job updates will show here."
      />
    </Screen>
  );
}

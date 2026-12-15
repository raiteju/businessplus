import { ComingSoon } from '@/components/ui/ComingSoon';
import { Screen } from '@/components/ui/Screen';
import { ScreenTitle } from '@/components/ui/ScreenTitle';
import { useSession } from '@/context/session';

/** Customer Home / Provider Dashboard. Filled in the next steps. */
export default function HomeTab() {
  const { user } = useSession();
  const firstName = user?.name.split(' ')[0] ?? '';

  if (user?.role === 'provider') {
    return (
      <Screen edges={['top']}>
        <ScreenTitle title={`Hi, ${firstName}`} subtitle="Your leads, credits and plan at a glance." />
        <ComingSoon
          icon="grid-outline"
          title="Dashboard"
          text="Your lead stats, credit balance and subscription will show here, like the website dashboard."
        />
      </Screen>
    );
  }

  return (
    <Screen edges={['top']}>
      <ScreenTitle title={`Hi, ${firstName}`} subtitle="What do you need done today?" />
      <ComingSoon
        icon="search-outline"
        title="Find a service"
        text="Your city, service categories and search will show here, like the website homepage."
      />
    </Screen>
  );
}

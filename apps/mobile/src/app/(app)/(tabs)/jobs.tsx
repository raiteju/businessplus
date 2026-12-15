import { ComingSoon } from '@/components/ui/ComingSoon';
import { Screen } from '@/components/ui/Screen';
import { ScreenTitle } from '@/components/ui/ScreenTitle';

export default function JobsTab() {
  return (
    <Screen edges={['top']}>
      <ScreenTitle title="My jobs" subtitle="Your requests and the quotations you receive." />
      <ComingSoon
        icon="briefcase-outline"
        title="Your jobs will appear here"
        text="Track each request, compare quotations and hire a provider."
      />
    </Screen>
  );
}

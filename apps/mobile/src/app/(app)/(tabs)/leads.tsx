import { ComingSoon } from '@/components/ui/ComingSoon';
import { Screen } from '@/components/ui/Screen';
import { ScreenTitle } from '@/components/ui/ScreenTitle';

export default function LeadsTab() {
  return (
    <Screen edges={['top']}>
      <ScreenTitle title="Leads" subtitle="New customer requests that match your services." />
      <ComingSoon
        icon="flash-outline"
        title="Your leads will appear here"
        text="Open a lead to see the details and respond with a quotation."
      />
    </Screen>
  );
}

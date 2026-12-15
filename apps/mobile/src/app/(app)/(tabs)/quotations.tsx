import { ComingSoon } from '@/components/ui/ComingSoon';
import { Screen } from '@/components/ui/Screen';
import { ScreenTitle } from '@/components/ui/ScreenTitle';

export default function QuotationsTab() {
  return (
    <Screen edges={['top']}>
      <ScreenTitle title="Quotations" subtitle="Quotations you have sent to customers." />
      <ComingSoon
        icon="document-text-outline"
        title="Your quotations will appear here"
        text="See which quotations were viewed, accepted or declined."
      />
    </Screen>
  );
}

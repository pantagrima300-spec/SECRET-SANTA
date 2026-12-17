import { Shell } from '@/components/Chrome';
import { DropoutLab } from '@/components/DropoutLab';

export const metadata = { title: 'Dropout Lab · SecretSanta, Sorted' };

export default function LabPage() {
  return (
    <Shell>
      <div className="mx-auto max-w-3xl px-4">
        <DropoutLab />
      </div>
    </Shell>
  );
}

import { cn } from '@/lib/utils';

export type Status = { kind: 'success' | 'error'; text: string };

/** Result of the last action, announced to screen readers. */
export function StatusMessage({
  status,
  testId = 'setup-status',
}: {
  status: Status | null;
  testId?: string;
}) {
  return (
    <div aria-live="polite" role="status" data-testid={testId} className="empty:-mb-4">
      {status && (
        <p
          className={cn(
            'rounded-md border px-3 py-2 text-sm',
            status.kind === 'success'
              ? 'border-[#2E844A]/40 bg-[#EBF7E6] text-[#194E31]'
              : 'border-destructive/40 bg-destructive/5 text-destructive',
          )}
        >
          {status.text}
        </p>
      )}
    </div>
  );
}

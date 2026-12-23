'use client';

import { useTranslations } from 'next-intl';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { buttonClass } from '@/components/setup/styles';

type Props = { open: boolean; onOpenChange: (open: boolean) => void };

/** Placeholder of the record create / edit form (the form comes in Milestone 4-D). */
export function ComingSoonDialog({ open, onOpenChange }: Props) {
  const t = useTranslations('RecordList');
  const tCommon = useTranslations('Common');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel={tCommon('close')} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('comingSoonTitle')}</DialogTitle>
          <DialogDescription>{t('comingSoonBody')}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <button type="button" className={buttonClass} onClick={() => onOpenChange(false)}>
            {tCommon('close')}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

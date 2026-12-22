'use client';

import type { ObjectDetail, ObjectReference } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { type FormEvent, useId, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { apiRequest } from '@/lib/api-error';
import { localizedLabel } from '@/lib/labels';
import { referencesOf } from '@/lib/object-form';
import { buttonClass, inputClass, labelClass } from '../styles';

type Props = {
  object: ObjectDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted: () => void;
};

const dangerButtonClass =
  'inline-flex h-9 items-center justify-center whitespace-nowrap rounded-md border border-[#BA0517] bg-[#BA0517] px-4 text-[13px] font-semibold text-white hover:bg-[#8E030F] disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring';

/**
 * Delete custom object: the admin types the object's label to confirm (as in
 * Salesforce). A 409 OBJECT_IN_USE lists the fields of other objects that
 * still refer to it.
 */
export function DeleteObjectDialog({ object, open, onOpenChange, onDeleted }: Props) {
  const t = useTranslations('ObjectDetail');
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const ids = useId();
  const label = localizedLabel(object, locale);
  const [typed, setTyped] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [references, setReferences] = useState<ObjectReference[]>([]);
  const confirmed = typed.trim() === label;

  function reset(next: boolean) {
    if (!next) {
      setTyped('');
      setError(null);
      setReferences([]);
    }
    onOpenChange(next);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!confirmed || pending) return;
    setPending(true);
    setError(null);
    const result = await apiRequest<null>(
      'DELETE',
      `/metadata/objects/${encodeURIComponent(object.apiName)}`,
      { locale },
    );
    setPending(false);
    if (result.ok) {
      onDeleted();
      return;
    }
    const { error: failure } = result;
    setError(
      failure.code === 'NETWORK'
        ? tCommon('networkError')
        : (failure.message ?? tCommon('unknownError')),
    );
    setReferences(failure.code === 'OBJECT_IN_USE' ? referencesOf(failure.details) : []);
  }

  return (
    <Dialog open={open} onOpenChange={reset}>
      <DialogContent closeLabel={tCommon('close')} className="sm:max-w-md">
        <form onSubmit={onSubmit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{t('deleteTitle')}</DialogTitle>
            <DialogDescription>
              {t('deleteWarning', { label, apiName: object.apiName })}
            </DialogDescription>
          </DialogHeader>
          <div className={labelClass}>
            <label htmlFor={`${ids}-confirm`}>{t('deleteConfirmLabel', { label })}</label>
            <input
              id={`${ids}-confirm`}
              className={inputClass}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
            />
          </div>
          {error && (
            <div
              role="alert"
              data-testid="delete-object-error"
              className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-[13px] text-destructive"
            >
              <p className="m-0">{error}</p>
              {references.length > 0 && (
                <>
                  <p className="m-0 mt-1.5">{t('referencedBy')}</p>
                  <ul className="m-0 mt-1 list-disc pl-5">
                    {references.map((r) => (
                      <li key={`${r.objectApiName}.${r.fieldApiName}`}>
                        {t('referenceItem', {
                          object: locale === 'en' ? r.objectLabelEn : r.objectLabelJa,
                          field: locale === 'en' ? r.fieldLabelEn : r.fieldLabelJa,
                        })}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
          <DialogFooter>
            <button type="button" className={buttonClass} onClick={() => reset(false)}>
              {tCommon('cancel')}
            </button>
            <button type="submit" className={dangerButtonClass} disabled={!confirmed || pending}>
              {pending ? t('deleting') : t('delete')}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

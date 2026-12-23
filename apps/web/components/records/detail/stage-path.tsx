'use client';

import type { RecordDescribeField, RecordDetail } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { StatusMessage, type Status } from '@/components/setup/status-message';
import { buttonClass, cardClass, primaryButtonClass } from '@/components/setup/styles';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useRouter } from '@/i18n/navigation';
import { apiRequest } from '@/lib/api-error';
import { localizedLabel } from '@/lib/labels';
import {
  buildStagePath,
  CLOSED_STEP,
  closedStages,
  nextStageStep,
  type StageStep,
  stageUpdateBody,
} from '@/lib/record-detail';
import { cn } from '@/lib/utils';

type Props = {
  objectApiName: string;
  recordId: string;
  field: RecordDescribeField;
  stored: unknown;
  /** Object edit permission and the stage field is not read-only. */
  editable: boolean;
};

const STEP_COLORS: Record<StageStep['status'], string> = {
  complete: 'bg-[#3BA755] text-white',
  current: 'bg-[#0B5CAB] text-white',
  upcoming: 'bg-[#ECEBEA] text-[#3E3E3C]',
  won: 'bg-[#2E844A] text-white',
  lost: 'bg-[#BA0517] text-white',
};

/** Chevron shape: a notch on the left (except the first step), a point on the right (except the last). */
function chevron(index: number, count: number): string | undefined {
  const notch = index > 0 ? ', 12px 50%' : '';
  if (index === count - 1) {
    return index === 0 ? undefined : `polygon(0 0, 100% 0, 100% 100%, 0 100%${notch})`;
  }
  return `polygon(0 0, calc(100% - 12px) 0, 100% 50%, calc(100% - 12px) 100%, 0 100%${notch})`;
}

/**
 * Opportunity stage path (Salesforce "Path"): 見込み → 評価 → 提案 → 交渉 →
 * 成約/失注. Clicking a step only selects it; the button then reads
 * 「現在のフェーズに設定」 and saves it. With nothing selected the button is
 * 「フェーズを完了」 (next stage). The final step asks 成約 or 失注 in a dialog.
 * A won (green) / lost (red) opportunity marks no earlier step complete.
 */
export function StagePath({ objectApiName, recordId, field, stored, editable }: Props) {
  const t = useTranslations('StagePath');
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const router = useRouter();
  const path = buildStagePath(field, stored);
  const closedChoices = closedStages(field);
  const [selected, setSelected] = useState<string | null>(null);
  const [choosingClosed, setChoosingClosed] = useState(false);
  const [closedChoice, setClosedChoice] = useState<string>('');
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);

  const next = nextStageStep(path);
  const target = selected ?? next;
  const isCurrentStep = (step: StageStep) =>
    step.status === 'current' || (step.key === CLOSED_STEP && path.closed !== null);

  const stepLabel = (step: StageStep) => {
    if (step.value) return localizedLabel(step.value, locale);
    const closedValue = field.picklistValues.find((v) => v.apiName === path.current);
    return path.closed && closedValue ? localizedLabel(closedValue, locale) : t('closedStep');
  };
  const stageLabel = (apiName: string) => {
    const value = field.picklistValues.find((v) => v.apiName === apiName);
    return value ? localizedLabel(value, locale) : apiName;
  };

  function onStepClick(step: StageStep) {
    setStatus(null);
    // The current step (or the selected one again) clears the selection.
    if (selected === step.key || (isCurrentStep(step) && step.key !== CLOSED_STEP)) {
      setSelected(null);
      return;
    }
    setSelected(step.key);
  }

  async function save(stage: string) {
    setPending(true);
    setStatus(null);
    const result = await apiRequest<RecordDetail>(
      'PATCH',
      `/records/${encodeURIComponent(objectApiName)}/${encodeURIComponent(recordId)}`,
      { body: stageUpdateBody(stage), locale },
    );
    setPending(false);
    if (!result.ok) {
      setStatus({
        kind: 'error',
        text:
          result.error.code === 'NETWORK'
            ? tCommon('networkError')
            : (result.error.fieldErrors[`data.${field.apiName}`] ??
              result.error.message ??
              tCommon('unknownError')),
      });
      return;
    }
    setSelected(null);
    setChoosingClosed(false);
    setStatus({ kind: 'success', text: t('changed', { stage: stageLabel(stage) }) });
    router.refresh();
  }

  function onAction() {
    if (!target || pending) return;
    if (target === CLOSED_STEP) {
      setClosedChoice(path.closed ? (path.current ?? '') : (closedChoices[0]?.apiName ?? ''));
      setChoosingClosed(true);
      return;
    }
    void save(target);
  }

  const count = path.steps.length;
  return (
    <section className={`${cardClass} flex flex-col gap-3 px-5 py-4`} aria-label={t('title')}>
      <div className="flex flex-wrap items-center gap-3">
        <ol
          className="m-0 flex min-w-0 flex-[1_1_480px] list-none gap-1 p-0"
          data-testid="stage-path"
        >
          {path.steps.map((step, index) => {
            const isSelected = selected === step.key;
            const label = stepLabel(step);
            const content = (
              <>
                {step.status === 'complete' && (
                  <span aria-hidden="true" className="mr-1">
                    ✓
                  </span>
                )}
                <span className="truncate">{label}</span>
                {step.status === 'complete' && <span className="sr-only">{t('complete')}</span>}
              </>
            );
            const className = cn(
              'flex h-8 w-full items-center justify-center px-4 text-[13px] font-semibold',
              STEP_COLORS[step.status],
              isSelected && 'bg-[#032D60] text-white',
            );
            return (
              <li
                key={step.key}
                className="min-w-0 flex-1"
                data-status={step.status}
                data-selected={isSelected || undefined}
                style={{ clipPath: chevron(index, count) }}
              >
                {editable ? (
                  <button
                    type="button"
                    className={cn(
                      className,
                      'cursor-pointer hover:brightness-95 focus-visible:underline',
                    )}
                    aria-pressed={isSelected}
                    aria-current={isCurrentStep(step) ? 'step' : undefined}
                    onClick={() => onStepClick(step)}
                    disabled={pending}
                  >
                    {content}
                  </button>
                ) : (
                  <span
                    className={className}
                    aria-current={isCurrentStep(step) ? 'step' : undefined}
                  >
                    {content}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
        {editable && target && (
          <button
            type="button"
            className={primaryButtonClass}
            onClick={onAction}
            disabled={pending}
          >
            {pending ? tCommon('saving') : selected ? t('markCurrent') : t('markComplete')}
          </button>
        )}
      </div>
      <StatusMessage status={status} />

      <Dialog open={choosingClosed} onOpenChange={(open) => !pending && setChoosingClosed(open)}>
        <DialogContent closeLabel={tCommon('close')} className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('closeTitle')}</DialogTitle>
            <DialogDescription>{t('closeDescription')}</DialogDescription>
          </DialogHeader>
          <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
            <legend className="sr-only">{t('closeTitle')}</legend>
            {closedChoices.map((value) => (
              <label key={value.apiName} className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="closed-stage"
                  value={value.apiName}
                  checked={closedChoice === value.apiName}
                  onChange={() => setClosedChoice(value.apiName)}
                />
                {localizedLabel(value, locale)}
              </label>
            ))}
          </fieldset>
          {status?.kind === 'error' && (
            <p
              role="alert"
              className="m-0 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-[13px] text-destructive"
            >
              {status.text}
            </p>
          )}
          <DialogFooter>
            <button
              type="button"
              className={buttonClass}
              onClick={() => setChoosingClosed(false)}
              disabled={pending}
            >
              {tCommon('cancel')}
            </button>
            <button
              type="button"
              className={primaryButtonClass}
              onClick={() => closedChoice && void save(closedChoice)}
              disabled={pending || !closedChoice}
            >
              {pending ? tCommon('saving') : tCommon('save')}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

'use client';

import { FIELD_TYPES, type FieldTypeKey, type ObjectDetail } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { type KeyboardEvent, useId, useRef, useState } from 'react';
import { fieldTypeAvailability, WIZARD_TYPE_ORDER } from '@/lib/field-form';
import { cn } from '@/lib/utils';

type Props = {
  object: ObjectDetail;
  value: FieldTypeKey;
  onChange: (type: FieldTypeKey) => void;
};

/**
 * Step 1: the 24 field types as radio cards (WAI-ARIA radio group).
 * Arrow keys move focus between cards and select the enabled ones; disabled
 * cards can still be focused so their reason (aria-describedby) is read out,
 * but cannot be selected. Home / End jump to the first / last card.
 */
export function TypeStep({ object, value, onChange }: Props) {
  const t = useTranslations('FieldWizard');
  const locale = useLocale();
  const ids = useId();
  const lang = locale === 'en' ? 'en' : 'ja';
  const refs = useRef<(HTMLDivElement | null)[]>([]);

  const cards = WIZARD_TYPE_ORDER.map((type) => ({
    type,
    def: FIELD_TYPES[type],
    availability: fieldTypeAvailability(type, object),
  }));
  const selectedIndex = Math.max(
    0,
    cards.findIndex((c) => c.type === value),
  );
  // The card that takes Tab focus (roving tabindex): the selected one, or the last one focused.
  const [focusIndex, setFocusIndex] = useState(selectedIndex);

  function moveTo(index: number) {
    const next = (index + cards.length) % cards.length;
    setFocusIndex(next);
    refs.current[next]?.focus();
    const card = cards[next]!;
    if (!card.availability.disabled) onChange(card.type);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>, index: number) {
    const card = cards[index]!;
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        event.preventDefault();
        moveTo(index + 1);
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
        event.preventDefault();
        moveTo(index - 1);
        break;
      case 'Home':
        event.preventDefault();
        moveTo(0);
        break;
      case 'End':
        event.preventDefault();
        moveTo(cards.length - 1);
        break;
      case ' ':
      case 'Enter':
        event.preventDefault();
        if (!card.availability.disabled) onChange(card.type);
        break;
      default:
        break;
    }
  }

  return (
    <>
      <p id={`${ids}-desc`} className="m-0 text-sm text-[#3E3E3C]">
        {t('step1Desc')}
      </p>
      <div
        role="radiogroup"
        aria-label={t('typeGroup')}
        aria-describedby={`${ids}-desc`}
        className="grid grid-cols-[repeat(auto-fit,minmax(300px,1fr))] gap-2"
        data-testid="field-type-list"
      >
        {cards.map((card, index) => {
          const checked = card.type === value;
          const disabled = card.availability.disabled;
          const descId = `${ids}-${card.type}-desc`;
          const reasonId = `${ids}-${card.type}-reason`;
          const labelId = `${ids}-${card.type}-label`;
          return (
            <div
              key={card.type}
              ref={(el) => {
                refs.current[index] = el;
              }}
              role="radio"
              aria-checked={checked}
              aria-labelledby={labelId}
              aria-disabled={disabled || undefined}
              aria-describedby={disabled ? `${reasonId} ${descId}` : descId}
              tabIndex={index === focusIndex ? 0 : -1}
              data-testid={`field-type-${card.type}`}
              onClick={() => {
                setFocusIndex(index);
                if (!disabled) onChange(card.type);
              }}
              onKeyDown={(e) => onKeyDown(e, index)}
              onFocus={() => setFocusIndex(index)}
              className={cn(
                'flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2.5 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
                checked
                  ? 'border-primary bg-[#E8F0FA]'
                  : 'border-[#DDDBDA] bg-white hover:bg-muted',
                disabled && 'cursor-not-allowed bg-[#F3F3F3] opacity-70 hover:bg-[#F3F3F3]',
              )}
            >
              <span
                aria-hidden
                className={cn(
                  'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border',
                  checked ? 'border-primary' : 'border-[#A8A8A8]',
                )}
              >
                {checked && <span className="size-2 rounded-full bg-primary" />}
              </span>
              <span className="flex flex-col gap-0.5">
                <span id={labelId} className="text-sm font-semibold">
                  {card.def.label[lang]}
                </span>
                <span id={descId} className="text-xs text-muted-foreground">
                  {card.def.description[lang]}
                </span>
                {card.availability.disabled && (
                  <span id={reasonId} className="text-xs text-[#92400E]">
                    {t(`disabled.${card.availability.reason}`)}
                  </span>
                )}
              </span>
            </div>
          );
        })}
      </div>
    </>
  );
}

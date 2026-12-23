import { useTranslations } from 'next-intl';

/**
 * (i) next to a field label: shows the field's help text on hover and
 * keyboard focus. The text is also in a hidden element with `id`, so an input
 * can point at it with aria-describedby. Used by the record form and page.
 */
export function HelpTip({ id, text }: { id: string; text: string }) {
  const t = useTranslations('RecordForm');
  return (
    <span className="group relative inline-flex">
      <button
        type="button"
        className="inline-flex size-4 items-center justify-center rounded-full border border-[#706E6B] text-[10px] font-bold leading-none text-[#706E6B] hover:border-primary hover:text-primary focus-visible:outline-2 focus-visible:outline-ring"
        aria-label={t('help')}
        aria-describedby={`${id}-tip`}
      >
        i
      </button>
      <span
        id={`${id}-tip`}
        role="tooltip"
        className="pointer-events-none invisible absolute bottom-full left-1/2 z-50 mb-1.5 w-64 -translate-x-1/2 rounded-md bg-[#032D60] px-2.5 py-2 text-xs font-normal leading-relaxed text-white opacity-0 shadow-lg transition-opacity group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100"
      >
        {text}
      </span>
      <span id={id} className="sr-only">
        {text}
      </span>
    </span>
  );
}

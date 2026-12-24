/** Prototype ("Enterprise Classic") control styles shared by the Setup screens. */

export const buttonClass =
  'inline-flex h-9 items-center justify-center whitespace-nowrap rounded-md border border-input bg-white px-3.5 text-[13px] text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring';

export const primaryButtonClass =
  'inline-flex h-9 items-center justify-center whitespace-nowrap rounded-md border border-primary bg-primary px-4 text-[13px] font-semibold text-primary-foreground hover:bg-[#08427A] disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring';

export const dangerButtonClass =
  'inline-flex h-9 items-center justify-center whitespace-nowrap rounded-md border border-[#BA0517] bg-[#BA0517] px-4 text-[13px] font-semibold text-white hover:bg-[#8E030F] disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring';

/** Buttons inside table rows and list items. */
export const smallButtonClass =
  'inline-flex h-7 items-center whitespace-nowrap rounded border border-input bg-white px-2 text-xs hover:bg-muted';

export const inputClass =
  'h-[38px] w-full rounded-md border border-[#A8A8A8] bg-white px-2.5 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring aria-invalid:border-destructive';

/** Radix Select trigger with the same look as `inputClass`. */
export const selectTriggerClass =
  'h-[38px] w-full rounded-md border-[#A8A8A8] bg-white px-2.5 text-sm data-[size=default]:h-[38px]';

export const labelClass = 'flex flex-col gap-1.5 text-[13px] text-[#3E3E3C]';

export const cardClass = 'rounded-lg border border-[#DDDBDA] bg-card';

export const tableClass =
  'w-full border-collapse text-sm [&_td]:border-b [&_td]:border-[#E5E5E5] [&_td]:px-3 [&_td]:py-2.5 [&_th]:border-b [&_th]:border-[#E5E5E5] [&_th]:px-3 [&_th]:py-2.5 [&_th]:text-left [&_thead_th]:bg-[#F3F3F3] [&_thead_th]:text-xs [&_thead_th]:font-semibold [&_thead_th]:text-[#3E3E3C]';

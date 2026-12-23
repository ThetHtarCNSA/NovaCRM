import type { RecordObjectDescribe } from '@novacrm/shared';
import { useLocale } from 'next-intl';
import { localizedLabel } from '@/lib/labels';

const DEFAULT_COLOR = '#0B5CAB';
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/** Square object icon with the label's first letter in the object's color (prototype). */
export function ObjectIcon({
  describe,
}: {
  describe: Pick<RecordObjectDescribe, 'color' | 'labelJa' | 'labelEn'>;
}) {
  const locale = useLocale();
  const color = describe.color && HEX_COLOR.test(describe.color) ? describe.color : DEFAULT_COLOR;
  const initial = Array.from(localizedLabel(describe, locale))[0]?.toUpperCase() ?? '';
  return (
    <span
      aria-hidden="true"
      className="flex size-10 shrink-0 items-center justify-center rounded-md text-lg font-bold text-white"
      style={{ backgroundColor: color }}
    >
      {initial}
    </span>
  );
}

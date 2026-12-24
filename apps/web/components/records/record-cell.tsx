import type { RecordDescribeField, RecordDetail } from '@novacrm/shared';
import { useLocale } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { listCell } from '@/lib/record-list';
import { FormulaError } from './detail/field-value';

type Props = {
  objectApiName: string;
  record: Pick<RecordDetail, 'id' | 'name' | 'fields'>;
  field: Pick<RecordDescribeField, 'apiName' | 'type' | 'isNameField' | 'relatedObject'>;
};

/** One cell of a record table (list view and related lists). */
export function RecordCell({ objectApiName, record, field }: Props) {
  const locale = useLocale();
  const cell = listCell(objectApiName, record, field);
  switch (cell.kind) {
    case 'empty':
      return null;
    case 'record':
      return (
        <Link href={cell.href} className="text-primary hover:underline">
          {cell.text}
        </Link>
      );
    case 'external':
      return (
        <a
          href={cell.href}
          className="text-primary hover:underline"
          {...(field.type === 'url' ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
        >
          {cell.text}
        </a>
      );
    case 'text':
      return cell.text;
    case 'error':
      return <FormulaError text={cell.text} message={cell.message} locale={locale} />;
  }
}

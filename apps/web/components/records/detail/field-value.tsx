import type { RecordDescribeField, RecordDetail } from '@novacrm/shared';
import { useLocale } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { listCell } from '@/lib/record-list';
import { sanitizeRichTextForDisplay } from '@/lib/rich-text';

type Props = {
  objectApiName: string;
  record: Pick<RecordDetail, 'id' | 'name' | 'fields'>;
  field: Pick<RecordDescribeField, 'apiName' | 'type' | 'isNameField' | 'relatedObject'>;
};

/**
 * One field value on the record page: the record name as text, lookups as
 * links to the related record (when readable), URLs (new tab) and emails
 * (mailto:) as links, rich text as sanitised HTML, everything else as the
 * API's display value with its line breaks kept. Encrypted text is already
 * masked by the API for profiles without "View Encrypted Data".
 */
export function FieldValue({ objectApiName, record, field }: Props) {
  const locale = useLocale();
  if (field.isNameField) return <span className="whitespace-pre-wrap">{record.name}</span>;
  if (field.type === 'rich_text_area') {
    const html = sanitizeRichTextForDisplay(record.fields[field.apiName]?.value);
    if (html === '') return null;
    return (
      <div
        className="rich-text-display break-words [&_a]:text-primary [&_a]:underline [&_blockquote]:border-l-4 [&_blockquote]:pl-3 [&_h1]:text-lg [&_h1]:font-bold [&_h2]:text-base [&_h2]:font-bold [&_h3]:font-bold [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-1 [&_ul]:list-disc [&_ul]:pl-5"
        // Sanitised with the API's allow-list (lib/rich-text.ts).
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  }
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
          className="break-all text-primary hover:underline"
          {...(field.type === 'url' ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
        >
          {cell.text}
        </a>
      );
    case 'text':
      return <span className="whitespace-pre-wrap break-words">{cell.text}</span>;
    case 'error':
      return <FormulaError text={cell.text} message={cell.message} locale={locale} />;
  }
}

/** "#Error!" of a formula field, with the reason on hover (and for screen readers). */
export function FormulaError({
  text,
  message,
  locale,
}: {
  text: string;
  message: { ja: string; en: string };
  locale: string;
}) {
  const reason = locale === 'en' ? message.en : message.ja;
  return (
    <span className="font-semibold text-destructive" title={reason} data-testid="formula-error">
      {text}
      <span className="sr-only"> ({reason})</span>
    </span>
  );
}

'use client';

import Link from '@tiptap/extension-link';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { useTranslations } from 'next-intl';
import { type ReactNode, useEffect } from 'react';

type Props = {
  id: string;
  labelId: string;
  /** HTML ('' when blank). */
  value: string;
  onChange: (html: string) => void;
  disabled: boolean;
  invalid: boolean;
  describedBy: string | undefined;
  lines: number;
};

/** Only http(s) and mailto links (the API's sanitiser keeps no other scheme). */
const SAFE_LINK = /^(https?:\/\/|mailto:)\S+$/i;

/**
 * Text Area (Rich): a TipTap (ProseMirror) editor with bold, italic, bullet /
 * numbered lists and links. ProseMirror handles IME composition, so Japanese
 * input is not broken by re-renders. The HTML is sanitised again by the API
 * on save (sanitize-html allow-list), so the editor is not a security
 * boundary. The value is read once: the form remounts the editor to reset it.
 */
export function RichTextInput({
  id,
  labelId,
  value,
  onChange,
  disabled,
  invalid,
  describedBy,
  lines,
}: Props) {
  const t = useTranslations('RecordForm');
  // Attributes of the editable element (ProseMirror), updated when the error changes.
  const attributes = (): Record<string, string> => ({
    id,
    role: 'textbox',
    'aria-multiline': 'true',
    'aria-labelledby': labelId,
    ...(describedBy ? { 'aria-describedby': describedBy } : {}),
    ...(invalid ? { 'aria-invalid': 'true' } : {}),
    class:
      'px-2.5 py-2 text-sm leading-relaxed outline-none [&_a]:text-primary [&_a]:underline [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-1 [&_ul]:list-disc [&_ul]:pl-6',
    style: `min-height: ${lines * 1.6 + 1}rem`,
  });
  const editor = useEditor({
    // Next.js renders on the server first: create the editor in the browser only.
    immediatelyRender: false,
    editable: !disabled,
    extensions: [
      StarterKit.configure({
        heading: false,
        code: false,
        codeBlock: false,
        horizontalRule: false,
        blockquote: false,
        link: false,
      }),
      Link.configure({
        openOnClick: false,
        autolink: true,
        defaultProtocol: 'https',
        isAllowedUri: (url) => SAFE_LINK.test(url),
        HTMLAttributes: { target: null, rel: 'noopener noreferrer' },
      }),
    ],
    content: value,
    editorProps: { attributes: attributes() },
    // Only the user's own changes: the editor may rewrite the stored HTML on mount
    // (attribute order, <b> → <strong>), which must not count as a change.
    onUpdate: ({ editor: e }) => {
      if (e.isFocused) onChange(e.isEmpty ? '' : e.getHTML());
    },
  });

  useEffect(() => {
    editor?.setEditable(!disabled);
  }, [editor, disabled]);

  useEffect(() => {
    editor?.setOptions({ editorProps: { attributes: attributes() } });
    // attributes() only reads these props.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, invalid, describedBy]);

  const active = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e?.isActive('bold') ?? false,
      italic: e?.isActive('italic') ?? false,
      bulletList: e?.isActive('bulletList') ?? false,
      orderedList: e?.isActive('orderedList') ?? false,
      link: e?.isActive('link') ?? false,
    }),
  });

  function editLink() {
    if (!editor) return;
    const current = (editor.getAttributes('link').href as string | undefined) ?? 'https://';
    const url = window.prompt(t('richLinkPrompt'), current);
    if (url === null) return;
    const chain = editor.chain().focus().extendMarkRange('link');
    if (url.trim() === '') chain.unsetLink().run();
    else if (SAFE_LINK.test(url.trim())) chain.setLink({ href: url.trim() }).run();
    else window.alert(t('richLinkInvalid'));
  }

  const button = (label: string, pressed: boolean, onClick: () => void, icon: ReactNode) => (
    <button
      type="button"
      className={`inline-flex size-7 items-center justify-center rounded text-sm hover:bg-muted ${pressed ? 'bg-[#E3EDF9] text-primary' : ''}`}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled || !editor}
      // Keep the selection in the editor.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {icon}
    </button>
  );

  return (
    <div
      className={`overflow-hidden rounded-md border bg-white focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-ring ${invalid ? 'border-destructive' : 'border-[#A8A8A8]'} ${disabled ? 'bg-[#F3F3F3]' : ''}`}
      data-testid={`rich-${id}`}
    >
      <div
        role="toolbar"
        aria-label={t('richToolbar')}
        className="flex gap-0.5 border-b border-[#E5E5E5] bg-[#FAFAF9] px-1.5 py-1"
      >
        {button(
          t('richBold'),
          active?.bold ?? false,
          () => editor?.chain().focus().toggleBold().run(),
          <b>B</b>,
        )}
        {button(
          t('richItalic'),
          active?.italic ?? false,
          () => editor?.chain().focus().toggleItalic().run(),
          <i className="font-serif">I</i>,
        )}
        {button(
          t('richBulletList'),
          active?.bulletList ?? false,
          () => editor?.chain().focus().toggleBulletList().run(),
          <span aria-hidden="true">•≡</span>,
        )}
        {button(
          t('richOrderedList'),
          active?.orderedList ?? false,
          () => editor?.chain().focus().toggleOrderedList().run(),
          <span aria-hidden="true">1.</span>,
        )}
        {button(t('richLink'), active?.link ?? false, editLink, <span aria-hidden="true">🔗</span>)}
      </div>
      <EditorContent editor={editor} />
    </div>
  );
}

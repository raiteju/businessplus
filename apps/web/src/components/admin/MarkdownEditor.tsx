'use client';

/**
 * @businessplus/web -- MarkdownEditor
 *
 * Client Component wrapping @mdxeditor/editor. Curated toolbar:
 * undo/redo, block-type (H1-H6, paragraph, quote), bold/italic/
 * underline, lists (bullet/numbered), link, image, table, thematic
 * break, code block. Storage format is Markdown -- MDXEditor's
 * native format -- so the string this component produces is the
 * same string the public renderer (react-markdown + remark-gfm)
 * consumes. No HTML round-trip, no sanitizer drift.
 *
 * ---------------------------------------------------------------------
 * WHY THIS WRAPS @mdxeditor/editor AND NOT A DIFFERENT LIBRARY
 * ---------------------------------------------------------------------
 *
 *   The wire contract's `bodyMarkdown` field is a raw Markdown
 *   string (see shared-types/page.ts "WHY MARKDOWN"). TipTap,
 *   Lexical, Quill, TinyMCE, and CKEditor all store HTML and treat
 *   Markdown as a serialization afterthought -- each one would
 *   require a custom serializer, a sanitizer on the public
 *   renderer, or both. MDXEditor is the only mainstream editor
 *   where Markdown is the native storage format. The 300KB cost is
 *   paid only on the two admin routes that mount this component;
 *   the public bundle is untouched.
 *
 * ---------------------------------------------------------------------
 * WHY THIS IS LOADED VIA next/dynamic ssr:false FROM THE CALLER
 * ---------------------------------------------------------------------
 *
 *   MDXEditor depends on Lexical, which touches `document` during
 *   module initialization. Server-rendering it throws. The caller
 *   (PageForm) imports this file through
 *   `dynamic(() => import('./MarkdownEditor'), { ssr: false })` --
 *   that is the ONLY correct place to declare the ssr:false flag in
 *   Next.js 15+ (declaring it on a Server Component throws at build
 *   time). This file itself does NOT call next/dynamic internally,
 *   because doing so would force a second file (an "Inner" wrapper)
 *   for no benefit.
 *
 *   The consequence: a brief "Loading editor..." state on first
 *   paint of the admin edit/new pages. Acceptable for an admin
 *   tool; unacceptable for a public page. This component is never
 *   rendered on a public route.
 *
 * ---------------------------------------------------------------------
 * CONTROLLED-ISH -- `markdown` IS THE INITIAL VALUE, NOT A LIVE SYNC
 * ---------------------------------------------------------------------
 *
 *   MDXEditor's `markdown` prop sets the editor's initial content
 *   and is NOT re-applied when the prop changes. That is intentional
 *   and matches PageForm's "seed state once from `initial`" pattern
 *   (see PageForm.tsx "LOCAL STATE IS INITIALIZED FROM `initial`
 *   ONCE"). If a future flow needs to programmatically REPLACE the
 *   editor contents (e.g. a "load from template" button), remount
 *   the component with a new `key` -- do NOT expect the `markdown`
 *   prop to hot-swap.
 *
 *   `onChange` fires on every keystroke and yields the current
 *   Markdown string. PageForm's `setBodyMarkdown` receives it
 *   verbatim.
 */

import {
  MDXEditor,
  headingsPlugin,
  listsPlugin,
  quotePlugin,
  thematicBreakPlugin,
  markdownShortcutPlugin,
  linkPlugin,
  linkDialogPlugin,
  imagePlugin,
  tablePlugin,
  codeBlockPlugin,
  codeMirrorPlugin,
  toolbarPlugin,
  UndoRedo,
  BoldItalicUnderlineToggles,
  BlockTypeSelect,
  ListsToggle,
  CreateLink,
  InsertImage,
  InsertTable,
  InsertThematicBreak,
  InsertCodeBlock,
  Separator,
} from '@mdxeditor/editor';

import '@mdxeditor/editor/style.css';

import styles from './MarkdownEditor.module.css';

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

export interface MarkdownEditorProps {
  /**
   * The initial Markdown content. See the file header note about
   * "initial value, not live sync".
   */
  readonly value: string;

  /**
   * Fires on every edit. Argument is the full current Markdown
   * string -- not a diff, not an event. Feed it straight into a
   * `setState`.
   */
  readonly onChange: (markdown: string) => void;

  /**
   * Placeholder shown when the editor is empty. Optional.
   */
  readonly placeholder?: string;

  /**
   * When true, the editor is read-only and non-interactive. Used
   * by PageForm while another action (publish/rename/delete) is
   * in flight, to prevent the user from typing into a document
   * that is about to be transitioned.
   */
  readonly disabled?: boolean;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function MarkdownEditor({
  value,
  onChange,
  placeholder,
  disabled = false,
}: MarkdownEditorProps) {
  return (
    <div
      className={styles.wrapper}
      data-disabled={disabled ? 'true' : undefined}
    >
      <MDXEditor
        markdown={value}
        onChange={onChange}
        placeholder={placeholder}
        readOnly={disabled}
        className={styles.editor}
        contentEditableClassName={styles.contentEditable}
        plugins={[
          headingsPlugin(),
          listsPlugin(),
          quotePlugin(),
          thematicBreakPlugin(),
          linkPlugin(),
          linkDialogPlugin(),
          imagePlugin(),
          tablePlugin(),
          codeBlockPlugin({ defaultCodeBlockLanguage: 'text' }),
          codeMirrorPlugin({
            codeBlockLanguages: {
              text: 'Plain',
              js: 'JavaScript',
              ts: 'TypeScript',
              tsx: 'TSX',
              jsx: 'JSX',
              css: 'CSS',
              html: 'HTML',
              json: 'JSON',
              bash: 'Bash',
              sh: 'Shell',
            },
          }),
          markdownShortcutPlugin(),
          toolbarPlugin({
            toolbarContents: () => (
              <>
                <UndoRedo />
                <Separator />
                <BlockTypeSelect />
                <Separator />
                <BoldItalicUnderlineToggles />
                <Separator />
                <ListsToggle />
                <Separator />
                <CreateLink />
                <InsertImage />
                <InsertTable />
                <InsertThematicBreak />
                <InsertCodeBlock />
              </>
            ),
          }),
        ]}
      />
    </div>
  );
}
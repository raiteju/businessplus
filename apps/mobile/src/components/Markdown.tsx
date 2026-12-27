import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import type { ReactNode } from 'react';
import { Linking, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';

import { WEB_ORIGIN } from '@/lib/config';
import { infoHref } from '@/lib/pages';
import { colors } from '@/theme';

/**
 * Renders the Markdown of a CMS page (the same text the website shows
 * through react-markdown + remark-gfm) as native views.
 *
 * Safety: nothing is ever turned into HTML or run. Unknown syntax and
 * raw HTML are shown as plain text, and links only open for http(s),
 * mailto and tel addresses; anything else is shown as text.
 *
 * Supported: headings, paragraphs, bold, italic (*text*), inline code, links,
 * bare e-mail and https addresses, bullet and numbered lists, quotes,
 * pipe tables, code blocks and horizontal rules — everything the seeded
 * pages and a normal admin edit use.
 */

type Block =
  | { type: 'heading'; level: number; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'quote'; text: string }
  | { type: 'list'; ordered: boolean; start: number; items: string[] }
  | { type: 'table'; header: string[]; rows: string[][] }
  | { type: 'code'; text: string }
  | { type: 'rule' };

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const BULLET = /^\s*[-*+]\s+(.*)$/;
const ORDERED = /^\s*(\d+)[.)]\s+(.*)$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split('|').map((cell) => cell.trim());
}

function parseBlocks(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;

  const isBlockStart = (line: string, next: string | undefined) =>
    HEADING.test(line) ||
    BULLET.test(line) ||
    ORDERED.test(line) ||
    RULE.test(line) ||
    line.trimStart().startsWith('>') ||
    line.trimStart().startsWith('```') ||
    (line.includes('|') && next !== undefined && TABLE_SEPARATOR.test(next));

  while (i < lines.length) {
    const line = lines[i] ?? '';
    const next = lines[i + 1];

    if (!line.trim()) {
      i += 1;
      continue;
    }

    if (line.trimStart().startsWith('```')) {
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? '').trimStart().startsWith('```')) {
        code.push(lines[i] ?? '');
        i += 1;
      }
      i += 1; // closing fence
      blocks.push({ type: 'code', text: code.join('\n') });
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1]?.length ?? 2, text: heading[2] ?? '' });
      i += 1;
      continue;
    }

    if (RULE.test(line)) {
      blocks.push({ type: 'rule' });
      i += 1;
      continue;
    }

    if (line.includes('|') && next !== undefined && TABLE_SEPARATOR.test(next)) {
      const header = splitRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && (lines[i] ?? '').includes('|') && (lines[i] ?? '').trim()) {
        rows.push(splitRow(lines[i] ?? ''));
        i += 1;
      }
      blocks.push({ type: 'table', header, rows });
      continue;
    }

    if (line.trimStart().startsWith('>')) {
      const parts: string[] = [];
      while (i < lines.length && (lines[i] ?? '').trimStart().startsWith('>')) {
        parts.push((lines[i] ?? '').trimStart().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push({ type: 'quote', text: parts.join(' ').trim() });
      continue;
    }

    const bullet = BULLET.exec(line);
    const ordered = ORDERED.exec(line);
    if (bullet || ordered) {
      const isOrdered = !bullet;
      const items: string[] = [];
      const start = ordered ? Number(ordered[1]) || 1 : 1;
      while (i < lines.length) {
        const current = lines[i] ?? '';
        const match = isOrdered ? ORDERED.exec(current) : BULLET.exec(current);
        if (match) {
          items.push((isOrdered ? match[2] : match[1]) ?? '');
          i += 1;
        } else if (current.trim() && /^\s{2,}/.test(current) && items.length > 0) {
          // Continuation line of the previous item.
          items[items.length - 1] = `${items[items.length - 1]} ${current.trim()}`;
          i += 1;
        } else {
          break;
        }
      }
      blocks.push({ type: 'list', ordered: isOrdered, start, items });
      continue;
    }

    const text: string[] = [line.trim()];
    i += 1;
    while (i < lines.length && (lines[i] ?? '').trim() && !isBlockStart(lines[i] ?? '', lines[i + 1])) {
      text.push((lines[i] ?? '').trim());
      i += 1;
    }
    blocks.push({ type: 'paragraph', text: text.join(' ') });
  }

  return blocks;
}

// ─────────────────────────────────────────────────────────────────────────────
// Links
// ─────────────────────────────────────────────────────────────────────────────

/** Opens a link the way the website would, or does nothing for unsafe ones. */
export function openMarkdownLink(href: string): void {
  const url = href.trim();
  if (!url || url === '#') return;

  if (url.startsWith('/') && !url.startsWith('//')) {
    // A page on the website: show it in the app when it is a CMS page,
    // otherwise the info screen offers to open it on the website.
    const path = url.split(/[?#]/)[0]?.replace(/^\/+|\/+$/g, '') ?? '';
    if (path) router.push(infoHref(path));
    return;
  }
  if (/^https?:\/\//i.test(url)) {
    void WebBrowser.openBrowserAsync(url);
    return;
  }
  if (/^(mailto|tel):/i.test(url)) {
    void Linking.openURL(url).catch(() => undefined);
  }
}

/** Website address for a path, for "Open on website". */
export function websiteUrl(path: string): string {
  return `${WEB_ORIGIN}/${path.replace(/^\/+/, '')}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Inline text
// ─────────────────────────────────────────────────────────────────────────────

// Underscore emphasis is left out on purpose: it would wrongly italicise
// words like snake_case names and e-mail addresses.
const INLINE = /(\*\*[^*]+?\*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+(?:\s+"[^"]*")?\)|\*[^*\s][^*]*?\*)/;
const AUTOLINK = /(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"]|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/;

function Link({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Text style={styles.link} onPress={() => openMarkdownLink(href)} accessibilityRole="link">
      {children}
    </Text>
  );
}

function autolink(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  text.split(AUTOLINK).forEach((part, i) => {
    if (!part) return;
    if (i % 2 === 1) {
      const href = part.includes('@') && !/^https?:/i.test(part) ? `mailto:${part}` : part;
      out.push(
        <Link key={`${key}-a${i}`} href={href}>
          {part}
        </Link>,
      );
    } else {
      out.push(part);
    }
  });
  return out;
}

function inline(text: string, key = 'i'): ReactNode[] {
  const out: ReactNode[] = [];
  text.split(INLINE).forEach((part, i) => {
    if (!part) return;
    const k = `${key}-${i}`;
    if (i % 2 === 0) {
      out.push(...autolink(part, k));
    } else if (part.startsWith('**')) {
      out.push(
        <Text key={k} style={styles.bold}>
          {inline(part.slice(2, -2), k)}
        </Text>,
      );
    } else if (part.startsWith('`')) {
      out.push(
        <Text key={k} style={styles.code}>
          {part.slice(1, -1)}
        </Text>,
      );
    } else if (part.startsWith('[')) {
      const m = /^\[([^\]]+)\]\(([^)\s]+)/.exec(part);
      const label = m?.[1] ?? part;
      const href = m?.[2] ?? '';
      out.push(
        href && href !== '#' ? (
          <Link key={k} href={href}>
            {label}
          </Link>
        ) : (
          label
        ),
      );
    } else {
      out.push(
        <Text key={k} style={styles.italic}>
          {inline(part.slice(1, -1), k)}
        </Text>,
      );
    }
  });
  return out;
}

// ─────────────────────────────────────────────────────────────────────────────
// Blocks
// ─────────────────────────────────────────────────────────────────────────────

const MONO = Platform.select({ ios: 'Menlo', default: 'monospace' });

const HEADING_STYLE = [undefined, 'h1', 'h2', 'h3', 'h4', 'h4', 'h4'] as const;

export function Markdown({ source }: { source: string }) {
  const blocks = parseBlocks(source);
  return (
    <View style={styles.root}>
      {blocks.map((block, b) => {
        const key = `b${b}`;
        switch (block.type) {
          case 'heading':
            return (
              <Text key={key} style={styles[HEADING_STYLE[block.level] ?? 'h4']} accessibilityRole="header">
                {inline(block.text, key)}
              </Text>
            );
          case 'paragraph':
            return (
              <Text key={key} style={styles.p}>
                {inline(block.text, key)}
              </Text>
            );
          case 'quote':
            return (
              <View key={key} style={styles.quote}>
                <Text style={styles.quoteText}>{inline(block.text, key)}</Text>
              </View>
            );
          case 'list':
            return (
              <View key={key} style={styles.list}>
                {block.items.map((item, n) => (
                  <View key={`${key}-${n}`} style={styles.listRow}>
                    <Text style={[styles.marker, block.ordered && styles.markerNumber]}>
                      {block.ordered ? `${block.start + n}.` : '•'}
                    </Text>
                    <Text style={styles.listText}>{inline(item, `${key}-${n}`)}</Text>
                  </View>
                ))}
              </View>
            );
          case 'table':
            return (
              <View key={key} style={styles.table}>
                {[block.header, ...block.rows].map((row, r) => (
                  <View key={`${key}-${r}`} style={[styles.tableRow, r > 0 && styles.tableDivider, r === 0 && styles.tableHead]}>
                    {block.header.map((_, c) => (
                      <Text key={c} style={[styles.cell, r === 0 && styles.headCell]}>
                        {inline(row[c] ?? '', `${key}-${r}-${c}`)}
                      </Text>
                    ))}
                  </View>
                ))}
              </View>
            );
          case 'code':
            return (
              <ScrollView key={key} horizontal style={styles.codeBlock} contentContainerStyle={styles.codeContent}>
                <Text style={styles.codeText}>{block.text}</Text>
              </ScrollView>
            );
          case 'rule':
            return <View key={key} style={styles.rule} />;
        }
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 14 },
  h1: { fontSize: 24, lineHeight: 30, fontWeight: '700', color: colors.text, marginTop: 8 },
  h2: { fontSize: 20, lineHeight: 26, fontWeight: '700', color: colors.text, marginTop: 10 },
  h3: { fontSize: 17, lineHeight: 24, fontWeight: '700', color: colors.text, marginTop: 6 },
  h4: { fontSize: 15, lineHeight: 22, fontWeight: '700', color: colors.text, marginTop: 4 },
  p: { fontSize: 15, lineHeight: 23, color: colors.textSecondary },
  bold: { fontWeight: '700', color: colors.text },
  italic: { fontStyle: 'italic' },
  code: { fontFamily: MONO, fontSize: 14, color: colors.text, backgroundColor: colors.surfaceSubtle },
  link: { color: colors.primary, fontWeight: '500' },
  quote: {
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderLeftWidth: 3,
    borderLeftColor: colors.primary,
    borderRadius: 8,
    backgroundColor: colors.primarySoft,
  },
  quoteText: { fontSize: 15, lineHeight: 22, color: colors.label },
  list: { gap: 8 },
  listRow: { flexDirection: 'row', gap: 10 },
  marker: { width: 12, fontSize: 15, lineHeight: 23, color: colors.primary, textAlign: 'center' },
  markerNumber: { width: 22, textAlign: 'right' },
  listText: { flex: 1, fontSize: 15, lineHeight: 23, color: colors.textSecondary },
  table: { borderWidth: 1, borderColor: colors.borderSubtle, borderRadius: 12, overflow: 'hidden' },
  tableRow: { flexDirection: 'row' },
  tableHead: { backgroundColor: colors.surfaceSubtle },
  tableDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderSubtle },
  cell: { flex: 1, paddingVertical: 10, paddingHorizontal: 12, fontSize: 14, lineHeight: 20, color: colors.textSecondary },
  headCell: { fontWeight: '700', color: colors.text },
  codeBlock: { borderRadius: 10, backgroundColor: colors.surfaceSubtle },
  codeContent: { padding: 12 },
  codeText: { fontFamily: MONO, fontSize: 13, lineHeight: 19, color: colors.text },
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginVertical: 4 },
});

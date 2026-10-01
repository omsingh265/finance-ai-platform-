import { Fragment, type ReactNode } from 'react'

// Tiny safe markdown: **bold**, `code`, [text](http(s) url), "- " / "* " / "1. " lists, | tables |, blank-line paragraphs.
// Everything is rendered as React text nodes (never raw HTML); images are shown as their alt text and
// only http(s) links become anchors, so model output can neither inject markup nor javascript: URLs.
function safeHttpUrl(raw: string): string | null {
  try {
    const u = new URL(raw)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null
  } catch {
    return null
  }
}

function inline(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|!?\[[^\]]*\]\([^)\s]*\))/g)
  return parts.map((p, i) => {
    const link = /^(!?)\[([^\]]*)\]\(([^)\s]*)\)$/.exec(p)
    if (link) {
      const [, bang, label, href] = link
      const safe = bang ? null : safeHttpUrl(href)
      if (!safe) return <Fragment key={i}>{bang ? label : label || href}</Fragment>
      return <a key={i} href={safe} target="_blank" rel="noopener noreferrer" className="text-blue-600 underline">{label || safe}</a>
    }
    if (p.startsWith('**') && p.endsWith('**') && p.length > 4) return <strong key={i}>{p.slice(2, -2)}</strong>
    if (p.startsWith('`') && p.endsWith('`') && p.length > 2)
      return <code key={i} className="bg-white/70 px-1 rounded text-xs">{p.slice(1, -1)}</code>
    return <Fragment key={i}>{p}</Fragment>
  })
}

const isTableRow = (l: string) => l.trim().startsWith('|') && l.trim().endsWith('|') && l.trim().length > 1
const isSeparator = (l: string) => /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(l.trim())
const cells = (l: string) => l.trim().slice(1, -1).split('|').map((c) => c.trim())

export default function Markdown({ text }: { text: string }) {
  const lines = (text ?? '').split('\n')
  const blocks: ReactNode[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) { i++; continue }

    if (isTableRow(line)) {
      const rows: string[][] = []
      while (i < lines.length && isTableRow(lines[i])) {
        if (!isSeparator(lines[i])) rows.push(cells(lines[i]))
        i++
      }
      const [head, ...body] = rows
      blocks.push(
        <div key={blocks.length} className="overflow-x-auto my-1">
          <table className="text-xs border-collapse">
            <thead><tr>{head.map((c, k) => <th key={k} className="border px-2 py-1 bg-white/60 text-left">{inline(c)}</th>)}</tr></thead>
            <tbody>{body.map((r, ri) => <tr key={ri}>{r.map((c, k) => <td key={k} className="border px-2 py-1">{inline(c)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      )
      continue
    }

    const bullet = /^\s*([-*•]|\d+[.)])\s+(.*)$/
    if (bullet.test(line)) {
      const ordered = /^\s*\d/.test(line)
      const items: string[] = []
      while (i < lines.length && bullet.test(lines[i])) { items.push(lines[i].match(bullet)![2]); i++ }
      const Tag = ordered ? 'ol' : 'ul'
      blocks.push(
        <Tag key={blocks.length} className={`${ordered ? 'list-decimal' : 'list-disc'} pl-5 my-1 space-y-0.5`}>
          {items.map((it, k) => <li key={k}>{inline(it)}</li>)}
        </Tag>,
      )
      continue
    }

    const para: string[] = []
    while (i < lines.length && lines[i].trim() && !isTableRow(lines[i]) && !bullet.test(lines[i])) { para.push(lines[i]); i++ }
    blocks.push(
      <p key={blocks.length} className="my-1">
        {para.map((l, k) => <Fragment key={k}>{k > 0 && <br />}{inline(l)}</Fragment>)}
      </p>,
    )
  }
  return <>{blocks}</>
}

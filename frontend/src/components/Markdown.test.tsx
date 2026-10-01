import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import Markdown from './Markdown'

describe('Markdown safety', () => {
  it('never renders raw HTML (script/img/iframe become inert text)', () => {
    const { container } = render(
      <Markdown text={'<script>alert(1)</script>\n<img src=x onerror=alert(1)>\n<iframe src="//evil"></iframe>'} />,
    )
    expect(container.querySelector('script, img, iframe')).toBeNull()
    expect(container.textContent).toContain('<script>alert(1)</script>')
  })

  it('does not link javascript:, data: or vbscript: URLs', () => {
    const { container } = render(
      <Markdown text={'[a](javascript:alert(1)) [b](data:text/html,x) [c](vbscript:x) [d](JaVaScRiPt:alert(1))'} />,
    )
    expect(container.querySelector('a')).toBeNull()
    expect(container.textContent).toContain('a')
  })

  it('links only http(s) URLs, with rel="noopener noreferrer" and target=_blank', () => {
    const { container } = render(<Markdown text={'[ok](https://example.com/x) and [plain](http://example.org)'} />)
    const links = Array.from(container.querySelectorAll('a'))
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['https://example.com/x', 'http://example.org/'])
    for (const a of links) {
      expect(a.getAttribute('rel')).toBe('noopener noreferrer')
      expect(a.getAttribute('target')).toBe('_blank')
    }
  })

  it('never renders markdown images (alt text only), even with http sources', () => {
    const { container } = render(<Markdown text={'![tracker](https://evil.example/pixel.png)'} />)
    expect(container.querySelector('img')).toBeNull()
    expect(container.textContent).toBe('tracker')
  })

  it('still renders bold, lists and tables', () => {
    const { container } = render(<Markdown text={'**hi**\n\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |'} />)
    expect(container.querySelector('strong')?.textContent).toBe('hi')
    expect(container.querySelectorAll('li')).toHaveLength(2)
    expect(container.querySelectorAll('td')).toHaveLength(2)
  })
})

import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { ensureSyntaxTree } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { linkAt, normalizeUrl } from './linkOpen'

/** doc の中で marker が最初に現れる位置をクリックしたときに開く URL */
function clickAt(doc: string, marker: string) {
  const state = EditorState.create({
    doc,
    extensions: [markdown({ base: markdownLanguage, addKeymap: false })],
  })
  ensureSyntaxTree(state, state.doc.length, 5000)
  return linkAt(state, doc.indexOf(marker))
}

describe('linkAt', () => {
  it('[text](url) はラベルでも URL でも開く', () => {
    const doc = 'これは [サイト](https://example.com "題") です'
    expect(clickAt(doc, 'サイト')).toBe('https://example.com')
    expect(clickAt(doc, 'example')).toBe('https://example.com')
    expect(clickAt(doc, '"題"')).toBe('https://example.com')
  })

  it('ラベルに URL が書かれていても () の URL を開く', () => {
    const dest = 'https://a.example/x/%E6%9B%B4%E6%96%B0'
    const doc = `[https://a.example/x/更新（v10 → v11）](${dest})`
    expect(clickAt(doc, 'a.example')).toBe(dest)
    expect(clickAt(doc, '更新')).toBe(dest)
    expect(clickAt(doc, 'v11')).toBe(dest)
    expect(clickAt(doc, '%E6')).toBe(dest)
  })

  it('<url> と裸の URL を開く', () => {
    expect(clickAt('見て <https://a.example/x> ね', 'a.example')).toBe('https://a.example/x')
    expect(clickAt('見て https://b.example/y ね', 'b.example')).toBe('https://b.example/y')
  })

  it('www. で始まるものは https を補う', () => {
    expect(clickAt('見て www.example.com ね', 'example')).toBe('https://www.example.com')
  })

  it('リンク以外やコードの中の URL は開かない', () => {
    expect(clickAt('ただの文 https://a.example', 'ただ')).toBeNull()
    expect(clickAt('`https://a.example`', 'a.example')).toBeNull()
    expect(clickAt('```\nhttps://a.example\n```', 'a.example')).toBeNull()
  })
})

describe('normalizeUrl', () => {
  it('http / https / mailto 以外は開かない', () => {
    expect(normalizeUrl('https://a.example')).toBe('https://a.example')
    expect(normalizeUrl('mailto:a@b.example')).toBe('mailto:a@b.example')
    expect(normalizeUrl('a@b.example')).toBe('mailto:a@b.example')
    expect(normalizeUrl('file:///etc/passwd')).toBeNull()
    expect(normalizeUrl('javascript:alert(1)')).toBeNull()
    expect(normalizeUrl('./relative.md')).toBeNull()
  })
})

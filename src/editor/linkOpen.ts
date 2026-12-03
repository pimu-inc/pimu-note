import { syntaxTree } from '@codemirror/language'
import { RangeSetBuilder, type EditorState } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view'

/**
 * ⌘ + クリックでリンクを既定のブラウザで開く。
 *
 * 普通のクリックはこれまでどおりカーソル移動にする（リンクの文字を直したいときに
 * いちいちブラウザが開くと困るため）。⌘ を押している間だけリンクを指カーソルにして、
 * 開けることが分かるようにする。
 *
 * 対象は `[text](url)` / `<url>` / 本文中の裸の URL（GFM の autolink）。
 * どれも構文木の URL ノードで判定するので、コードの中の URL は開かない。
 */

const LINK_CLASS = 'cm-openable-link'
const META_CLASS = 'cm-meta-held'
const linkMark = Decoration.mark({ class: LINK_CLASS, inclusive: false })

/** 開いてよいスキーム。file: などで手元のものを開かせない */
const ALLOWED_SCHEMES = /^(https?|mailto):/i

/** 構文木の URL ノードの文字列を、開ける URL に直す。開けないものは null */
export function normalizeUrl(raw: string): string | null {
  const url = raw.trim()
  if (!url) return null
  if (ALLOWED_SCHEMES.test(url)) return url
  // スキームの無いもの: `www.example.com` と `foo@example.com`（GFM の autolink）
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return null
  if (/^www\./i.test(url)) return `https://${url}`
  if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(url)) return `mailto:${url}`
  return null
}

type Node = ReturnType<ReturnType<typeof syntaxTree>['resolveInner']>

/**
 * Link / Autolink の行き先の URL ノードを返す。
 *
 * `[https://a.example/x](https://a.example/%E3...)` のようにラベルにも URL を書くと、
 * GFM の autolink がラベル内の URL も URL ノードにする。最初の URL 子ノードを取ると
 * ラベル側（しかも全角括弧などで途中で切れたもの）を開いてしまうので、
 * Link では `(` の後ろにあるものを選ぶ。
 */
function destinationOf(state: EditorState, link: Node): Node | null {
  if (link.name === 'Autolink') return link.getChild('URL')
  let afterParen = false
  for (let child = link.firstChild; child; child = child.nextSibling) {
    if (child.name === 'LinkMark' && state.sliceDoc(child.from, child.to) === '(') afterParen = true
    else if (afterParen && child.name === 'URL') return child
  }
  return null
}

/** pos にあるリンクの URL を返す。リンクでなければ null */
export function linkAt(state: EditorState, pos: number): string | null {
  for (const side of [1, -1] as const) {
    const start = syntaxTree(state).resolveInner(pos, side)
    // ラベルの中の URL より、それを囲む Link を優先する
    let found: Node | null = null
    for (let node: Node | null = start; node; node = node.parent) {
      if (node.name === 'Link' || node.name === 'Autolink') {
        found = destinationOf(state, node)
        if (!found) return null
        break
      }
      if (node.name === 'URL' && !found) found = node
    }
    if (found) return normalizeUrl(state.sliceDoc(found.from, found.to))
  }
  return null
}

/** 見えている範囲のリンク（ラベルごと）に印を付ける */
function buildLinks(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from,
      to,
      enter: (node) => {
        if (node.name === 'Link' || node.name === 'Autolink' || node.name === 'URL') {
          if (node.to > node.from) builder.add(node.from, node.to, linkMark)
          // 子の URL に二重に印を付けない
          return false
        }
      },
    })
  }
  return builder.finish()
}

const links = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) {
      this.decorations = buildLinks(view)
    }
    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.viewportChanged ||
        syntaxTree(update.startState) !== syntaxTree(update.state)
      ) {
        this.decorations = buildLinks(update.view)
      }
    }
  },
  { decorations: (v) => v.decorations },
)

async function openUrl(url: string) {
  try {
    const { openUrl } = await import('@tauri-apps/plugin-opener')
    await openUrl(url)
  } catch (e) {
    console.error('リンクを開けませんでした', url, e)
  }
}

function setMetaHeld(view: EditorView, held: boolean) {
  view.dom.classList.toggle(META_CLASS, held)
}

const handlers = EditorView.domEventHandlers({
  mousedown(event, view) {
    if (event.button !== 0 || !event.metaKey || event.shiftKey || event.altKey) return false
    const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }, false)
    // 行末の余白などをクリックしたときは、近くのリンクを拾わない
    const target = event.target instanceof Element ? event.target.closest(`.${LINK_CLASS}`) : null
    if (pos == null || !target) return false

    const url = linkAt(view.state, pos)
    if (!url) return false

    // ⌘ クリックの既定（カーソルの追加）を止めて、開くだけにする
    event.preventDefault()
    void openUrl(url)
    return true
  },
  mousemove(event, view) {
    setMetaHeld(view, event.metaKey)
    return false
  },
  keydown(event, view) {
    if (event.key === 'Meta') setMetaHeld(view, true)
    return false
  },
  keyup(event, view) {
    if (event.key === 'Meta') setMetaHeld(view, false)
    return false
  },
  blur(_event, view) {
    setMetaHeld(view, false)
    return false
  },
})

const theme = EditorView.baseTheme({
  [`&.${META_CLASS} .${LINK_CLASS}, &.${META_CLASS} .${LINK_CLASS} *`]: {
    cursor: 'pointer',
  },
})

export const linkOpen = [links, handlers, theme]

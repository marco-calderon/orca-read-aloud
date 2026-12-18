import type { PlayItem } from './player.ts'

/**
 * Shows the spoken word and its sentence. Text gets CSS custom highlights (`::highlight`), which
 * never touch the DOM; an element read as a whole (an image, a code block, a diagram, an equation)
 * gets a class instead, because highlights only paint text.
 */
export class Marks {
  private word = new Highlight()
  private sentence = new Highlight()
  private classed: { el: Element; name: string }[] = []
  private root: HTMLElement

  constructor(root: HTMLElement) {
    this.root = root
    CSS.highlights.set('ra-word', this.word)
    CSS.highlights.set('ra-sentence', this.sentence)
  }

  /** Marks `item`'s sentence, and its word `word` when it is 0 or more. Null clears. */
  show(item: PlayItem | null, word: number): HTMLElement | null {
    this.word.clear()
    this.sentence.clear()
    for (const { el, name } of this.classed) el.classList.remove(name)
    this.classed = []
    if (!item || item.words.length === 0) return null
    const first = this.elements(item.words[0].el)[0]
    const last = this.elements(item.words[item.words.length - 1].el).at(-1)
    if (first && last) {
      const range = new Range()
      range.setStartBefore(first)
      range.setEndAfter(last)
      this.sentence.add(range)
    }
    for (const w of item.words) {
      for (const el of this.elements(w.el)) if (!isWordSpan(el)) this.addClass(el, 'ra-el-sentence')
    }
    const current = item.words[word]
    if (!current) return first ?? null
    const parts = this.elements(current.el)
    for (const el of parts) {
      if (isWordSpan(el)) {
        const range = new Range()
        range.selectNodeContents(el)
        this.word.add(range)
      } else {
        this.addClass(el, 'ra-el-word')
      }
    }
    return parts[0] ?? null
  }

  dispose(): void {
    this.show(null, -1)
    CSS.highlights.delete('ra-word')
    CSS.highlights.delete('ra-sentence')
  }

  private elements(el: number): HTMLElement[] {
    return [...this.root.querySelectorAll<HTMLElement>(`[data-e="${el}"]`)]
  }

  private addClass(el: Element, name: string): void {
    el.classList.add(name)
    this.classed.push({ el, name })
  }
}

function isWordSpan(el: Element): boolean {
  return el.classList.contains('ra-w')
}

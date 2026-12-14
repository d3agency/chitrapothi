import type { CSSProperties } from 'react'
import type { Run, RunStyle } from './rich-text'

type Unit = { node: Node; length: number }

function units(root: HTMLElement): Unit[] {
  const list: Unit[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof Text) list.push({ node, length: node.data.length })
    else if (node.nodeName === 'BR') list.push({ node, length: 1 })
    else if ((node.nodeName === 'DIV' || node.nodeName === 'P') && list.length) list.push({ node, length: 1 })
  }
  const last = list.at(-1)
  if (last?.node.nodeName === 'BR') last.length = 0
  return list
}

const host = (root: HTMLElement, node: Node) => {
  const element = (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>('[data-run]')
  return element && root.contains(element) ? element : undefined
}

export function readRuns(root: HTMLElement, painted: Run[]): Run[] {
  return units(root).flatMap(({ node, length }): Run[] => {
    if (!length) return []
    const index = host(root, node)?.dataset.run
    const { text: _, ...style } = index === undefined ? { text: '' } : painted[Number(index)] ?? { text: '' }
    return [{ ...style, text: node instanceof Text ? node.data : '\n' }]
  })
}

export function paintRuns(root: HTMLElement, runs: Run[], css: (run: RunStyle) => CSSProperties) {
  const plain = runs.length === 1 && Object.keys(runs[0]!).length === 1
  root.replaceChildren(...plain ? [runs[0]!.text] : runs.map((run, index) => {
    const span = document.createElement('span')
    span.dataset.run = String(index)
    for (const [key, value] of Object.entries(css(run))) {
      if (value !== undefined) span.style.setProperty(key.replace(/[A-Z]/g, c => '-' + c.toLowerCase()), String(value))
    }
    span.textContent = run.text
    return span
  }))
  if (!runs.length || runs.at(-1)!.text.endsWith('\n')) root.append(document.createElement('br'))
}

function offsetOf(root: HTMLElement, container: Node, offset: number) {
  const point = document.createRange()
  point.setStart(container, offset)
  let total = 0
  for (const { node, length } of units(root)) {
    if (node === container) return total + offset
    const parent = node.parentNode
    if (parent && point.comparePoint(parent, Array.prototype.indexOf.call(parent.childNodes, node)) > 0) break
    total += length
  }
  return total
}

export function getRange(root: HTMLElement): [number, number] | undefined {
  const selection = getSelection()
  const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined
  if (!range || !root.contains(range.startContainer) || !root.contains(range.endContainer)) return
  return [offsetOf(root, range.startContainer, range.startOffset), offsetOf(root, range.endContainer, range.endOffset)]
}

function pointAt(root: HTMLElement, offset: number): [Node, number] {
  let total = 0
  for (const { node, length } of units(root)) {
    if (node instanceof Text && offset <= total + length) return [node, offset - total]
    if (!(node instanceof Text) && offset === total && node.parentNode) {
      return [node.parentNode, Array.prototype.indexOf.call(node.parentNode.childNodes, node)]
    }
    total += length
  }
  return [root, root.childNodes.length]
}

export function setRange(root: HTMLElement, from: number, to = from) {
  const range = document.createRange()
  range.setStart(...pointAt(root, from))
  range.setEnd(...pointAt(root, to))
  const selection = getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

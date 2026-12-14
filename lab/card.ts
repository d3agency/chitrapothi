import cover from '../src/cover.svg?raw'
import styles from './card.css?raw'

const artwork = `data:image/svg+xml,${encodeURIComponent(cover)}`
const features = ['Unlimited projects', '100 GB cloud storage', 'Priority support']
const extras = [
  'Custom domains', 'Team templates', 'Version history', 'Private workspaces',
  'Shared libraries', 'Guest access', 'Font uploads', 'Usage reports',
  'Custom shortcuts', 'Project backups',
]

export function sample(large: boolean) {
  const rows = (items: string[]) => items.map(item => `
    <li data-layer="${item}">
      <span data-layer="Check" aria-hidden="true"></span>
      <span data-layer="Benefit">${item}</span>
    </li>`).join('')
  const node = document.createElement('article')
  node.className = 'plan'
  node.dataset.layer = 'Pricing card'
  node.innerHTML = `
    <img data-layer="Cover image" alt="" src="${artwork}">
    <div class="content" data-layer="Content">
      <h1 data-layer="Plan name">Studio Pro</h1>
      <p data-layer="Description">For creators and small teams.</p>
      <div class="price" data-layer="Price">
        <strong data-layer="Amount">$24</strong>
        <span data-layer="Billing period">/ month</span>
      </div>
      <ul data-layer="Features">${rows(features)}</ul>
      ${large ? `<ul data-layer="Extras">${rows(extras)}</ul>` : ''}
      <div class="cta" data-layer="Button">Get started</div>
    </div>`
  return node
}

export function exportPage(card: HTMLElement) {
  const copy = card.cloneNode(true)
  if (!(copy instanceof HTMLElement)) throw new Error('Missing card')
  for (const node of [copy, ...copy.querySelectorAll('[data-layer]')]) {
    node.removeAttribute('data-layer')
    node.removeAttribute('data-selected')
    node.removeAttribute('contenteditable')
  }
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Pricing card</title>
  <style>
    body { margin: 0; display: grid; justify-items: center; }
    ${styles}
  </style>
</head>
<body>
  ${copy.outerHTML}
</body>
</html>`
}

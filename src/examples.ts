import pricingCard from '../examples/pricing-card.json' with { type: 'json' }
import { indexDesign, parseDesign, type Design } from './model.ts'

export type Example = {
  id: string
  name: string
  description: string
  document: Design
}

export const examples: readonly Example[] = [
  {
    id: 'pricing-card', name: 'Pricing card',
    description: 'A plan card for a design tool, with cover art, price, features and a trial button.',
    document: parseDesign(pricingCard),
  },
]

export function artboards(example: Example) {
  return example.document.layers.map(({ name, w, h }) => ({ name, w, h }))
}

export function exampleDocument(id: string): Design {
  const example = examples.find(item => item.id === id)
  if (!example) throw new Error(`Unknown example ${id}.`)
  const document = structuredClone(example.document)
  for (const { layer } of indexDesign(document).values()) layer.id = crypto.randomUUID()
  return document
}

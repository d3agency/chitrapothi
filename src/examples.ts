import analyticsDashboard from '../examples/analytics-dashboard.json' with { type: 'json' }
import authScreens from '../examples/auth-screens.json' with { type: 'json' }
import designSystem from '../examples/design-system.json' with { type: 'json' }
import landingPage from '../examples/landing-page.json' with { type: 'json' }
import mobileApp from '../examples/mobile-app.json' with { type: 'json' }
import productCheckout from '../examples/product-checkout.json' with { type: 'json' }
import pricingCard from '../examples/pricing-card.json' with { type: 'json' }
import settingsPage from '../examples/settings-page.json' with { type: 'json' }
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
  {
    id: 'design-system', name: 'Design system',
    description: 'One sheet of color ramps, type scale, buttons, inputs, badges, avatars, cards, a table and a toast for a finance app.',
    document: parseDesign(designSystem),
  },
  {
    id: 'auth-screens', name: 'Auth screens',
    description: 'Sign in and sign up with a brand panel, a reset password card and a mobile sign in for a finance app, with error, focus and password rule states.',
    document: parseDesign(authScreens),
  },
  {
    id: 'mobile-app', name: 'Mobile app screens',
    description: 'Onboarding, a home feed with a tab bar and a session detail with an image header and sticky button for a sleep and meditation app.',
    document: parseDesign(mobileApp),
  },
  {
    id: 'settings-page', name: 'Settings page',
    description: 'A profile settings page for a team docs app, with section nav, a profile form, notification toggles, a billing card and a danger zone.',
    document: parseDesign(settingsPage),
  },
  {
    id: 'analytics-dashboard', name: 'Analytics dashboard',
    description: 'A subscription analytics dashboard at 1440 and 1280, with sidebar nav, KPI cards with trends, a monthly revenue bar chart, an empty goals panel and a recent payments table.',
    document: parseDesign(analyticsDashboard),
  },
  {
    id: 'landing-page', name: 'Landing page',
    description: 'A marketing page at 1440 and 390 for a studio proofing app, with a product preview, logos, features, a testimonial, three pricing tiers, an FAQ and a footer, with styled underlined links.',
    document: parseDesign(landingPage),
  },
  {
    id: 'product-checkout', name: 'Product page and checkout',
    description: 'A product page for a ceramics shop with a gallery, glaze and size pickers and a reviews summary, and a checkout with address, shipping, payment and an order summary that adds up.',
    document: parseDesign(productCheckout),
  },
]

export function artboards(example: Example) {
  return example.document.layers.map(({ name, w, h }) => ({ name, w, h }))
}

export function assetIds(document: Design) {
  return [...new Set([...indexDesign(document).values()].flatMap(({ layer }) =>
    layer.kind === 'image' && layer.asset !== 'sunset' ? [layer.asset] : []))]
}

export function exampleDocument(id: string): Design {
  const example = examples.find(item => item.id === id)
  if (!example) throw new Error(`Unknown example ${id}.`)
  const document = structuredClone(example.document)
  for (const { layer } of indexDesign(document).values()) layer.id = crypto.randomUUID()
  return document
}

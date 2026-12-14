export type Task = { id: string; title: string; brief: string }

export const tasks: readonly Task[] = [
  {
    id: 'login-screen', title: 'Sign in',
    brief: 'A desktop sign-in screen for Ledgerline, a bookkeeping app for small agencies, on a 1440 × 900 artboard. Centered card with the logo wordmark, a "Sign in to Ledgerline" heading, email and password fields with labels, a "Forgot password?" link, a primary "Sign in" button, a divider, a secondary "Continue with SSO" button, and a footer line about creating an account.',
  },
  {
    id: 'settings-page', title: 'Workspace settings',
    brief: 'A 1280 wide settings page for the Ledgerline workspace. Left sidebar with grouped navigation (General selected, Members, Billing, Integrations, Security). Main area with a page header and three sections: workspace profile (name and URL fields, logo upload area), defaults (currency and fiscal year start selects, a toggle row for weekly email digests), and a danger zone card with a destructive "Delete workspace" button.',
  },
  {
    id: 'pricing-table', title: 'Pricing',
    brief: 'A 1440 wide pricing section for Ledgerline with a heading, a monthly/annual segmented control, and three plan cards side by side (Starter, Studio, Agency) with price, billing note, a feature list of 5 to 6 items with check marks, and a call-to-action button each. The middle plan is highlighted as "Most popular".',
  },
  {
    id: 'dashboard', title: 'Revenue dashboard',
    brief: 'A 1440 × 900 analytics dashboard for Ledgerline. Top bar with search and the signed-in user. A row of four KPI cards (revenue, outstanding invoices, average days to pay, active clients) with values and change versus last month. Below, a revenue-by-month bar chart for the last 6 months built from rectangles with axis labels, next to a list of the 5 largest unpaid invoices. All numbers must be consistent.',
  },
  {
    id: 'mobile-onboarding', title: 'Onboarding',
    brief: 'A 390 × 844 mobile onboarding screen for Ledgerline\'s iPhone app: illustration area at the top, step indicator (2 of 3), a heading and one paragraph about connecting a bank account, a primary "Connect bank" button and a secondary "Skip for now" text button at the bottom, respecting a status bar area at the top.',
  },
  {
    id: 'landing-hero', title: 'Landing page hero',
    brief: 'The top of Ledgerline\'s marketing site on a 1440 wide artboard: navigation bar with wordmark, four links and "Start free trial" button; a hero with eyebrow label, a two-line headline, a supporting paragraph, two buttons, and a product screenshot placeholder using the sunset image; then a row of five customer logos rendered as text wordmarks.',
  },
  {
    id: 'email', title: 'Invoice email',
    brief: 'A 600 wide transactional email from Ledgerline telling a client that invoice INV-2048 for $4,860.00 from Northwind Studio is due on 21 Dec 2026. Include a header with the wordmark, a greeting, a summary card with invoice number, amount, due date and a "View and pay invoice" button, a line-item table with three items that add up to the total, and a small footer with address and unsubscribe text.',
  },
  {
    id: 'data-table', title: 'Invoices table',
    brief: 'A 1280 wide invoices list for Ledgerline: page header with title, count and "New invoice" button; filter row with search field and status filter chips (All, Draft, Sent, Overdue, Paid); a table with 8 rows and columns for invoice number, client, issue date, due date, amount (right-aligned) and a status badge; and pagination at the bottom.',
  },
  {
    id: 'modal', title: 'Invite members dialog',
    brief: 'A 1280 × 800 artboard showing a dimmed app background with a centered 480 wide modal dialog for inviting teammates to Ledgerline: title, close button, description, an email input with two already-added email chips, a role select (Member), a note about seats remaining, and footer buttons "Cancel" and "Send invites".',
  },
  {
    id: 'empty-state', title: 'Empty projects',
    brief: 'A 1280 × 800 screen for Ledgerline\'s Projects page when there are no projects yet: app sidebar and page header, then a centered empty state with an icon, a heading, one sentence of explanation, a primary "Create project" button, a secondary "Import from CSV" button, and a help link.',
  },
]

export function prompt(task: Task) {
  return [
    `Design this in Chitrapothi using only the chitrapothi MCP tools. Create one new file named "${task.title}".`,
    task.brief,
    'It should look like a shipped, production-grade product screen. When you are done, reply with the file ID and one sentence about the design.',
  ].join('\n\n')
}

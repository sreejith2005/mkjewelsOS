# Enterprise program checkpoint

Owner brief 2026-12-17: UI redesign, Customer Engagement and household loyalty, Smart Query
Studio, conversational data assistant. One compact file, updated after each phase.

## Architecture facts (audit 2026-12-17)
- Colours: `packages/ui-tokens/src/tokens.json` (both themes); browser bar colour follows `light.obsidian`
  (`apps/web/src/theme/ThemeContext.tsx`). Table in `docs/DESIGN_SYSTEM.md`.
- CRM V1 / V2 pages: `apps/web/src/features/crmV2/CrmV2Workspace.tsx` (`PAGES`, own sidebar since #279),
  addresses from `CRM_STORE_PATHS` (`packages/data/src/customers/crmStore.ts`). V1 = book `main`, V2 = `v2`.
- Customers: `customer` schema (clients, phones, names, households = Family ID, family_links 0571,
  interactions = walk-ins/contacts, interaction_products with interest seen/interested/ordered/bought,
  follow_ups, marketing_consents 0534, dob/anniversary on clients). Numbers masked by `customer.mask_out` (0557).
- Marketing: migrations 0573-0576 (plans, campaigns, agencies, money, results).
- AI: Edge Functions already use Anthropic (`ANTHROPIC_API_KEY`, Kiara). Reuse for the data assistant.

## Not in JewelOS (blocks the parts that need it)
- Bills, invoices, amounts, returns, old-gold exchange, coins/bullion lines: none. Loyalty spending,
  tiers, upgrades, revenue, conversion revenue, billing queries cannot be computed until a billing source exists.
- Order register, inventory, style codes, stock: none.
- RUNO (calls), DoubleTick (WhatsApp), exhibitions: no tables or integrations.

## Phases
- [x] 1 Audit (this file).
- [~] 2 UI foundation: brand palette in tokens (light theme) done. Next: navy sidebar, density, type scale (browser check needed).
- [ ] 3 CRM V1 navigation, Walk-in landing, New Walk-in placement: waiting on owner decisions below.
- [ ] 4 Reporting views (customers, walk-ins, follow-ups, FMS tasks) for the query studio.
- [ ] 5 Smart Query Studio: approved parameterized queries first; free SQL only with a read-only role and parser.
- [ ] 6 Data assistant (deterministic match first, AI only for new requests).
- [ ] 7 Loyalty: blocked on billing data.
- [ ] 8-10 Engagement, campaigns, segments, reports.

## Open owner decisions
- Billing source for purchase amounts (import or integration).
- CRM V1 menu: own sidebar (#279) or expandable in the main menu; keep or drop "Offer Gift Data".

## Migrations
- None yet for this program.

## Test results
- Palette: see the PR for this step.

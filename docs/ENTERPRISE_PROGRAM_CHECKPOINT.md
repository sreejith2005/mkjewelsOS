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
- [x] 3a CRM menu: CRM V1 / CRM V2 are expandable groups in the main menu (`CRM_MENU_PAGES`, core `crmMenu.ts`;
  drawer `NavigationDrawer.tsx`), Walk-in first, Offer Gift Data last; CRM sidebar and phone + removed; New Walk-in
  in the Walk-in and Dashboard headings.
- [x] 3b Walk-in list: "All Walk-ins" under Today's Walk-ins (`CrmV2WalkinList.tsx`, RPC `crm_walkin_list` /
  `crm_v1_walkin_list`, 0577): search name/mobile/client or walk-in ID, Dashboard filters, status buttons with
  counts (same visits as the Dashboard), table on a computer, cards on a phone. Next: 3c dashboard filters collapsed.
- [ ] 4 Reporting views (customers, walk-ins, follow-ups, FMS tasks) for the query studio.
- [ ] 5 Smart Query Studio: approved parameterized queries first; free SQL only with a read-only role and parser.
- [ ] 6 Data assistant (deterministic match first, AI only for new requests).
- [ ] 7 Loyalty: skipped by owner 2026-12-17 until a billing source exists.
- [ ] 8-10 Engagement, campaigns, segments, reports.

## Owner decisions (2026-12-17)
- Loyalty skipped for now (no billing data). CRM V1 expandable in the main menu; Offer Gift Data kept, last.
- Any order; complete everything.

## Migrations
- 0577 `crm_walkin_list` (read only, masked, counted, both CRMs). Owner runs `supabase.cmd db push --linked`.

## Test results
- Palette: see the PR for this step.
- 0577: pgTAP 15/15 locally; core 262, web CRM 293 tests; typecheck, build, bundle budgets pass.

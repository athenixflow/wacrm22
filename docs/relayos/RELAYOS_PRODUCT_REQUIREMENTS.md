# RelayOS — Product Requirements (reconciled with the codebase)

The full product vision is in the handoff package (`02_PRODUCT_REQUIREMENTS.md`). This document maps each module to what the WACRM fork already provides, so scope is planned against reality.

| Module | Existing in fork (evidence) | Status | MVP? |
|---|---|---|---|
| Auth, orgs, workspaces, roles | Supabase Auth, single account per user, 4 roles, link invitations (mig 017–019, 047) | PARTIAL — orgs/workspaces/multi-membership/permissions absent | Yes |
| Overview dashboard | `src/app/(dashboard)/dashboard`, `dashboard_overview` RPC (mig 059), activity feed | PARTIAL — not customisable | Yes (basic) |
| Communication hub | WhatsApp inbox: assignment, status, notes, quick replies, reactions, interactive, media, templates (`src/components/inbox`) | VERIFIED for WhatsApp; other channels absent | Yes |
| CRM | Contacts, tags, custom fields, notes, CSV import, dedup | PARTIAL — companies, tasks, timeline, lifecycle, export absent | Yes |
| Sales | Pipelines, stages, deals, Kanban, currency (mig 001/002/021) | PARTIAL — activities, conversion reporting absent | Yes |
| AI Workforce | Single AI reply assistant, KB, auto-reply, handoff, usage (mig 029–033, 046, 053) | PARTIAL — Gemini, multi-agent, versions, tools, approvals absent | Yes |
| Automation Studio | Automations + Flows builders, non-durable runtime | PARTIAL | Yes (durable basics) |
| Commerce | — | ABSENT | No |
| Marketing | Broadcasts with templates and delivery metrics | PARTIAL — consent, segmentation beyond tags, suppression absent | Consent only |
| Bookings | — | ABSENT | No |
| Analytics | Dashboard metrics, AI usage tab | PARTIAL | Basic |
| Integrations | WhatsApp only | PARTIAL | WhatsApp + Gemini + Bachs billing |
| Developer platform | REST v1, scoped keys, signed webhooks, stdio MCP | PARTIAL — see API doc | Existing + hardening |
| Billing | — | ABSENT | Yes |
| Platform admin | — | ABSENT | Essentials |

## Key journeys vs. today

1. Sign up → org → workspace → invite: today signup creates a personal account; invite works only for users without data/other membership. **Needs Phase 1A.**
2. Connect WhatsApp → receive → assign → respond: works via manual token paste. **Needs Embedded Signup (Phase 3) for SaaS.**
3. Contact from conversation → pipeline: works (contacts auto-created; deals linked to conversations).
4. Create AI employee → publish: only one assistant config. **Phase 4–5.**
5. Build automation → publish version → monitor: builders + logs exist; no versions/durability. **Phase 6.**
6–8. Payments, integrations marketplace, plan upgrade: absent.

## Non-functional notes from the audit

- i18n: 4 locales, chosen at **build time** — per-user runtime locale required for a global product.
- Currency: account default currency exists (mig 021); time zones: verify per-workspace setting (time-of-day conditions exist in automations).
- Accessibility: not audited in depth (UI uses Base UI primitives, which helps); schedule a pass in Phase 10.

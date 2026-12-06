# RelayOS — Automation Engine Specification (repository-specific)

## 1. What exists (VERIFIED)

**Automations** (mig 006, 045, 051): `automations` → `automation_steps` (adjacency-list tree with yes/no branches) → `automation_logs`; waits persisted in `automation_pending_executions`.
- Triggers: `new_message_received`, `first_inbound_message`, `keyword_match`, `new_contact_created`, `tag_added`, `interactive_reply`. Declared but never dispatched: `conversation_assigned`, `time_based`.
- Steps: send_message/buttons/list (optional wait_for_reply), send_template, add/remove_tag, assign_conversation, update_contact_field, create_deal, send_webhook, close_conversation, wait, condition.
- Engine: `src/lib/automations/engine.ts`; cron drain `src/app/api/automations/cron/route.ts` (50 rows/tick, stalled-claim requeue after 15 min).

**Flows** (mig 010, 016, 052, 058; beta): `flows` → `flow_nodes` (edges inside node config) → `flow_runs` (one active run per contact) → `flow_run_events`.
- Triggers: keyword, first_inbound_message, manual (no caller). Nodes: start, send_message, send_media, send_buttons, send_list, collect_input, condition, set_tag, handoff, end. `http_fetch` allowed by CHECK but unimplemented.
- Optimistic locking via `transition_seq`; graph replacement is transactional (`replace_flow_graph`); `MAX_NODES_PER_ADVANCE = 25`.

Both run **inline in the WhatsApp webhook's `after()`** (60 s budget). Crons are protected by `AUTOMATION_CRON_SECRET` (timing-safe) but **nothing in the repo schedules them**.

Strengths: no arbitrary code execution; SSRF guard on `send_webhook`; good event logging for flows (PII-minimised); ~250 unit tests.

## 2. Gaps (VERIFIED)

No retries/backoff/DLQ; no per-step idempotency (stalled requeue re-sends messages); no immutable versions (edits change in-flight runs; automation step replace is non-transactional); work lost if `after()` dies after inbound dedup; no Meta fetch timeouts; global queue without per-tenant fairness; `create_deal`/assign ids not ownership-checked; webhook header secrets stored in plaintext in `step_config`; no per-step timing; no metrics/alerts.

## 3. Recommendation: one durable runtime, two authoring experiences

Do **not** extend both engines independently. Build a single runtime (Phase 6) and migrate both:

```
workflows (workspace_id, name, kind automation|conversation_flow, status, current_version_id)
workflow_versions (workflow_id, version, trigger, graph jsonb, schema_version, published_at, published_by)  -- immutable
workflow_runs (version_id, workspace_id, trigger_event_id, status queued|running|waiting|awaiting_approval|succeeded|failed|cancelled|timed_out,
               current_node, context jsonb (redacted), correlation_id, idempotency_key UNIQUE)
workflow_steps (run_id, node_key, attempt, status, started_at, finished_at, error, output_ref, action_idempotency_key UNIQUE)
```

- Graph model = the Flows representation (explicit edges, optimistic locking), extended with the Automation step types, `delay`, `approval`, `ai_task`, `http_request` (allowlisted connector only).
- Runs pin a version; editing creates a new draft; publish is explicit; rollback = republish older version.
- Execution happens in the job worker (see `TECHNICAL_ARCHITECTURE.md §4`). The webhook only inserts the message + an outbox event in one transaction.
- Every side-effecting step carries `action_idempotency_key = run_id:node_key:logical_attempt`; outbound sends record the key before calling Meta and reconcile on retry.
- Bounded retries with exponential backoff + jitter, per-node timeout, per-workspace concurrency caps, dead-letter `failed` with manual replay (replay skips steps already confirmed).
- Validate graph on save and again at execution; resolve every referenced id (pipeline, stage, agent, tag) against the run's workspace.
- Secrets for HTTP steps live in an encrypted connection record, referenced by id.

Migration: keep both existing engines running; convert definitions to `workflow_versions` behind a flag; run shadow-mode comparisons; switch per workspace; retire old engines after parity. The visual builders (`src/components/automations`, `src/components/flows`) are reused as editors over the new versioned model.

## 4. Acceptance tests

Duplicate trigger → one run; worker killed mid-run → resumes without duplicate send; edit during run → run stays on its version; retry exhaustion → DLQ with diagnostics; cross-workspace id in config → rejected at save and execution; per-tenant concurrency cap honoured; SSRF targets rejected (incl. redirects).

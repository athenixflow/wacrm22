# RelayOS — AI Workforce Specification (repository-specific)

## 1. What exists (VERIFIED)

| Capability | Location |
|---|---|
| One AI config per account (`ai_configs.account_id UNIQUE`): provider, model (free text), system prompt, auto-reply toggle, cap, handoff target | mig 029, 033, 046; `src/lib/ai/config.ts` |
| Providers `openai`, `anthropic`, `openai_compatible` via `switch` | `src/lib/ai/generate.ts`, `src/lib/ai/providers/*` |
| Encrypted BYO keys (AES-256-GCM, `ENCRYPTION_KEY`), key validated before save | `src/lib/whatsapp/encryption.ts`, `src/lib/ai/validate.ts` |
| SSRF guard for custom base URLs (`AI_PROVIDER_ALLOWED_PRIVATE_HOSTS`) | `providers/openai-compatible.ts`, `src/lib/webhooks/ssrf.ts` |
| System prompt with anti-injection wording, KB excerpts labelled "reference, not instructions" | `src/lib/ai/defaults.ts buildSystemPrompt` |
| Knowledge base: pasted text → 1,200-char chunks → OpenAI `text-embedding-3-small` (vector 1536, HNSW) + FTS; hybrid retrieval filtered by `account_id`; RPCs are SECURITY INVOKER (mig 032) | mig 030/032/053; `src/lib/ai/knowledge.ts` |
| Auto-reply from webhook `after()`; cap per conversation; atomic `claim_ai_reply_slot`; handoff via `[[HANDOFF]]` sentinel + internal note | `src/lib/ai/auto-reply.ts`, `handoff.ts`, mig 053 |
| Draft reply in inbox, Playground, Usage tab | `src/app/api/ai/*`, `src/app/(dashboard)/agents/page.tsx` |
| Token usage log (no cost) | mig 033 `ai_usage_log`, `src/lib/ai/usage.ts` |
| ~120 unit tests | `src/lib/ai/*.test.ts`, route tests for config/test/usage/reindex |

**ABSENT:** Gemini; multiple agents; versioning/publish; tool calling; structured output; streaming; approvals; execution traces; memory; cost/quotas; durable execution; platform-managed keys.

## 2. Risks to address

1. Any member (incl. viewer) can SELECT encrypted `api_key` ciphertext (`ai_configs_select`, mig 029).
2. Any active `new_message_received`/`keyword_match` automation disables auto-reply for the **whole account**, even when the keyword doesn't match (`auto-reply.ts:75`).
3. Embeddings hard-wired to OpenAI 1536-d — blocks a Gemini-only stack.
4. KB content has no size limit; reindex is sequential inside a request.
5. In-memory account rate limit (30/min) not shared across instances.
6. Usage rows are fire-and-forget, no idempotency, no cost, playground/embeddings unmetered.
7. Handoff sentinel matched with `includes` (injectable; low impact).
8. HNSW + post-filter may give poor recall for small tenants on a large shared index (UNCERTAIN — measure).

## 3. Target model

```
ai_agents (workspace_id, name, role, status draft|published|paused|archived, current_version_id)
ai_agent_versions (agent_id, version, instructions, model_policy, tools[], knowledge_source_ids[],
                   channel_access, limits, escalation_rules, approval_rules, created_by, published_at)  -- immutable once published
ai_tools (registry; code-defined, not DB-defined): name, risk_class read|write|external|high_impact,
          json schema, required permission, handler
ai_agent_tool_grants (agent_version_id, tool, scope constraints)
ai_executions (agent_version_id, trigger, conversation_id, status, model, tokens, cost, latency, outcome, correlation_id)
ai_execution_steps (execution_id, kind model_call|retrieval|tool_call|approval|handoff, input_ref, output_ref, decision)
ai_approvals (execution_step_id, requested_action, risk, approver, decision, decided_at)
ai_memories (workspace_id, contact_id, fact, source, expires_at, created_by_agent) -- inspectable, deletable
```

The current `ai_configs` row is migrated into **one published agent ("Reply assistant") per workspace**, so behaviour is preserved.

AI agents act as **service identities**: tool execution checks the *agent version's* grants and the workspace's entitlements, never the creator's role. A model tool call is a request; the server validates schema, permission, tenant ownership of every referenced id, and approval policy before executing.

## 4. Gemini adapter

- Add `AiProvider` interface: `generate`, `generateStructured(schema)`, `generateWithTools(tools)`, `embed`, normalised `usage` and `AiError`.
- `providers/gemini.ts` (REST or official `@google/genai` SDK — verify current API at implementation time): system text → `systemInstruction`; `assistant` → `model` role; enforce alternating roles (reuse `mergeConsecutive`); read `usageMetadata`; map safety blocks to a normalised `blocked` error.
- Model names configuration-driven per capability (`reply`, `classify`, `extract`, `embed`), overridable per plan.
- DB: widen provider CHECKs on `ai_configs`/`ai_usage_log` (pattern of mig 046).
- Embeddings: store `embedding_model` + `dimensions` per chunk; add a new vector column for the Gemini embedding dimension (or `vector` without fixed dims + per-model partial indexes); reindex in a background job. Do not mix dimensions in one index.
- Key model: decide platform-managed Gemini key (metered and billed) vs BYO (Decision D-05). Recommendation: **platform key by default** (enables plans and metering), BYO as an enterprise option.

## 5. Execution pipeline (all inside the job worker, not the webhook)

trigger job → resolve workspace + agent version → active & within limits/entitlements → load minimal context (last N messages, contact fields allowed by policy) → tenant-filtered retrieval (filter before ranking; consider per-workspace partial index or iterative scan) → model call with tool schemas → validate tool request → permission/approval check → execute via domain service → persist step → respond or hand off → record usage event (idempotent) + audit.

## 6. Evaluation

Per-agent test cases (input transcript → expected behaviour/tool/handoff) runnable from the UI and in CI against a recorded or cheap model; track handoff rate, tool success, latency, cost per resolved conversation. Do not show model "confidence" as a calibrated probability.

## 7. Phasing

Phase 4: provider interface + Gemini + agent registry/versioning (migrating `ai_configs`) + metering. Phase 5: tool registry, approvals, execution traces, memory governance, KB file ingestion with limits.

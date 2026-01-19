# Payment Issue Processing System

An AI-powered payment issue processing system that combines reliable backend infrastructure with AI-powered decision making using the Anthropic Agent SDK.

## Quick Start

```bash
# Install dependencies
pnpm install

# Start database (requires Docker)
pnpm db:up

# Run migrations
pnpm db:push

# Seed test data (customers & transactions)
pnpm db:seed

# Start development (web + worker)
pnpm dev:all

# Run the demo - submits 5 payment issues
pnpm demo
```

### Environment Variables

Copy `.env.example` to `.env` and fill in your values:

```bash
cp .env.example .env
```

### Available Scripts

| Script | Description |
|--------|-------------|
| `pnpm dev:all` | Start web server + worker concurrently |
| `pnpm dev` | Start web server only |
| `pnpm worker` | Start worker only |
| `pnpm demo` | Submit 5 payment issues and show results |
| `pnpm test` | Run integration tests |
| `pnpm db:studio` | Open Drizzle Studio to inspect database |

## API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/issues` | Submit a new payment issue |
| `GET` | `/api/issues` | List issues (filter by `?status=` or `?type=`) |
| `GET` | `/api/issues/:id` | Get issue with full context |
| `POST` | `/api/issues/:id/review` | Submit human review decision |

## Testing

### Strategy

The tests are **black-box integration tests** that only interact via the API. No internal imports, no direct database calls, no mocking internal functions. This ensures:

- Tests verify actual system behavior end-to-end
- Tests are resilient to internal refactoring
- Tests catch integration issues between components

### Running Tests

Tests require the full system running:

```bash
# Terminal 1: Start database
pnpm db:up

# Terminal 2: Run migrations and seed
pnpm db:push
pnpm db:seed

# Terminal 3: Start server + worker
pnpm dev:all

# Terminal 4: Run tests
pnpm test
```

### Test Coverage

| Area | What's Tested |
|------|---------------|
| **POST /api/issues** | Creates issue, returns pending, idempotency with same ID |
| **GET /api/issues** | List all, filter by status, filter by type |
| **GET /api/issues/:id** | Returns full context, 404 for missing |
| **Processing Flow** | Issue reaches terminal state, decision recorded |
| **Human Review** | Approve awaiting_review, decide on escalated, reject non-reviewable |
| **Idempotency** | Resubmitting terminal issue doesn't reprocess |
| **Validation** | Rejects invalid type, rejects missing fields |

---

## Part 3: Documentation

### 3.1 Architecture Overview

```
┌─────────────┐     ┌─────────────┐     ┌─────────────┐
│   REST API  │────▶│  Postgres   │◀────│   Worker    │
│  (Next.js)  │     │  (issues,   │     │  (pg-boss)  │
└─────────────┘     │  queue)     │     └──────┬──────┘
                    └─────────────┘            │
                                               ▼
                                    ┌─────────────────┐
                                    │   AI Agent      │
                                    │  (Agent SDK)    │
                                    │  + MCP Tools    │
                                    └─────────────────┘
```

**Data Flow:**

1. **Issue Submission**: Client POSTs to `/api/issues` → Issue created in `pending` status → Job enqueued to pg-boss
2. **Background Processing**: Worker picks up job → Updates status to `processing` → AI agent analyzes issue using MCP tools to query customer/transaction data
3. **Routing Decision**: Agent returns action + confidence → System routes based on confidence:
   - ≥90%: Auto-execute, mark `resolved`
   - 70-89%: Execute, mark `awaiting_review` for async human check
   - <70%: No action, mark `escalated` for human decision first
4. **Human Review**: For `awaiting_review`, humans approve/reject the action already taken. For `escalated`, humans make the decision.

**State Location:**

- **Application state**: Postgres (issues, decisions, status_history tables)
- **Queue state**: pg-boss schema in Postgres (same database)
- **No external services**: Everything in one database, simplifying deployment and transactional guarantees

**Component Connections:**

- API and Worker share the same database connection pool via Drizzle ORM
- Worker uses pg-boss which manages its own schema in the same Postgres database
- AI Agent uses MCP tools that directly query the database for customer/transaction context

---

### 3.2 Trade-offs & Decisions

#### Database Schema

The schema prioritizes **auditability** and **flexibility** over normalization. Every status change is recorded in `status_history`, and every decision (AI or human) is captured in `decisions`. This creates more rows but provides a complete audit trail for compliance and debugging.

The `metadata` field on issues uses JSONB to handle different issue types (declines have `errorCode`, disputes have `daysSincePurchase`, etc.) without requiring separate tables or nullable columns for each type. This trades type safety at the database level for flexibility—validation happens at the API layer with Zod schemas instead.

For 10,000 issues/day, I'd add:
1. **Indexes** on `issues.status` and `issues.createdAt` for filtered queries
2. **Partitioning** on `status_history` by month to keep queries fast as the table grows
3. **Connection pooling** with PgBouncer for handling concurrent worker/API connections
4. **Read replicas** if the API read load becomes a bottleneck

The current schema handles this scale fine—Postgres easily handles millions of rows. The bottleneck would be AI API latency, not database throughput.

#### Queue Design

The system uses **pg-boss** which stores jobs in the same Postgres database. This was a deliberate choice: single database means atomic transactions (create issue + enqueue job in one transaction), simpler deployment, and no Redis/RabbitMQ to manage.

**Crash mid-processing**: pg-boss uses `SELECT FOR UPDATE SKIP LOCKED` to claim jobs. If the worker crashes, the job remains in `active` state until `expireInMinutes` passes (default 15 min), then becomes available for retry. The issue stays in `processing` status, but the idempotency check in `processIssue()` allows reprocessing—it only skips issues in terminal states (`resolved`, `awaiting_review`, `escalated`).

**AI API down for an hour**: Jobs retry 3 times with exponential backoff (30s, 60s, 120s). After exhausting retries, pg-boss marks the job `failed`. The issue remains in `processing` status. Recovery options:
1. Monitor `failed` jobs via pg-boss's built-in job state queries
2. Re-enqueue failed jobs once the API recovers (pg-boss supports this)
3. For production: add alerting on job failure rates, implement a dead-letter queue handler that notifies on-call

The queue is resilient because pg-boss handles the hard parts (visibility timeout, retry logic, failure states) and we just throw errors to trigger retries.

#### Agent Architecture

I chose a **single agent with multiple MCP tools** rather than multiple specialized agents. The agent receives the issue, uses tools strategically (e.g., `get_customer_profile` for risk assessment, `check_refund_eligibility` for refund requests), and returns a single decision with confidence.

**Why single agent?** Payment issue resolution is fundamentally a single decision problem. The "triage → investigate → resolve" steps aren't independent—they inform each other. A triage agent can't route without investigation, and investigation needs to know what action is being considered. Splitting into multiple agents would add latency (3 API calls vs 1), increase complexity (orchestration, state passing), and lose context between steps.

**Trade-off vs multi-agent**: A colleague might argue for specialized agents: "DeclineAgent", "DisputeAgent", etc. This would let you tune prompts per issue type and potentially parallelize. However, the current tools are already type-specific (e.g., `get_installment_status` is only useful for installment issues), and the prompt includes type-specific policies. The agent naturally specializes based on issue type without needing separate implementations.

The MCP tool approach keeps things **testable** (mock the tool results), **observable** (log which tools were called), and **extensible** (add a new tool without changing the agent). If we needed truly different decision logic per issue type, I'd consider a router pattern (pick the right agent based on type) before fully splitting.

---

### 3.3 What I'd Do Differently

With more time, prioritized:

1. **Observability & Monitoring** (High priority)
   - Structured logging with correlation IDs (issue ID, job ID)
   - Metrics: processing time, confidence distribution, human override rate
   - Alerts on queue depth, failure rate, AI latency
   - Dashboard showing throughput and routing breakdown

2. **Human Review UI** (High priority)
   - The API is complete, but there's no UI for the operations team
   - Would build a simple queue view showing `awaiting_review` and `escalated` issues
   - Include AI reasoning, customer context, and one-click approve/reject

3. **Feedback Loop** (Medium priority)
   - Track when humans disagree with AI decisions
   - Store disagreement patterns to identify prompt improvements
   - Eventually use this data to fine-tune confidence calibration

4. **Action Execution** (Medium priority)
   - Currently the system decides but doesn't execute (refunds, retries, etc.)
   - Would add integration with payment processor APIs
   - Idempotency keys for safe retries on action execution

5. **Rate Limiting & Graceful Degradation** (Lower priority)
   - Queue backpressure when AI API is slow
   - Fallback to human queue when AI is unavailable
   - Rate limiting on API endpoints

6. **Multi-tenant Support** (If needed)
   - Current schema assumes single merchant
   - Would add `merchant_id` foreign key throughout
   - Partition queues by merchant for isolation

The core system is complete—issues flow through, AI decides, humans review when needed. The gaps are operational tooling and production hardening, not missing functionality.

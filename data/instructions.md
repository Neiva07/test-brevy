# Take-Home Assignment: Payment Issue Processing System

**Role**: Senior Software Engineer (Systems & AI Automation)

**Format**: GitHub repo with README

---

## Background

You're joining an e-commerce platform that offers flexible payment options (pay now, pay later, installments). The operations team handles payment issues daily:

- **Payment failures**: Card declined, insufficient funds, expired card
- **Installment issues**: Missed payments, plan modification requests
- **Disputes**: Customer claims they didn't make a purchase, item not received
- **Refunds**: Partial refunds, refunds on installment plans

Today, ops handles these manually. As volume grows from hundreds to thousands per day, you're building the system that will process these issues—combining reliable backend infrastructure with AI-powered decision making.

---

## The Assignment

| Part | Focus | Weight |
| --- | --- | --- |
| Part 1 | Backend Foundation | 50% |
| Part 2 | AI Agent Integration | 35% |
| Part 3 | Documentation | 15% |

We're evaluating systems thinking and engineering judgment, not just working code.

---

## Part 1: Backend Foundation (50%)

Build a **payment issue processing service** with the following components:

### 1.1 REST API

Endpoints:

- `POST /issues` — Submit a new payment issue
- `GET /issues/:id` — Get issue status and details
- `GET /issues` — List issues (support filtering by status)
- `POST /issues/:id/review` — Submit human review decision

### 1.2 Database

Design a schema that supports:

- Storing issues with their current status
- Tracking status history (when did it move from `pending` → `processing` → `resolved`?)
- Recording decisions (both automated and human)
- Linking related data (customer info, transaction details)

Use SQLite or Postgres—your choice. Include your schema in the repo.

### 1.3 Background Processing

Issues shouldn't be processed synchronously in the API request. Implement a job queue that:

- Picks up new issues for processing
- Handles retries on failure (with backoff)
- Doesn't process the same issue twice (idempotency)
- Can be stopped and restarted without losing work

You can use any approach: a library (BullMQ, pg-boss), database-backed queue, or your own implementation. We care about the design, not the specific tool.

### 1.4 Tests

Write tests for:

- At least one API endpoint
- Your queue's retry/failure handling logic
- One interesting edge case of your choice

We're not looking for 100% coverage. We want to see how you think about testing.

### Deliverable

Working code that:

- Accepts the 5 issues from `data/payment_issues.json` via API (or a seed script)
- Processes them through your queue
- Stores results in the database
- Can show the status of each issue via API

---

## Part 2: AI Agent Integration (35%)

Add AI-powered decision making using the **Anthropic Agent SDK**.

### Resources

- [Agent SDK Documentation](https://docs.anthropic.com/en/docs/claude-code/agent-sdk)
- [Agent SDK GitHub](https://github.com/anthropics/anthropic-agent-sdk)

### 2.1 Design Your Agent Architecture

Think about how to decompose the problem. You might use:

- A single agent that handles the full workflow
- Multiple specialized agents (e.g., triage agent, investigation agent, resolution agent)
- Skills that encapsulate reusable capabilities

There's no single right answer—we want to see how you think about agent design.

### 2.2 Build the Agent(s)

Using the Agent SDK, create agent(s) that can:

1. Analyze payment issues against the policies in `data/[policies.md](http://policies.md)`
2. Gather relevant context (customer history, transaction details)
3. Recommend an action: `auto_resolve`, `human_review`, or `escalate`
4. Provide reasoning for the recommendation

Consider what skills your agent(s) need. How do you structure capabilities so they're reusable and maintainable?

### 2.3 Confidence-Based Routing

Your system should route issues based on agent confidence:

| Confidence | Action |
| --- | --- |
| ≥ 90% | Auto-execute the recommendation |
| 70-89% | Execute but flag for async human review |
| < 70% | Queue for human decision before any action |

Design how you measure/derive confidence. Think about what factors should actually influence it.

### 2.4 Human Review Loop

When an issue needs human review:

- Store it in a reviewable state
- The `POST /issues/:id/review` endpoint accepts the human decision
- Track whether the human agreed with, modified, or rejected the AI recommendation

### Deliverable

- Agent(s) integrated into your processing pipeline
- Output showing how each of the 5 issues was processed (recommendation, confidence, routing decision)
- Agent architecture documented in README (why you structured it the way you did)

---

## Part 3: Documentation (15%)

In your README, include:

### 3.1 Architecture Overview

- How does data flow through your system?
- Where does state live?
- How do the pieces connect?

A simple diagram is welcome but not required.

### 3.2 Trade-offs & Decisions

Answer these questions (2-3 paragraphs each):

1. **Database schema**: What trade-offs did you make? What would you change if this needed to handle 10,000 issues/day?
2. **Queue design**: How does your system handle a crash mid-processing? What happens if the AI API is down for an hour?
3. **Agent architecture**: Why did you structure your agent(s) the way you did? A colleague suggests using a single agent for everything instead of [your approach]. How do you think about this trade-off?

### 3.3 What You'd Do Differently

With more time, what would you add or change? Prioritize your list.

---

## Mock Data

We've provided the following files in the `data/` folder:

| File | Description |
| --- | --- |
| `payment_issues.json` | 5 payment issues to process |
| `customers.json` | Customer profiles with history |
| `transactions.json` | Transaction details |
| [`policies.md`](http://policies.md) | Resolution policies in plain text |

You may modify the data structure if needed—just note why in your README.

---

## Tech Stack

- **Language**: TypeScript preferred (matches our stack), but not required
- **Database**: SQLite or Postgres
- **AI**: Anthropic Agent SDK (we'll provide an API key, or use your own)
- **Everything else**: Your choice

---

## Evaluation Criteria

| Area | What We're Looking For |
| --- | --- |
| **Backend Design** | Clean API, sensible schema, queue handles failures properly |
| **Code Quality** | Readable, maintainable, appropriately tested |
| **AI Integration** | Thoughtful agent architecture, confidence logic makes sense, human loop works |
| **Documentation** | Clear reasoning, honest trade-offs, good prioritization |
| **Completeness** | System runs, processes the test cases, demonstrates the flow |

**Across all parts:**

- Does the system actually work?
- Are failure modes handled, not ignored?
- Can you explain your choices clearly?
- Did you make pragmatic trade-offs or over-engineer?

---

## What We're NOT Looking For

- Perfect code or 100% test coverage
- Fancy UI (API-only is fine)
- Production-ready deployment setup
- Clever or complex solutions where simple ones work

---

## Submission

1. GitHub repo 
2. README with setup instructions and your documentation
3. Optional: Short Loom walking through your solution

---

## A Note on AI Tools

Use whatever tools help you: Claude Code, Cursor, Devin, etc. We expect it and encourage it. We're evaluating your judgment, your design decisions, and whether you can build something that works. The code is a means to that end.

---

## Questions?

Email [omar@brevy.com](mailto:omar@brevy.com) with any clarifying questions. We're happy to help.

Good luck!
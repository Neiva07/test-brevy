import {
  pgTable,
  text,
  integer,
  boolean,
  date,
  timestamp,
  jsonb,
  serial,
} from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";

// ============================================================================
// Customers
// ============================================================================

export const customers = pgTable("customers", {
  id: text("id").primaryKey(), // "cust_042"
  email: text("email").notNull(),
  name: text("name").notNull(),
  accountCreated: date("account_created").notNull(),
  lifetimeTransactions: integer("lifetime_transactions").notNull().default(0),
  lifetimeSpendCents: integer("lifetime_spend_cents").notNull().default(0),
  successfulPayments: integer("successful_payments").notNull().default(0),
  failedPayments: integer("failed_payments").notNull().default(0),
  disputesFiled: integer("disputes_filed").notNull().default(0),
  disputesWon: integer("disputes_won").notNull().default(0),
  currentInstallmentPlans: integer("current_installment_plans").notNull().default(0),
  riskScore: text("risk_score").notNull().default("low"), // "low", "medium", "high"
  notes: text("notes"),
});

export const customersRelations = relations(customers, ({ many }) => ({
  transactions: many(transactions),
  issues: many(issues),
}));

// ============================================================================
// Transactions
// ============================================================================

export type InstallmentPlan = {
  totalInstallments: number;
  amountPerInstallmentCents: number;
  installmentsPaid: number;
  nextDueDate: string;
};

export type Shipping = {
  carrier: string;
  trackingNumber: string;
  status: string;
  estimatedDelivery?: string;
  estimatedShipDate?: string;
  lastUpdate?: string;
  lastLocation?: string;
};

export type Subscription = {
  monthsActive: number;
  monthlyCents: number;
  nextShips: string;
};

export const transactions = pgTable("transactions", {
  id: text("id").primaryKey(), // "txn_5521"
  customerId: text("customer_id")
    .notNull()
    .references(() => customers.id),
  merchant: text("merchant").notNull(),
  amountCents: integer("amount_cents").notNull(),
  paymentMethod: text("payment_method").notNull(),
  status: text("status").notNull(), // "failed", "completed", "active_installment"
  failureReason: text("failure_reason"),
  isRecurring: boolean("is_recurring").notNull().default(false),
  installmentPlan: jsonb("installment_plan").$type<InstallmentPlan>(),
  shipping: jsonb("shipping").$type<Shipping>(),
  subscription: jsonb("subscription").$type<Subscription>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const transactionsRelations = relations(transactions, ({ one, many }) => ({
  customer: one(customers, {
    fields: [transactions.customerId],
    references: [customers.id],
  }),
  issues: many(issues),
}));

// ============================================================================
// Issues
// ============================================================================

export type DeclineMetadata = {
  errorCode: string;
  autoRetryCount?: number;
  isRecurring?: boolean;
};

export type MissedInstallmentMetadata = {
  installmentNumber: number;
  daysOverdue: number;
};

export type DisputeMetadata = {
  reason: string;
  daysSincePurchase: number;
};

export type RefundRequestMetadata = {
  reason: string;
  daysSincePurchase: number;
};

export type IssueMetadata =
  | DeclineMetadata
  | MissedInstallmentMetadata
  | DisputeMetadata
  | RefundRequestMetadata;

export const issues = pgTable("issues", {
  id: text("id").primaryKey(), // "iss_001"
  type: text("type").notNull(), // "decline", "missed_installment", "dispute", "refund_request"
  // Status flow: pending -> processing -> resolved/awaiting_review/escalated
  // - resolved: auto-executed with ≥90% confidence
  // - awaiting_review: executed with 70-89% confidence, human double-checks
  // - escalated: <70% confidence, human decides first
  status: text("status").notNull().default("pending"),
  customerId: text("customer_id")
    .notNull()
    .references(() => customers.id),
  transactionId: text("transaction_id")
    .notNull()
    .references(() => transactions.id),
  amountCents: integer("amount_cents").notNull(),
  metadata: jsonb("metadata").$type<IssueMetadata>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const issuesRelations = relations(issues, ({ one, many }) => ({
  customer: one(customers, {
    fields: [issues.customerId],
    references: [customers.id],
  }),
  transaction: one(transactions, {
    fields: [issues.transactionId],
    references: [transactions.id],
  }),
  statusHistory: many(statusHistory),
  decisions: many(decisions),
}));

// ============================================================================
// Status History
// ============================================================================

export const statusHistory = pgTable("status_history", {
  id: serial("id").primaryKey(),
  issueId: text("issue_id")
    .notNull()
    .references(() => issues.id),
  fromStatus: text("from_status"), // nullable for initial
  toStatus: text("to_status").notNull(),
  changedBy: text("changed_by").notNull(), // "system", "ai_agent", or user id
  changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
});

export const statusHistoryRelations = relations(statusHistory, ({ one }) => ({
  issue: one(issues, {
    fields: [statusHistory.issueId],
    references: [issues.id],
  }),
}));

// ============================================================================
// Decisions
// ============================================================================

export const decisions = pgTable("decisions", {
  id: serial("id").primaryKey(),
  issueId: text("issue_id")
    .notNull()
    .references(() => issues.id),
  decisionType: text("decision_type").notNull(), // "ai_recommendation", "human_review"
  action: text("action").notNull(), // "auto_resolve", "human_review", "escalate"
  confidence: integer("confidence"), // 0-100, nullable for human
  reasoning: text("reasoning").notNull(),
  humanAgrees: boolean("human_agrees"), // nullable, filled on human review
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const decisionsRelations = relations(decisions, ({ one }) => ({
  issue: one(issues, {
    fields: [decisions.issueId],
    references: [issues.id],
  }),
}));

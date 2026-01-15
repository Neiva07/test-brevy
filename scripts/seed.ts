import "dotenv/config";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "../lib/db/schema";
import customersData from "../data/customers.json";
import transactionsData from "../data/transactions.json";
import issuesData from "../data/payment_issues.json";

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

const db = drizzle(pool, { schema });

function dollarsToCents(dollars: number): number {
  return Math.round(dollars * 100);
}

async function seed() {
  console.log("Seeding database...");

  // Clear existing data (in reverse order of dependencies)
  console.log("Clearing existing data...");
  await db.delete(schema.decisions);
  await db.delete(schema.statusHistory);
  await db.delete(schema.issues);
  await db.delete(schema.transactions);
  await db.delete(schema.customers);

  // Seed customers
  console.log("Seeding customers...");
  const customers = customersData.map((c) => ({
    id: c.id,
    email: c.email,
    name: c.name,
    accountCreated: c.account_created,
    lifetimeTransactions: c.lifetime_transactions,
    lifetimeSpendCents: dollarsToCents(c.lifetime_spend),
    successfulPayments: c.successful_payments,
    failedPayments: c.failed_payments,
    disputesFiled: c.disputes_filed,
    disputesWon: c.disputes_won,
    currentInstallmentPlans: c.current_installment_plans,
    riskScore: c.risk_score,
    notes: c.notes ?? null,
  }));
  await db.insert(schema.customers).values(customers);
  console.log(`  Inserted ${customers.length} customers`);

  // Seed transactions
  console.log("Seeding transactions...");
  const transactions = transactionsData.map((t) => ({
    id: t.id,
    customerId: t.customer_id,
    merchant: t.merchant,
    amountCents: dollarsToCents(t.amount),
    paymentMethod: t.payment_method,
    status: t.status,
    failureReason: t.failure_reason ?? null,
    isRecurring: t.is_recurring ?? false,
    installmentPlan: t.installment_plan
      ? {
          totalInstallments: t.installment_plan.total_installments,
          amountPerInstallmentCents: dollarsToCents(t.installment_plan.amount_per_installment),
          installmentsPaid: t.installment_plan.installments_paid,
          nextDueDate: t.installment_plan.next_due_date,
        }
      : null,
    shipping: t.shipping
      ? {
          carrier: t.shipping.carrier,
          trackingNumber: t.shipping.tracking_number,
          status: t.shipping.status,
          estimatedDelivery: t.shipping.estimated_delivery,
          estimatedShipDate: t.shipping.estimated_ship_date,
          lastUpdate: t.shipping.last_update,
          lastLocation: t.shipping.last_location,
        }
      : null,
    subscription: t.subscription
      ? {
          monthsActive: t.subscription.months_active,
          monthlyCents: dollarsToCents(t.subscription.monthly_amount),
          nextShips: t.subscription.next_box_ships,
        }
      : null,
    createdAt: new Date(t.created_at),
  }));
  await db.insert(schema.transactions).values(transactions);
  console.log(`  Inserted ${transactions.length} transactions`);

  // Seed issues
  console.log("Seeding issues...");
  const issues = issuesData.map((i) => {
    let metadata: schema.IssueMetadata;

    switch (i.type) {
      case "decline":
        metadata = {
          errorCode: i.error_code!,
          autoRetryCount: i.auto_retry_count,
          isRecurring: i.is_recurring,
        };
        break;
      case "missed_installment":
        metadata = {
          installmentNumber: i.installment_number!,
          daysOverdue: i.days_overdue!,
        };
        break;
      case "dispute":
        metadata = {
          reason: i.reason!,
          daysSincePurchase: i.days_since_purchase!,
        };
        break;
      case "refund_request":
        metadata = {
          reason: i.reason!,
          daysSincePurchase: i.days_since_purchase!,
        };
        break;
      default:
        throw new Error(`Unknown issue type: ${i.type}`);
    }

    // Handle different amount field names per issue type
    const amount = i.amount ?? i.amount_due ?? 0;

    return {
      id: i.id,
      type: i.type,
      status: "pending" as const,
      customerId: i.customer_id,
      transactionId: i.transaction_id,
      amountCents: dollarsToCents(amount),
      metadata,
      createdAt: new Date(i.created_at),
      updatedAt: new Date(i.created_at),
    };
  });
  await db.insert(schema.issues).values(issues);
  console.log(`  Inserted ${issues.length} issues`);

  // Create initial status history entries
  console.log("Creating status history entries...");
  const statusEntries = issues.map((issue) => ({
    issueId: issue.id,
    fromStatus: null,
    toStatus: "pending",
    changedBy: "system",
  }));
  await db.insert(schema.statusHistory).values(statusEntries);
  console.log(`  Inserted ${statusEntries.length} status history entries`);

  console.log("Seeding complete!");
  await pool.end();
}

seed().catch((err) => {
  console.error("Error seeding database:", err);
  process.exit(1);
});

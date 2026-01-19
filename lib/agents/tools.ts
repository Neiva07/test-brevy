import { db } from "@/lib/db";
import { customers, transactions, issues } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

// Tool definitions for the Agent SDK
export const toolDefinitions = [
  {
    name: "get_customer_profile",
    description:
      "Get customer profile including risk score, payment history, and lifetime value. Use this to assess customer trustworthiness and determine if they deserve benefit of the doubt.",
    input_schema: {
      type: "object" as const,
      properties: {
        customer_id: {
          type: "string",
          description: "The customer ID (e.g., cust_042)",
        },
      },
      required: ["customer_id"],
    },
  },
  {
    name: "get_shipping_status",
    description:
      "Get shipping/delivery status for a transaction. Use this for disputes about items not received to verify delivery.",
    input_schema: {
      type: "object" as const,
      properties: {
        transaction_id: {
          type: "string",
          description: "The transaction ID (e.g., txn_5521)",
        },
      },
      required: ["transaction_id"],
    },
  },
  {
    name: "get_payment_retry_info",
    description:
      "Get payment retry history and failure details. Use this for declined payments to check if retry is possible.",
    input_schema: {
      type: "object" as const,
      properties: {
        transaction_id: {
          type: "string",
          description: "The transaction ID (e.g., txn_5521)",
        },
        issue_id: {
          type: "string",
          description: "The issue ID to get retry count from metadata",
        },
      },
      required: ["transaction_id"],
    },
  },
  {
    name: "get_installment_status",
    description:
      "Get installment plan details. Use this for missed installment issues to understand the plan status.",
    input_schema: {
      type: "object" as const,
      properties: {
        transaction_id: {
          type: "string",
          description: "The transaction ID (e.g., txn_4892)",
        },
      },
      required: ["transaction_id"],
    },
  },
  {
    name: "check_refund_eligibility",
    description:
      "Check if a transaction is eligible for refund based on time window and shipping status. Use this for refund requests.",
    input_schema: {
      type: "object" as const,
      properties: {
        transaction_id: {
          type: "string",
          description: "The transaction ID",
        },
        days_since_purchase: {
          type: "number",
          description: "Days since the purchase was made",
        },
      },
      required: ["transaction_id", "days_since_purchase"],
    },
  },
];

// Tool result types
export type CustomerProfileResult = {
  name: string;
  accountAgeDays: number;
  lifetimeSpendDollars: number;
  lifetimeTransactions: number;
  riskScore: string;
  paymentReliabilityPercent: number;
  successfulPayments: number;
  failedPayments: number;
  disputesFiled: number;
  disputesWon: number;
  activeInstallmentPlans: number;
  notes: string | null;
};

export type ShippingStatusResult = {
  hasShipping: boolean;
  status: string | null;
  deliveredAt: string | null;
  daysSinceDelivery: number | null;
  trackingNumber: string | null;
  carrier: string | null;
  lastLocation: string | null;
};

export type PaymentRetryResult = {
  transactionStatus: string;
  failureReason: string | null;
  isRecurring: boolean;
  attemptsMade: number;
  maxAttempts: number;
  canRetry: boolean;
};

export type InstallmentStatusResult = {
  hasInstallmentPlan: boolean;
  totalInstallments: number | null;
  installmentsPaid: number | null;
  installmentsRemaining: number | null;
  amountPerInstallmentDollars: number | null;
  nextDueDate: string | null;
};

export type RefundEligibilityResult = {
  daysSincePurchase: number;
  refundWindowDays: number;
  withinWindow: boolean;
  shippingStatus: string;
  hasShipped: boolean;
  canAutoRefund: boolean;
};

// Tool implementations
export async function executeGetCustomerProfile(
  customerId: string
): Promise<CustomerProfileResult> {
  const customer = await db.query.customers.findFirst({
    where: eq(customers.id, customerId),
  });

  if (!customer) {
    throw new Error(`Customer not found: ${customerId}`);
  }

  const accountCreatedDate = new Date(customer.accountCreated);
  const now = new Date();
  const accountAgeDays = Math.floor(
    (now.getTime() - accountCreatedDate.getTime()) / (1000 * 60 * 60 * 24)
  );

  const totalPayments = customer.successfulPayments + customer.failedPayments;
  const paymentReliabilityPercent =
    totalPayments > 0
      ? Math.round((customer.successfulPayments / totalPayments) * 100)
      : 100;

  return {
    name: customer.name,
    accountAgeDays,
    lifetimeSpendDollars: customer.lifetimeSpendCents / 100,
    lifetimeTransactions: customer.lifetimeTransactions,
    riskScore: customer.riskScore,
    paymentReliabilityPercent,
    successfulPayments: customer.successfulPayments,
    failedPayments: customer.failedPayments,
    disputesFiled: customer.disputesFiled,
    disputesWon: customer.disputesWon,
    activeInstallmentPlans: customer.currentInstallmentPlans,
    notes: customer.notes,
  };
}

export async function executeGetShippingStatus(
  transactionId: string
): Promise<ShippingStatusResult> {
  const transaction = await db.query.transactions.findFirst({
    where: eq(transactions.id, transactionId),
  });

  if (!transaction) {
    throw new Error(`Transaction not found: ${transactionId}`);
  }

  const shipping = transaction.shipping;

  if (!shipping) {
    return {
      hasShipping: false,
      status: null,
      deliveredAt: null,
      daysSinceDelivery: null,
      trackingNumber: null,
      carrier: null,
      lastLocation: null,
    };
  }

  let daysSinceDelivery: number | null = null;
  let deliveredAt: string | null = null;

  if (shipping.status === "delivered" && shipping.lastUpdate) {
    deliveredAt = shipping.lastUpdate;
    const deliveryDate = new Date(shipping.lastUpdate);
    const now = new Date();
    daysSinceDelivery = Math.floor(
      (now.getTime() - deliveryDate.getTime()) / (1000 * 60 * 60 * 24)
    );
  }

  return {
    hasShipping: true,
    status: shipping.status,
    deliveredAt,
    daysSinceDelivery,
    trackingNumber: shipping.trackingNumber,
    carrier: shipping.carrier,
    lastLocation: shipping.lastLocation || null,
  };
}

export async function executeGetPaymentRetryInfo(
  transactionId: string,
  issueId?: string
): Promise<PaymentRetryResult> {
  const transaction = await db.query.transactions.findFirst({
    where: eq(transactions.id, transactionId),
  });

  if (!transaction) {
    throw new Error(`Transaction not found: ${transactionId}`);
  }

  let attemptsMade = 0;

  // Get retry count from issue metadata if provided
  if (issueId) {
    const issue = await db.query.issues.findFirst({
      where: eq(issues.id, issueId),
    });

    if (issue && issue.metadata) {
      const metadata = issue.metadata as { autoRetryCount?: number };
      attemptsMade = metadata.autoRetryCount || 0;
    }
  }

  const maxAttempts = 3;
  const canRetry =
    attemptsMade < maxAttempts &&
    transaction.failureReason !== "card_expired";

  return {
    transactionStatus: transaction.status,
    failureReason: transaction.failureReason,
    isRecurring: transaction.isRecurring,
    attemptsMade,
    maxAttempts,
    canRetry,
  };
}

export async function executeGetInstallmentStatus(
  transactionId: string
): Promise<InstallmentStatusResult> {
  const transaction = await db.query.transactions.findFirst({
    where: eq(transactions.id, transactionId),
  });

  if (!transaction) {
    throw new Error(`Transaction not found: ${transactionId}`);
  }

  const plan = transaction.installmentPlan;

  if (!plan) {
    return {
      hasInstallmentPlan: false,
      totalInstallments: null,
      installmentsPaid: null,
      installmentsRemaining: null,
      amountPerInstallmentDollars: null,
      nextDueDate: null,
    };
  }

  return {
    hasInstallmentPlan: true,
    totalInstallments: plan.totalInstallments,
    installmentsPaid: plan.installmentsPaid,
    installmentsRemaining: plan.totalInstallments - plan.installmentsPaid,
    amountPerInstallmentDollars: plan.amountPerInstallmentCents / 100,
    nextDueDate: plan.nextDueDate,
  };
}

export async function executeCheckRefundEligibility(
  transactionId: string,
  daysSincePurchase: number
): Promise<RefundEligibilityResult> {
  const transaction = await db.query.transactions.findFirst({
    where: eq(transactions.id, transactionId),
  });

  if (!transaction) {
    throw new Error(`Transaction not found: ${transactionId}`);
  }

  const refundWindowDays = 14;
  const withinWindow = daysSincePurchase <= refundWindowDays;

  const shipping = transaction.shipping;
  let shippingStatus = "no_shipping";
  let hasShipped = false;

  if (shipping) {
    shippingStatus = shipping.status;
    hasShipped = shipping.status !== "not_shipped";
  }

  const canAutoRefund = withinWindow && !hasShipped;

  return {
    daysSincePurchase,
    refundWindowDays,
    withinWindow,
    shippingStatus,
    hasShipped,
    canAutoRefund,
  };
}

// Tool executor - routes tool calls to implementations
export async function executeTool(
  toolName: string,
  input: Record<string, unknown>
): Promise<unknown> {
  switch (toolName) {
    case "get_customer_profile":
      return executeGetCustomerProfile(input.customer_id as string);

    case "get_shipping_status":
      return executeGetShippingStatus(input.transaction_id as string);

    case "get_payment_retry_info":
      return executeGetPaymentRetryInfo(
        input.transaction_id as string,
        input.issue_id as string | undefined
      );

    case "get_installment_status":
      return executeGetInstallmentStatus(input.transaction_id as string);

    case "check_refund_eligibility":
      return executeCheckRefundEligibility(
        input.transaction_id as string,
        input.days_since_purchase as number
      );

    default:
      throw new Error(`Unknown tool: ${toolName}`);
  }
}

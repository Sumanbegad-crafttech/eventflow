import { z } from "zod";
import { Decimal } from "decimal.js";
import { MIN_EVENT_ESTIMATED_BUDGET } from "./event-form-validation";

const DECIMAL_PATTERN = /^\d+(\.\d{1,2})?$/;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const START_TIME_PATTERN = /^([01]?\d|2[0-3]):[0-5]\d$/;

function optionalStartTimeField(label: string) {
  return z
    .string()
    .trim()
    .optional()
    .transform((val) => (val && val.length > 0 ? val : null))
    .refine((val) => val === null || START_TIME_PATTERN.test(val), {
      message: `${label} must be a valid 24-hour time (HH:MM)`,
    })
    .transform((val) => {
      if (val === null) return null;
      const [h, m] = val.split(":");
      return `${h.padStart(2, "0")}:${m}`;
    });
}

function optionalTrimmedString(maxLen: number) {
  return z
    .string()
    .trim()
    .max(maxLen, `Must be at most ${maxLen} characters`)
    .optional()
    .transform((val) => (val && val.length > 0 ? val : null));
}

function requiredTrimmedString(label: string, maxLen: number) {
  return z
    .string()
    .trim()
    .min(1, `${label} is required`)
    .max(maxLen, `${label} must be at most ${maxLen} characters`);
}

function moneyString(
  label: string,
  { positiveOnly = false, min }: { positiveOnly?: boolean; min?: number } = {},
) {
  return z
    .string()
    .trim()
    .min(1, `${label} is required`)
    .refine((val) => DECIMAL_PATTERN.test(val), {
      message: `${label} must be a valid number with at most 2 decimal places`,
    })
    .refine(
      (val) => {
        if (!DECIMAL_PATTERN.test(val)) return false;
        const d = new Decimal(val);
        if (min !== undefined && d.lt(min)) return false;
        return positiveOnly ? d.gt(0) : d.gte(0);
      },
      {
        message:
          min !== undefined
            ? `${label} must be at least ${min}`
            : positiveOnly
              ? `${label} must be greater than 0`
              : `${label} cannot be negative`,
      },
    )
    .transform((val) => new Decimal(val).toFixed(2));
}

function optionalMoneyString(label: string) {
  return z
    .string()
    .trim()
    .optional()
    .transform((val) => (val && val.length > 0 ? val : null))
    .refine((val) => val === null || DECIMAL_PATTERN.test(val), {
      message: `${label} must be a valid number with at most 2 decimal places`,
    })
    .transform((val) => (val === null ? null : new Decimal(val).toFixed(2)));
}

function optionalDefaultZeroMoneyString(label: string) {
  return z
    .string()
    .trim()
    .optional()
    .transform((val) => (val && val.length > 0 ? val : "0.00"))
    .refine((val) => DECIMAL_PATTERN.test(val), {
      message: `${label} must be a valid number with at most 2 decimal places`,
    })
    .refine((val) => DECIMAL_PATTERN.test(val) && new Decimal(val).gte(0), {
      message: `${label} cannot be negative`,
    })
    .transform((val) => new Decimal(val).toFixed(2));
}

function isoDateField(label: string) {
  return z
    .string()
    .trim()
    .min(1, `${label} is required`)
    .refine((val) => ISO_DATE_PATTERN.test(val), {
      message: `${label} must be a valid date (YYYY-MM-DD)`,
    })
    .transform((val) => {
      const date = new Date(`${val}T00:00:00.000Z`);
      if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== val) {
        return null;
      }
      return date;
    })
    .refine((val): val is Date => val !== null, {
      message: `${label} is not a valid calendar date`,
    });
}

function optionalIsoDateField(label: string) {
  return z
    .string()
    .trim()
    .optional()
    .transform((val) => (val && val.length > 0 ? val : null))
    .refine((val) => val === null || ISO_DATE_PATTERN.test(val), {
      message: `${label} must be a valid date (YYYY-MM-DD)`,
    })
    .transform((val) => {
      if (val === null) return null;
      const date = new Date(`${val}T00:00:00.000Z`);
      if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== val) {
        return "INVALID" as const;
      }
      return date;
    })
    .refine((val): val is Date | null => val !== "INVALID", {
      message: `${label} is not a valid calendar date`,
    });
}

export const vendorCategoryEnum = z.enum([
  "PHOTOGRAPHER",
  "DECORATOR",
  "CATERER",
  "DJ",
  "FLORIST",
  "MAKEUP_ARTIST",
  "TRANSPORTATION",
  "OTHER",
]);

export const eventStatusEnum = z.enum([
  "NEW",
  "CONFIRMED",
  "IN_PROGRESS",
  "COMPLETED",
  "CANCELLED",
]);

export const taskPriorityEnum = z.enum(["LOW", "MEDIUM", "HIGH"]);
export const taskStatusEnum = z.enum(["TODO", "IN_PROGRESS", "COMPLETED"]);

export const expenseCategoryEnum = z.enum([
  "DECORATION",
  "CATERING",
  "PHOTOGRAPHY",
  "TRANSPORTATION",
  "VENUE",
  "OTHER",
]);

export const vendorFormSchema = z.object({
  vendorName: requiredTrimmedString("Vendor Name", 120),
  businessName: requiredTrimmedString("Business Name", 150),
  contactNumber: requiredTrimmedString("Contact Number", 40),
  email: z
    .string()
    .trim()
    .max(160, "Email must be at most 160 characters")
    .optional()
    .transform((val) => (val && val.length > 0 ? val : null))
    .refine((val) => val === null || z.string().email().safeParse(val).success, {
      message: "Please enter a valid email address",
    }),
  serviceCategory: vendorCategoryEnum,
  charges: moneyString("Charges"),
  notes: optionalTrimmedString(1000),
});

export const createEventSchema = z
  .object({
    name: requiredTrimmedString("Event Name", 160),
    customerId: z
      .string()
      .trim()
      .optional()
      .transform((val) => (val && val.length > 0 ? val : null)),
    customerName: z
      .string()
      .trim()
      .max(120, "Customer Name must be at most 120 characters")
      .optional()
      .default(""),
    customerEmail: z
      .string()
      .trim()
      .max(160, "Customer Email must be at most 160 characters")
      .optional()
      .transform((val) => (val && val.length > 0 ? val : null))
      .refine((val) => val === null || z.string().email().safeParse(val).success, {
        message: "Please enter a valid customer email address",
      }),
    customerPhone: optionalTrimmedString(40),
    eventType: requiredTrimmedString("Event Type", 80),
    eventDate: isoDateField("Event Date"),
    startTime: optionalStartTimeField("Start Time"),
    eventLocation: requiredTrimmedString("Event Location", 200),
    guestCount: z.coerce
      .number()
      .int("Guest count must be a whole number")
      .min(1, "Guest count must be at least 1")
      .max(100000, "Guest count must be at most 100,000"),
    packageTitle: optionalTrimmedString(160),
    sellingAmount: moneyString("Selling Amount"),
    taxAmount: optionalDefaultZeroMoneyString("Tax included in price (GST)"),
    estimatedBudget: moneyString("Estimated Budget", { min: MIN_EVENT_ESTIMATED_BUDGET }),
    status: eventStatusEnum.default("NEW"),
    notes: optionalTrimmedString(2000),
  })
  .superRefine((data, ctx) => {
    if (!data.customerId && data.customerName.trim().length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["customerName"],
        message: "Select an existing customer or enter a new customer's full name",
      });
    }
  });

export const updateEventSchema = z.object({
  name: requiredTrimmedString("Event Name", 160),
  eventType: requiredTrimmedString("Event Type", 80),
  eventDate: isoDateField("Event Date"),
  startTime: optionalStartTimeField("Start Time"),
  eventLocation: requiredTrimmedString("Event Location", 200),
  guestCount: z.coerce
    .number()
    .int("Guest count must be a whole number")
    .min(1, "Guest count must be at least 1")
    .max(100000, "Guest count must be at most 100,000"),
  packageTitle: optionalTrimmedString(160),
  sellingAmount: moneyString("Selling Amount"),
  taxAmount: optionalDefaultZeroMoneyString("Tax included in price (GST)"),
  estimatedBudget: moneyString("Estimated Budget"),
  status: eventStatusEnum,
  notes: optionalTrimmedString(2000),
});

/**
 * Validates Update Event submissions while enforcing the 500 budget minimum
 * only when the user modified Estimated Budget away from its saved DB value.
 */
export function parseUpdateEventWithSavedBudget(
  formData: FormData,
  savedEstimatedBudget: string,
): ValidationResult<z.infer<typeof updateEventSchema>> {
  const parsed = parseFormWithSchema(formData, updateEventSchema);
  if (!parsed.ok) return parsed;

  const submittedBudget = new Decimal(parsed.data.estimatedBudget);
  const savedBudget = new Decimal(savedEstimatedBudget || "0");
  if (!submittedBudget.eq(savedBudget) && submittedBudget.lt(MIN_EVENT_ESTIMATED_BUDGET)) {
    const msg = `Estimated Budget must be at least ${MIN_EVENT_ESTIMATED_BUDGET} when changed`;
    return {
      ok: false,
      fieldErrors: { estimatedBudget: msg },
      formError: msg,
    };
  }
  return parsed;
}

export const eventNotesSchema = z.object({
  notes: optionalTrimmedString(2000),
});

export const assignVendorSchema = z.object({
  vendorId: requiredTrimmedString("Vendor", 64),
  agreedCharge: optionalMoneyString("Agreed Charge"),
  notes: optionalTrimmedString(500),
});

export const updateEventVendorSchema = z.object({
  eventVendorId: requiredTrimmedString("Assignment ID", 64),
  agreedCharge: optionalMoneyString("Agreed Charge"),
  notes: optionalTrimmedString(500),
});

export const taskFormSchema = z.object({
  eventId: requiredTrimmedString("Related Event", 64),
  title: requiredTrimmedString("Task Title", 160),
  description: optionalTrimmedString(1500),
  dueDate: optionalIsoDateField("Due Date"),
  priority: taskPriorityEnum,
  status: taskStatusEnum,
});

export const expenseFormSchema = z.object({
  eventId: requiredTrimmedString("Related Event", 64),
  eventVendorId: optionalTrimmedString(64),
  title: requiredTrimmedString("Expense Title", 160),
  category: expenseCategoryEnum,
  amount: moneyString("Amount", { positiveOnly: true }),
  expenseDate: isoDateField("Expense Date"),
  description: optionalTrimmedString(1000),
});

export const eventPaymentFormSchema = z.object({
  eventId: requiredTrimmedString("Related Event", 64),
  amount: moneyString("Amount", { positiveOnly: true }),
  receivedDate: isoDateField("Received Date"),
  note: optionalTrimmedString(500),
});

export const setupChecklistDismissSchema = z.object({
  dismissed: z.enum(["true", "false"]).transform((v) => v === "true"),
});

export const setupChecklistStepSchema = z.object({
  step: z.enum(["themeBlock", "productTagged", "testOrder"]),
  done: z.enum(["true", "false"]).transform((v) => v === "true"),
});

export const shopSettingsSchema = z.object({
  autoCreateDefaultTasks: z.enum(["true", "false"]).transform((v) => v === "true"),
});

export const storefrontBadgeSchema = z.object({
  hideStorefrontBadge: z.enum(["true", "false"]).transform((v) => v === "true"),
});

export const bookingDetailsSchema = z.object({
  eventDate: optionalIsoDateField("Event date"),
  startTime: optionalStartTimeField("Start time"),
  eventLocation: requiredTrimmedString("Event location", 200),
  guestCount: z.coerce
    .number()
    .int("Guest count must be a whole number")
    .min(1, "Guest count must be at least 1")
    .max(100000, "Guest count is too large"),
  bookingAmount: optionalMoneyString("Booking amount"),
  additionalRequirements: optionalTrimmedString(2000),
});

export const deleteBookingSchema = z.object({
  bookingId: requiredTrimmedString("Booking ID", 64),
});

export const markBookingPaidSchema = z.object({
  bookingId: requiredTrimmedString("Booking ID", 64),
});

export type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; fieldErrors: Record<string, string>; formError: string };

export function parseFormWithSchema<TSchema extends z.ZodTypeAny>(
  formData: FormData,
  schema: TSchema,
): ValidationResult<z.infer<TSchema>> {
  const raw: Record<string, string> = {};
  for (const [key, value] of formData.entries()) {
    if (typeof value === "string") {
      raw[key] = value;
    }
  }

  const parsed = schema.safeParse(raw);
  if (parsed.success) {
    return { ok: true, data: parsed.data };
  }

  const fieldErrors: Record<string, string> = {};
  for (const issue of parsed.error.issues) {
    const field = issue.path[0] ? String(issue.path[0]) : "_form";
    if (!fieldErrors[field]) {
      fieldErrors[field] = issue.message;
    }
  }

  return {
    ok: false,
    fieldErrors,
    formError: Object.values(fieldErrors)[0] ?? "Invalid form input",
  };
}

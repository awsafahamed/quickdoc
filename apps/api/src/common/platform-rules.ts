import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Business rules administrators can change at runtime (Admin → Business rules).
 * Values are stored in AdminSetting under `rules.<KEY>`; until set, the environment variable of
 * the same name (where one exists) or the built-in default applies. Every instance reloads them
 * every minute, and immediately after an admin edit on the instance that served it.
 */
export type RuleDefinition = {
  key: string;
  label: string;
  description: string;
  unit: 'km' | 'hours' | 'days' | 'percent' | 'switch' | 'share';
  min: number;
  max: number;
  default: number;
  env?: string;
  group: 'Delivery' | 'Orders' | 'Money' | 'Customers';
};

export const RULE_DEFINITIONS: RuleDefinition[] = [
  { key: 'MAX_DELIVERY_DISTANCE_KM', label: 'Maximum delivery distance', description: 'Orders further than this from the shop are refused.', unit: 'km', min: 1, max: 500, default: 50, env: 'MAX_DELIVERY_DISTANCE_KM', group: 'Delivery' },
  { key: 'RIDER_DISPATCH_RADIUS_KM', label: 'Rider search radius', description: 'Online riders within this distance of the shop are offered a ready order.', unit: 'km', min: 1, max: 100, default: 8, group: 'Delivery' },
  { key: 'RIDER_LOCATION_MAX_AGE_HOURS', label: 'Rider offer window after last seen', description: 'A rider who is online but closed the app is still offered jobs (and gets a phone alert) for this long after their location was last updated.', unit: 'hours', min: 1, max: 48, default: 12, group: 'Delivery' },
  { key: 'BICYCLE_MAX_DISTANCE_KM', label: 'Bicycle trip limit', description: 'Riders on a bicycle are only offered jobs where rider to shop plus shop to customer is within this distance.', unit: 'km', min: 1, max: 50, default: 5, group: 'Delivery' },
  { key: 'RIDER_DELIVERY_SHARE', label: 'Rider share of delivery fee', description: 'Part of the delivery fee paid to the rider (1 = all of it).', unit: 'share', min: 0, max: 1, default: 1, group: 'Money' },
  { key: 'CUSTOMER_SERVICE_FEE_RATE', label: 'Customer service fee (percentage)', description: 'Added to each order on top of the flat service fee, as a share of printing and items.', unit: 'share', min: 0, max: 0.3, default: 0, group: 'Money' },
  { key: 'SHOP_COMMISSION_RATE', label: 'Platform commission on printing', description: 'Default commission for shops without a plan, taken from printing and items on new orders.', unit: 'share', min: 0, max: 0.9, default: 0.1, group: 'Money' },
  { key: 'SHOP_ACCEPTANCE_TIMEOUT_HOURS', label: 'Shop acceptance time limit', description: 'Orders not accepted in this time are cancelled automatically.', unit: 'hours', min: 1, max: 168, default: 24, env: 'SHOP_ACCEPTANCE_TIMEOUT_HOURS', group: 'Orders' },
  { key: 'AUTO_COMPLETE_HOURS', label: 'Auto-complete after delivery', description: 'Delivered orders the customer has not confirmed are completed after this.', unit: 'hours', min: 1, max: 720, default: 48, group: 'Orders' },
  { key: 'DOCUMENT_RETENTION_DAYS', label: 'Keep uploaded documents', description: 'Uploaded files not used in an order are deleted after this many days.', unit: 'days', min: 1, max: 365, default: 30, group: 'Customers' },
  { key: 'GUEST_CHECKOUT_ENABLED', label: 'Guest checkout', description: 'Let customers order without creating an account.', unit: 'switch', min: 0, max: 1, default: 1, group: 'Customers' },
];

const definitions = new Map(RULE_DEFINITIONS.map((rule) => [rule.key, rule]));
let stored: Record<string, number> = {};

function fallback(rule: RuleDefinition): number {
  const fromEnv = rule.env ? Number(process.env[rule.env]) : Number.NaN;
  return Number.isFinite(fromEnv) && fromEnv >= rule.min && fromEnv <= rule.max ? fromEnv : rule.default;
}

/** Current value of a business rule (synchronous; served from memory). */
export function rule(key: string): number {
  const definition = definitions.get(key);
  if (!definition) throw new Error(`Unknown business rule ${key}`);
  const value = stored[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback(definition);
}

export function ruleSnapshot() {
  return RULE_DEFINITIONS.map((definition) => ({
    ...definition,
    value: rule(definition.key),
    customised: typeof stored[definition.key] === 'number',
    fallback: fallback(definition),
  }));
}

export function validateRule(key: string, value: number): string | null {
  const definition = definitions.get(key);
  if (!definition) return 'Business rule was not found';
  if (!Number.isFinite(value) || value < definition.min || value > definition.max) return `${definition.label} must be between ${definition.min} and ${definition.max}`;
  if (definition.unit === 'switch' && value !== 0 && value !== 1) return `${definition.label} must be on or off`;
  return null;
}

export async function loadRules(prisma: PrismaService): Promise<void> {
  const rows = await prisma.adminSetting.findMany({ where: { key: { startsWith: 'rules.' } } });
  const next: Record<string, number> = {};
  for (const row of rows) {
    const key = row.key.slice('rules.'.length);
    const value = Number(row.value);
    if (definitions.has(key) && validateRule(key, value) === null) next[key] = value;
  }
  stored = next;
}

/** Test helper. */
export function setRulesForTesting(values: Record<string, number>) {
  stored = { ...values };
}

@Injectable()
export class PlatformRulesService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(PlatformRulesService.name);
  private timer: NodeJS.Timeout | null = null;
  constructor(private readonly prisma: PrismaService) {}

  async onApplicationBootstrap(): Promise<void> {
    if (process.env.NODE_ENV === 'test') return;
    await this.refresh();
    this.timer = setInterval(() => void this.refresh(), 60_000);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async refresh(): Promise<void> {
    try { await loadRules(this.prisma); } catch (error) {
      this.logger.warn(`Business rules could not be loaded: ${error instanceof Error ? error.message : 'unknown error'}`);
    }
  }
}

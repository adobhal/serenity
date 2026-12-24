import type { Redis } from 'ioredis';
import type { AppConfig } from '../config.js';
import { Errors } from './errors.js';
import { dateOnlyToEpochMs } from './time.js';

export interface ExtensivExportFilters {
  warehouses?: string[];
  transaction_type?: string;
  statuses?: string[];
  category?: string;
  charge_ids?: string[];
  created_from?: string;
  created_to?: string;
  confirmed_from?: string;
  confirmed_to?: string;
  invoice_number?: string;
  event_id?: string;
  transaction_id?: string;
  customer_name?: string;
  customer_id?: string;
}

export interface ExtensivClient {
  exportChargesCsv(filters: ExtensivExportFilters): Promise<string>;
  pingHealth(): Promise<{ ok: boolean; message: string }>;
}

const TOKEN_KEY = 'whrep:extensiv:bearer';
const TOKEN_LOCK_KEY = 'whrep:extensiv:bearer_lock';

export class LiveExtensivClient implements ExtensivClient {
  constructor(
    private readonly config: AppConfig,
    private readonly redis: Redis,
  ) {}

  private async getBearerToken(forceRefresh = false): Promise<string> {
    if (!this.config.EXTENSIV_ORG_KEY || !this.config.EXTENSIV_CLIENT_ID || !this.config.EXTENSIV_CLIENT_SECRET) {
      throw Errors.badGateway('Extensiv credentials are not configured.');
    }
    if (!forceRefresh) {
      const cached = await this.redis.get(TOKEN_KEY);
      if (cached) return cached;
    }

    const lock = await this.redis.set(TOKEN_LOCK_KEY, '1', 'EX', 15, 'NX');
    if (!lock) {
      for (let i = 0; i < 15; i++) {
        await new Promise((r) => setTimeout(r, 250));
        const cached = await this.redis.get(TOKEN_KEY);
        if (cached) return cached;
      }
    }

    try {
      const basic = Buffer.from(
        `${this.config.EXTENSIV_CLIENT_ID}:${this.config.EXTENSIV_CLIENT_SECRET}`,
      ).toString('base64');
      const url = `${this.config.EXTENSIV_AUTH_URL}/auth/token?orgkey=${encodeURIComponent(this.config.EXTENSIV_ORG_KEY)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basic}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        throw Errors.badGateway(`Extensiv authentication failed (${res.status}).`);
      }
      const json = (await res.json()) as { access_token?: string; token?: string };
      const token = json.access_token ?? json.token;
      if (!token) {
        throw Errors.badGateway('Extensiv authentication response missing access token.');
      }
      await this.redis.set(TOKEN_KEY, token, 'EX', 30 * 60);
      return token;
    } finally {
      if (lock) await this.redis.del(TOKEN_LOCK_KEY);
    }
  }

  async exportChargesCsv(filters: ExtensivExportFilters, retried = false): Promise<string> {
    const token = await this.getBearerToken(retried);
    const tz = this.config.APP_TIMEZONE;
    const payload: Record<string, unknown> = {
      warehouses: filters.warehouses,
      transactionType: filters.transaction_type,
      statuses: filters.statuses,
      category: filters.category,
      chargeIds: filters.charge_ids,
      invoiceNumber: filters.invoice_number,
      eventId: filters.event_id,
      transactionId: filters.transaction_id,
      customerName: filters.customer_name,
      customerId: filters.customer_id,
    };
    if (filters.created_from) {
      payload.createdFrom = dateOnlyToEpochMs(filters.created_from, tz, false);
    }
    if (filters.created_to) {
      payload.createdTo = dateOnlyToEpochMs(filters.created_to, tz, true);
    }
    if (filters.confirmed_from) {
      payload.confirmedFrom = dateOnlyToEpochMs(filters.confirmed_from, tz, false);
    }
    if (filters.confirmed_to) {
      payload.confirmedTo = dateOnlyToEpochMs(filters.confirmed_to, tz, true);
    }

    const res = await fetch(`${this.config.EXTENSIV_API_URL}/charges/chargeExporter`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'text/csv, application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(45_000),
    });

    if (res.status === 401 && !retried) {
      await this.redis.del(TOKEN_KEY);
      return this.exportChargesCsv(filters, true);
    }
    if (!res.ok) {
      throw Errors.badGateway(`Extensiv charges export failed (${res.status}).`);
    }
    return res.text();
  }

  async pingHealth(): Promise<{ ok: boolean; message: string }> {
    try {
      await this.getBearerToken(false);
      return { ok: true, message: 'Extensiv authentication succeeded.' };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'Extensiv health check failed.',
      };
    }
  }
}

export class InMemoryExtensivClient implements ExtensivClient {
  async exportChargesCsv(_filters: ExtensivExportFilters): Promise<string> {
    return 'Charge ID,Customer,Amount\r\nCHG-1,Acme Commerce LLC,125.00\r\n';
  }

  async pingHealth(): Promise<{ ok: boolean; message: string }> {
    return { ok: true, message: 'Extensiv stub client is healthy.' };
  }
}

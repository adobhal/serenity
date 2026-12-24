import type { Redis } from 'ioredis';
import type { AppConfig } from '../config.js';
import { Errors } from './errors.js';

export interface BillCustomer {
  id: string;
  name: string;
  email?: string;
  archived?: boolean;
}

export interface BillCatalogItem {
  id: string;
  name: string;
  price?: number;
  type?: string;
}

export interface BillDraftInvoice {
  id: string;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate: string;
  customerId: string;
  amount?: number;
  invoiceLineItems?: Array<{
    id?: string;
    itemId?: string;
    classifications?: { itemId?: string };
    quantity?: number;
    price?: number;
    description?: string;
  }>;
}

export interface BillPushLine {
  itemId: string;
  quantity: number;
  price: number;
  description: string;
}

export interface BillClient {
  listCustomers(forceRefresh?: boolean): Promise<BillCustomer[]>;
  listItems(forceRefresh?: boolean): Promise<BillCatalogItem[]>;
  createItem(input: { name: string; type: string; price?: number }): Promise<BillCatalogItem>;
  listDraftInvoices(customerId: string): Promise<BillDraftInvoice[]>;
  getInvoice(invoiceId: string): Promise<BillDraftInvoice>;
  createDraftInvoice(input: {
    customerId: string;
    invoiceNumber: string;
    invoiceDate: string;
    dueDate: string;
  }): Promise<BillDraftInvoice>;
  appendLinesToDraft(draftId: string, newLines: BillPushLine[]): Promise<BillDraftInvoice>;
}

const SESSION_KEY = 'whrep:bill:session_id';
const SESSION_LOCK_KEY = 'whrep:bill:session_lock';
const CUSTOMERS_CACHE_KEY = 'whrep:bill:customers';
const ITEMS_CACHE_KEY = 'whrep:bill:items';
const CACHE_TTL_SEC = 600; // 10 minutes
const STALE_TTL_SEC = 3600; // 1 hour SWR fallback

export class LiveBillClient implements BillClient {
  constructor(
    private readonly config: AppConfig,
    private readonly redis: Redis,
  ) {}

  private ensureConfigured(): void {
    if (
      !this.config.BILL_DEV_KEY ||
      !this.config.BILL_USERNAME ||
      !this.config.BILL_PASSWORD ||
      !this.config.BILL_ORG_ID
    ) {
      throw Errors.badGateway('Bill.com integration credentials are not configured.');
    }
  }

  /**
   * Single-flight Redis lock prevents concurrent 401 storms from invalidating each other's sessions.
   */
  private async getSessionId(forceRefresh = false): Promise<string> {
    this.ensureConfigured();
    if (!forceRefresh) {
      const cached = await this.redis.get(SESSION_KEY);
      if (cached) {
        await this.redis.expire(SESSION_KEY, 35 * 60);
        return cached;
      }
    }

    const lockAcquired = await this.redis.set(SESSION_LOCK_KEY, '1', 'EX', 15, 'NX');
    if (!lockAcquired) {
      for (let i = 0; i < 15; i++) {
        await new Promise((r) => setTimeout(r, 250));
        const cached = await this.redis.get(SESSION_KEY);
        if (cached) return cached;
      }
    }

    try {
      const form = new URLSearchParams({
        userName: this.config.BILL_USERNAME,
        password: this.config.BILL_PASSWORD,
        orgId: this.config.BILL_ORG_ID,
        devKey: this.config.BILL_DEV_KEY,
      });
      const res = await fetch(`${this.config.BILL_API_V2_URL}/Login.json`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
        signal: AbortSignal.timeout(15_000),
      });
      const json = (await res.json()) as {
        response_message?: string;
        response_data?: { sessionId?: string; error_message?: string };
      };
      if (!res.ok || json.response_message === 'Error' || !json.response_data?.sessionId) {
        throw Errors.badGateway(
          `Bill.com login failed: ${json.response_data?.error_message ?? res.statusText}`,
        );
      }
      const sessionId = json.response_data.sessionId;
      await this.redis.set(SESSION_KEY, sessionId, 'EX', 35 * 60);
      return sessionId;
    } catch (err) {
      if (err instanceof Error && err.name === 'TimeoutError') {
        throw Errors.gatewayTimeout('Bill.com authentication timed out.');
      }
      throw err;
    } finally {
      if (lockAcquired) {
        await this.redis.del(SESSION_LOCK_KEY);
      }
    }
  }

  private async v3Request<T>(path: string, init?: RequestInit, retried = false): Promise<T> {
    const sessionId = await this.getSessionId(retried);
    const res = await fetch(`${this.config.BILL_API_V3_URL}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        devKey: this.config.BILL_DEV_KEY,
        sessionId,
        ...(init?.headers ?? {}),
      },
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status === 401 && !retried) {
      await this.redis.del(SESSION_KEY);
      return this.v3Request<T>(path, init, true);
    }
    if (!res.ok) {
      const body = await res.text();
      throw Errors.badGateway(`Bill.com API error (${res.status}): ${body.slice(0, 300)}`);
    }
    return (await res.json()) as T;
  }

  private async v2Post<T>(endpoint: string, data: Record<string, unknown>, retried = false): Promise<T> {
    const sessionId = await this.getSessionId(retried);
    const form = new URLSearchParams({
      devKey: this.config.BILL_DEV_KEY,
      sessionId,
      data: JSON.stringify(data),
    });
    const res = await fetch(`${this.config.BILL_API_V2_URL}/${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status === 401 && !retried) {
      await this.redis.del(SESSION_KEY);
      return this.v2Post<T>(endpoint, data, true);
    }
    const json = (await res.json()) as {
      response_message?: string;
      response_data?: T & { error_code?: string; error_message?: string };
    };
    // Bill.com v2 returns HTTP 200 with response_message: "Error" on business/auth failures
    if (!res.ok || json.response_message === 'Error') {
      if (json.response_data?.error_code === 'BDC_1109' && !retried) {
        await this.redis.del(SESSION_KEY);
        return this.v2Post<T>(endpoint, data, true);
      }
      throw Errors.badGateway(
        `Bill.com operation failed: ${json.response_data?.error_message ?? res.statusText}`,
      );
    }
    return json.response_data as T;
  }

  async listCustomers(forceRefresh = false): Promise<BillCustomer[]> {
    const staleKey = `${CUSTOMERS_CACHE_KEY}:stale`;
    if (!forceRefresh) {
      const cached = await this.redis.get(CUSTOMERS_CACHE_KEY);
      if (cached) return JSON.parse(cached) as BillCustomer[];
    }
    try {
      const all: BillCustomer[] = [];
      let nextPage: string | undefined;
      do {
        const qs = new URLSearchParams({ max: '100', filters: 'archived:eq:false' });
        if (nextPage) qs.set('page', nextPage);
        const page = await this.v3Request<{ results?: BillCustomer[]; nextPage?: string }>(
          `/customers?${qs.toString()}`,
        );
        if (page.results) all.push(...page.results);
        nextPage = page.nextPage;
      } while (nextPage);

      await this.redis.set(CUSTOMERS_CACHE_KEY, JSON.stringify(all), 'EX', CACHE_TTL_SEC);
      await this.redis.set(staleKey, JSON.stringify(all), 'EX', STALE_TTL_SEC);
      return all;
    } catch (err) {
      const stale = await this.redis.get(staleKey);
      if (stale && !forceRefresh) return JSON.parse(stale) as BillCustomer[];
      throw err;
    }
  }

  async listItems(forceRefresh = false): Promise<BillCatalogItem[]> {
    const staleKey = `${ITEMS_CACHE_KEY}:stale`;
    if (!forceRefresh) {
      const cached = await this.redis.get(ITEMS_CACHE_KEY);
      if (cached) return JSON.parse(cached) as BillCatalogItem[];
    }
    try {
      const all: BillCatalogItem[] = [];
      let nextPage: string | undefined;
      do {
        const qs = new URLSearchParams({ max: '100', filters: 'archived:eq:false' });
        if (nextPage) qs.set('page', nextPage);
        const page = await this.v3Request<{ results?: BillCatalogItem[]; nextPage?: string }>(
          `/classifications/items?${qs.toString()}`,
        );
        if (page.results) all.push(...page.results);
        nextPage = page.nextPage;
      } while (nextPage);

      await this.redis.set(ITEMS_CACHE_KEY, JSON.stringify(all), 'EX', CACHE_TTL_SEC);
      await this.redis.set(staleKey, JSON.stringify(all), 'EX', STALE_TTL_SEC);
      return all;
    } catch (err) {
      const stale = await this.redis.get(staleKey);
      if (stale && !forceRefresh) return JSON.parse(stale) as BillCatalogItem[];
      throw err;
    }
  }

  async createItem(input: { name: string; type: string; price?: number }): Promise<BillCatalogItem> {
    const created = await this.v3Request<BillCatalogItem>('/classifications/items', {
      method: 'POST',
      body: JSON.stringify({
        name: input.name,
        type: input.type,
        price: input.price,
      }),
    });
    await this.redis.del(ITEMS_CACHE_KEY);
    return created;
  }

  async listDraftInvoices(customerId: string): Promise<BillDraftInvoice[]> {
    const trimmed = customerId.trim();
    if (!/^[A-Za-z0-9._-]+$/.test(trimmed)) {
      throw new Error('Invalid Bill.com customerId format.');
    }
    const qs = new URLSearchParams({
      max: '10',
      filters: `customerId:eq:${trimmed},status:eq:DRAFT`,
    });
    const res = await this.v3Request<{ results?: BillDraftInvoice[] }>(`/invoices?${qs.toString()}`);
    return res.results ?? [];
  }

  async getInvoice(invoiceId: string): Promise<BillDraftInvoice> {
    return this.v3Request<BillDraftInvoice>(`/invoices/${encodeURIComponent(invoiceId)}`);
  }

  async createDraftInvoice(input: {
    customerId: string;
    invoiceNumber: string;
    invoiceDate: string;
    dueDate: string;
  }): Promise<BillDraftInvoice> {
    return this.v2Post<BillDraftInvoice>('Crud/Create/Invoice.json', {
      obj: {
        entity: 'Invoice',
        isActive: '5',
        customerId: input.customerId,
        invoiceNumber: input.invoiceNumber,
        invoiceDate: input.invoiceDate,
        dueDate: input.dueDate,
        invoiceLineItems: [],
      },
    });
  }

  async appendLinesToDraft(draftId: string, newLines: BillPushLine[]): Promise<BillDraftInvoice> {
    const draft = await this.getInvoice(draftId);
    const preservedLines = (draft.invoiceLineItems ?? [])
      .filter((line) => Boolean(line.id) && line.quantity !== undefined && line.price !== undefined)
      .map((line) => ({
        entity: 'InvoiceLineItem',
        id: line.id,
        itemId: line.classifications?.itemId ?? line.itemId,
        quantity: line.quantity,
        price: line.price,
        description: line.description ?? '---',
      }));

    const appendedLines = newLines.map((line) => ({
      entity: 'InvoiceLineItem',
      itemId: line.itemId,
      quantity: line.quantity,
      price: line.price,
      description: line.description || '---',
    }));

    return this.v2Post<BillDraftInvoice>('Crud/Update/Invoice.json', {
      obj: {
        entity: 'Invoice',
        id: draft.id,
        customerId: draft.customerId,
        invoiceNumber: draft.invoiceNumber,
        invoiceDate: draft.invoiceDate,
        dueDate: draft.dueDate,
        invoiceLineItems: [...preservedLines, ...appendedLines],
      },
    });
  }
}

export class InMemoryBillClient implements BillClient {
  public customers: BillCustomer[] = [
    { id: 'bill-cust-1', name: 'Acme Commerce LLC', email: 'ap@acme.example' },
  ];
  public items: BillCatalogItem[] = [
    { id: 'bill-item-1', name: 'Warehouse Labor', price: 55, type: 'SERVICE' },
    { id: 'bill-item-trucking', name: 'Freight / Trucking', price: 0, type: 'SERVICE' },
  ];
  public drafts: BillDraftInvoice[] = [
    {
      id: 'bill-draft-1',
      invoiceNumber: 'INV-1001',
      invoiceDate: '2026-12-23',
      dueDate: '2027-01-22',
      customerId: 'bill-cust-1',
      invoiceLineItems: [
        {
          id: 'existing-line-1',
          classifications: { itemId: 'bill-item-1' },
          quantity: 1,
          price: 100,
          description: 'Existing Draft Charge',
        },
      ],
    },
  ];
  public appendCallCount = 0;

  async listCustomers(): Promise<BillCustomer[]> {
    return this.customers;
  }
  async listItems(): Promise<BillCatalogItem[]> {
    return this.items;
  }
  async createItem(input: { name: string; type: string; price?: number }): Promise<BillCatalogItem> {
    const item: BillCatalogItem = {
      id: `bill-item-${this.items.length + 1}`,
      name: input.name,
      type: input.type,
      price: input.price,
    };
    this.items.push(item);
    return item;
  }
  async listDraftInvoices(customerId: string): Promise<BillDraftInvoice[]> {
    return this.drafts.filter((d) => d.customerId === customerId).slice(0, 10);
  }
  async getInvoice(invoiceId: string): Promise<BillDraftInvoice> {
    const found = this.drafts.find((d) => d.id === invoiceId);
    if (!found) throw Errors.notFound('Bill.com draft invoice not found.');
    return found;
  }
  async createDraftInvoice(input: {
    customerId: string;
    invoiceNumber: string;
    invoiceDate: string;
    dueDate: string;
  }): Promise<BillDraftInvoice> {
    const draft: BillDraftInvoice = {
      id: `bill-draft-${this.drafts.length + 1}`,
      customerId: input.customerId,
      invoiceNumber: input.invoiceNumber,
      invoiceDate: input.invoiceDate,
      dueDate: input.dueDate,
      invoiceLineItems: [],
    };
    this.drafts.push(draft);
    return draft;
  }
  async appendLinesToDraft(draftId: string, newLines: BillPushLine[]): Promise<BillDraftInvoice> {
    this.appendCallCount += 1;
    const draft = await this.getInvoice(draftId);
    const preserved = (draft.invoiceLineItems ?? []).filter(
      (l) => l.id && (l.quantity ?? 0) !== 0 && (l.price ?? 0) !== 0,
    );
    const next = newLines.map((l, idx) => ({
      id: `new-line-${this.appendCallCount}-${idx + 1}`,
      itemId: l.itemId,
      quantity: l.quantity,
      price: l.price,
      description: l.description,
    }));
    draft.invoiceLineItems = [...preserved, ...next];
    return draft;
  }
}

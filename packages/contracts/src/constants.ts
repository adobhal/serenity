export const DEFAULT_BUSINESS_TIMEZONE = 'America/Los_Angeles';

export const USER_TYPES = ['staff', 'customer'] as const;
export type UserType = (typeof USER_TYPES)[number];

export const WAREHOUSE_SCOPES = ['all', 'restricted'] as const;
export type WarehouseScope = (typeof WAREHOUSE_SCOPES)[number];

export const RECORD_STATUSES = ['active', 'inactive'] as const;
export type RecordStatus = (typeof RECORD_STATUSES)[number];

export const INBOUND_STATUSES = ['Open', 'Closed', 'Canceled'] as const;
export type InboundStatus = (typeof INBOUND_STATUSES)[number];

export const OUTBOUND_STATUSES = ['Pending', 'Shipped', 'Canceled'] as const;
export type OutboundStatus = (typeof OUTBOUND_STATUSES)[number];

export const FBA_STATUSES = ['Open', 'Complete', 'Canceled'] as const;
export type FbaStatus = (typeof FBA_STATUSES)[number];

export const LOADING_TYPES = ['live_unload', 'drop_off'] as const;
export type LoadingType = (typeof LOADING_TYPES)[number];

export const LOADING_LABELS: Record<LoadingType, string> = {
  live_unload: 'Live Unload',
  drop_off: 'Drop Off',
};

export const LOAD_TYPES = ['floor_loaded', 'palletized'] as const;
export type LoadType = (typeof LOAD_TYPES)[number];

export const LOAD_TYPE_LABELS: Record<LoadType, string> = {
  floor_loaded: 'Floor Loaded',
  palletized: 'Palletized',
};

export const CONTAINER_SIZES = ['20ft', '40ft', '53ft', 'LTL'] as const;
export type ContainerSize = (typeof CONTAINER_SIZES)[number];

export const FBA_STANDARD_BOX_SIZES = [
  '8x8x3',
  '11x9x6',
  '12x6x6',
  '18x18x6',
  '18x18x18',
  '19x17x16',
] as const;

export const TRUCKING_DELIVERY_STATUSES = ['IN TRANSIT', 'DELIVERED', ''] as const;
export type TruckingDeliveryStatus = (typeof TRUCKING_DELIVERY_STATUSES)[number];

export const INVOICE_PUSH_STATUSES = ['none', 'pending', 'pushed', 'failed'] as const;
export type InvoicePushStatus = (typeof INVOICE_PUSH_STATUSES)[number];

export const BILL_ITEM_TYPES = [
  'SERVICE',
  'INVENTORY',
  'UNKNOWN',
  'OTHER_CHARGE',
  'EXPENSE',
  'INVENTORY_ASSEMBLY',
  'NON_INVENTORY',
  'GROUP',
  'PAYMENT',
  'SALES_TAX_GROUP',
  'DISCOUNT',
  'SALES_TAX',
  'SUBTOTAL',
  'FIXED_ASSET',
  'CATEGORY',
] as const;
export type BillItemType = (typeof BILL_ITEM_TYPES)[number];

export const WMS_EVENT_PROCESSING_STATUSES = [
  'received',
  'classified',
  'unclassified',
  'billed',
  'ignored',
  'dead_letter',
] as const;
export type WmsEventProcessingStatus = (typeof WMS_EVENT_PROCESSING_STATUSES)[number];

export const PROSPECT_BUSINESS_TYPES = ['B2C', 'B2B', 'FBA'] as const;
export type ProspectBusinessType = (typeof PROSPECT_BUSINESS_TYPES)[number];

export const ALLOWED_POD_EXTENSIONS = [
  'pdf',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'tif',
  'tiff',
] as const;
export const MAX_POD_SIZE_BYTES = 25 * 1024 * 1024;

const COMMON_PASSWORDS = new Set([
  'password123',
  '1234567890',
  'qwertyuiop',
  'letmein123',
  'welcome123',
  'admin12345',
  'warehouserepublic',
  'changeme123',
  'iloveyou123',
  'trustno123',
  'abc1234567',
]);

export interface PasswordPolicyCheck {
  valid: boolean;
  minLength: boolean;
  notAllNumeric: boolean;
  notCommon: boolean;
}

export function checkPasswordPolicy(password: string): PasswordPolicyCheck {
  const minLength = password.length >= 10;
  const notAllNumeric = !/^\d+$/.test(password);
  const notCommon = !COMMON_PASSWORDS.has(password.toLowerCase().trim());
  return {
    valid: minLength && notAllNumeric && notCommon,
    minLength,
    notAllNumeric,
    notCommon,
  };
}

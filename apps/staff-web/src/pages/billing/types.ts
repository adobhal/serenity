export interface BillCustomer {
  id: string;
  name: string;
}
export interface BillItem {
  id: string;
  name: string;
  price?: number;
}
export interface BillDraft {
  id: string;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate: string;
}


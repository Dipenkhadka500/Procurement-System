export interface AuthUser {
  id: string;
  username: string;
  email: string;
  fullName: string;
  roles: string[];
  roleNames: string[];
  permissions: string[];
  totpEnabled?: boolean;
  totpPeriod?: number;
}

export interface LoginChallengeResponse {
  requiresTwoFactor: boolean;
  setupRequired: boolean;
  challengeToken: string;
  period: 30 | 60;
  user: {
    id: string;
    username: string;
    fullName: string;
    email: string;
  };
  token?: string;
}

export interface TotpSetupInitResponse {
  qrDataUrl: string;
  manualKey: string;
  period: 30 | 60;
  accountName: string;
  issuer: string;
}

export interface Department {
  id: string;
  code: string;
  name: string;
  head_name?: string;
}

export interface Category {
  id: string;
  code: string;
  name: string;
  category_type:
    | 'Raw Materials'
    | 'Packing Materials'
    | 'Semi-finished Goods'
    | 'Finished Goods'
    | 'Store and Spares'
    | 'Wastage';
}

export interface Unit {
  id: string;
  code: string;
  name: string;
  symbol: string;
}

export interface Warehouse {
  id: string;
  code: string;
  name: string;
  location: string;
  manager_name?: string;
  item_count?: number;
  total_units?: number;
  total_value_npr?: number;
  created_at?: string;
}

export interface Bank {
  id: string;
  code: string;
  name: string;
  branch: string;
  swift_code?: string;
  account_number?: string;
}

export interface Customer {
  id: string;
  code: string;
  name: string;
  pan_vat_number?: string;
  contact_person: string;
  phone: string;
  email?: string;
  address: string;
  outstanding_receivable_npr: number;
}

export interface ExchangeRate {
  id: string;
  currency_code: string;
  currency_name: string;
  rate_to_npr: number;
  effective_date: string;
}

export interface Supplier {
  id: string;
  supplier_code: string;
  name: string;
  pan_number?: string;
  gst_number?: string;
  contact_person: string;
  phone: string;
  email?: string;
  country: string;
  address: string;
  payment_terms: string;
  currency: string;
  lead_time_days: number;
  total_orders?: number;
  total_business_npr?: number;
  completed_orders?: number;
}

export interface FreightForwarder {
  id: string;
  code: string;
  name: string;
  address: string;
  contact_person: string;
  phone: string;
  email: string;
}

export interface ItemMaster {
  id: string;
  item_code: string;
  item_name: string;
  category_id: string;
  category_name: string;
  category_type: string;
  unit_id: string;
  unit_code: string;
  unit_symbol: string;
  hsn_code?: string;
  reorder_level: number;
  standard_rate: number;
  description?: string;
  current_stock?: number;
  created_at?: string;
  conversions?: Array<{
    id: string;
    from_unit: string;
    to_unit: string;
    conversion_factor: number;
    description: string;
  }>;
}

export interface MasterBundle {
  departments: Department[];
  categories: Category[];
  units: Unit[];
  warehouses: Warehouse[];
  banks: Bank[];
  customers: Customer[];
  exchangeRates: ExchangeRate[];
  suppliers: Supplier[];
  freightForwarders: FreightForwarder[];
  items: ItemMaster[];
}

export interface ApiEnvelope<T> {
  success: boolean;
  message: string;
  data: T;
  timestamp: string;
}

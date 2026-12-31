import QRCode from 'qrcode';
import type {
  AuditLogEntry,
  AuthUser,
  CompanySettings,
  Customer,
  DocumentRecord,
  OrderRecord,
  PaymentRecord,
  ReceiptDetailBundle,
  ReceiptItemRow,
  ReceiptRecord,
  RefundRecord,
  ServiceItem,
} from '../types/portal';
import {
  amountToIndianWords,
  calculateOrderFinancials,
  formatReceiptNumber,
  isValidGstin,
  isValidIndianMobile,
  isValidPan,
  maskMobileForVerification,
  maskNameForVerification,
  roundInr,
} from './finance';

const STORAGE_KEY = 'edrafter_portal_local_db_v1';

interface LocalRole {
  id: number;
  name: string;
  slug: string;
  description: string;
  permissions: string[];
  isSystem?: boolean;
}

interface LocalPerm {
  id: number;
  code: string;
  name: string;
  module: string;
  description: string;
}

interface LocalStaffUser {
  id: number;
  uid: string;
  email: string;
  fullName: string;
  phone: string;
  designation: string;
  roleSlug: string;
  roleName: string;
  isActive: boolean;
  lastLoginAt: string | null;
}

interface LocalPaymentMethod {
  id: number;
  name: string;
  code: string;
  requiresReference: boolean;
  isActive: boolean;
  sortOrder: number;
}

interface LocalLoginLog {
  id: number;
  email: string;
  authMethod: string;
  status: string;
  ipAddress: string;
  createdAt: string;
}

interface LocalStore {
  companySettings: CompanySettings;
  permissions: LocalPerm[];
  roles: LocalRole[];
  users: LocalStaffUser[];
  paymentMethods: LocalPaymentMethod[];
  services: ServiceItem[];
  customers: Customer[];
  orders: OrderRecord[];
  payments: PaymentRecord[];
  receipts: ReceiptRecord[];
  receiptItems: ReceiptItemRow[];
  documents: DocumentRecord[];
  refunds: RefundRecord[];
  auditLogs: AuditLogEntry[];
  loginHistory: LocalLoginLog[];
}

const ALL_PERMISSION_DEFS: LocalPerm[] = [
  { id: 1, code: 'dashboard.view', name: 'View Dashboard', module: 'Dashboard', description: 'Access executive KPIs and analytics' },
  { id: 2, code: 'customers.view', name: 'View Customers', module: 'Customers', description: 'Browse customer directory and profiles' },
  { id: 3, code: 'customers.manage', name: 'Manage Customers', module: 'Customers', description: 'Create and edit customer records' },
  { id: 4, code: 'orders.view', name: 'View Orders', module: 'Orders', description: 'View legal documentation orders' },
  { id: 5, code: 'orders.manage', name: 'Manage Orders', module: 'Orders', description: 'Create, edit, and update order status' },
  { id: 6, code: 'payments.view', name: 'View Payments', module: 'Payments', description: 'View payment transactions and ledgers' },
  { id: 7, code: 'payments.collect', name: 'Record Payments', module: 'Payments', description: 'Record customer payments' },
  { id: 8, code: 'payments.verify', name: 'Verify & Refund Payments', module: 'Payments', description: 'Verify transactions and issue refunds' },
  { id: 9, code: 'receipts.view', name: 'View & Download Receipts', module: 'Receipts', description: 'Preview, print, and download PDF receipts' },
  { id: 10, code: 'receipts.manage', name: 'Issue & Revise Receipts', module: 'Receipts', description: 'Generate, cancel, and reissue receipts' },
  { id: 11, code: 'documents.manage', name: 'Manage Documents', module: 'Documents', description: 'Upload, download, and approve order documents' },
  { id: 12, code: 'reports.view', name: 'View & Export Reports', module: 'Reports', description: 'Access financial reports and CSV/PDF/Excel exports' },
  { id: 13, code: 'users.manage', name: 'Manage Users & Roles', module: 'Administration', description: 'Manage staff accounts and role permissions' },
  { id: 14, code: 'settings.manage', name: 'Company & Service Settings', module: 'Administration', description: 'Configure company, tax, and service settings' },
  { id: 15, code: 'audit.view', name: 'View Audit Logs', module: 'Security', description: 'Inspect immutable system audit trail' },
];

function createToken(len = 32): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (let i = 0; i < len; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function nextId(rows: Array<{ id: number }>): number {
  return rows.reduce((m, r) => (r.id > m ? r.id : m), 0) + 1;
}

function buildSeedStore(): LocalStore {
  const allCodes = ALL_PERMISSION_DEFS.map((p) => p.code);
  const nowIso = new Date().toISOString();
  const today = nowIso.slice(0, 10);

  const settings: CompanySettings = {
    id: 1,
    companyName: 'eDrafter Legal Solutions',
    parentCompany: 'eDrafter Services Pvt. Ltd.',
    logoUrl: '/assets/aistudio/eDrafter_s_Legal_Solutions_Logo_dcc73c7d.png',
    registeredAddress: 'Plot 42, Sector 18, Institutional Area, Gurugram, Haryana - 122015',
    officeAddress: '304, Barakhamba Road, Connaught Place, New Delhi - 110001',
    phone: '+91 11 4089 2200',
    email: 'accounts@edrafter.in',
    website: 'https://www.edrafter.in',
    gstin: '07AABCE4512F1Z9',
    pan: 'AABCE4512F',
    receiptPrefix: 'EDR/PR',
    financialYear: '2026-27',
    currency: 'INR',
    defaultCgstRate: '9.00',
    defaultSgstRate: '9.00',
    defaultIgstRate: '0.00',
    authorizedSignatory: 'Arjun Malhotra (Authorized Signatory)',
    footerText: 'Thank you for choosing eDrafter — Crafting Legal Solutions.',
    termsAndConditions: [
      'This receipt acknowledges payment received against the mentioned legal documentation order.',
      'Government fees, stamp duty, and statutory charges are subject to applicable authority requirements.',
      'Document preparation and delivery timelines depend on the selected service and receipt of complete information.',
      'Draft documents are shared for customer review and approval prior to final execution or dispatch.',
      'Any refund will be governed by the applicable service-specific refund policy and Indian law.',
      'This payment receipt is system-generated and verifiable online via the embedded QR code.',
    ],
    serviceCategories: [
      'E-Stamp Paper',
      'Rent Agreement',
      'Affidavit',
      'Notary',
      'Legal Agreement',
      'Partnership Deed',
      'Power of Attorney',
      'Trademark Registration',
      'Copyright Registration',
      'FSSAI License',
      'Other Legal Services',
    ],
    showWatermark: false,
  };

  const roles: LocalRole[] = [
    {
      id: 1,
      name: 'Super Admin',
      slug: 'super_admin',
      description: 'Full unrestricted access across all modules, settings, backups, and role permissions.',
      permissions: allCodes,
      isSystem: true,
    },
    {
      id: 2,
      name: 'Administrator',
      slug: 'administrator',
      description: 'Manage customers, legal orders, payments, receipts, documents, reports, and company settings.',
      permissions: allCodes.filter((c) => c !== 'users.manage'),
      isSystem: true,
    },
    {
      id: 3,
      name: 'Accounts Manager',
      slug: 'accounts_manager',
      description: 'Verify transactions, issue/revise receipts, process refunds, and export financial reports.',
      permissions: [
        'dashboard.view',
        'customers.view',
        'orders.view',
        'payments.view',
        'payments.collect',
        'payments.verify',
        'receipts.view',
        'receipts.manage',
        'reports.view',
        'audit.view',
      ],
      isSystem: true,
    },
    {
      id: 4,
      name: 'Staff Member',
      slug: 'staff_member',
      description: 'Create orders, manage assigned client documents, record collections, and preview receipts.',
      permissions: [
        'dashboard.view',
        'customers.view',
        'customers.manage',
        'orders.view',
        'orders.manage',
        'payments.view',
        'payments.collect',
        'receipts.view',
        'documents.manage',
      ],
      isSystem: true,
    },
  ];

  const users: LocalStaffUser[] = [
    {
      id: 1,
      uid: 'staff-super-admin',
      email: 'admin@edrafter.in',
      fullName: 'Arjun Malhotra',
      phone: '+91 9811044210',
      designation: 'Managing Director',
      roleSlug: 'super_admin',
      roleName: 'Super Admin',
      isActive: true,
      lastLoginAt: nowIso,
    },
    {
      id: 2,
      uid: 'staff-administrator',
      email: 'manager@edrafter.in',
      fullName: 'Priya Nair',
      phone: '+91 9811044211',
      designation: 'Operations Administrator',
      roleSlug: 'administrator',
      roleName: 'Administrator',
      isActive: true,
      lastLoginAt: nowIso,
    },
    {
      id: 3,
      uid: 'staff-accounts',
      email: 'accounts@edrafter.in',
      fullName: 'Vikramjit Singh',
      phone: '+91 9811044212',
      designation: 'Senior Accounts Manager',
      roleSlug: 'accounts_manager',
      roleName: 'Accounts Manager',
      isActive: true,
      lastLoginAt: nowIso,
    },
    {
      id: 4,
      uid: 'staff-member',
      email: 'staff@edrafter.in',
      fullName: 'Sneha Kulkarni',
      phone: '+91 9811044213',
      designation: 'Legal Documentation Executive',
      roleSlug: 'staff_member',
      roleName: 'Staff Member',
      isActive: true,
      lastLoginAt: nowIso,
    },
  ];

  const paymentMethods: LocalPaymentMethod[] = [
    { id: 1, name: 'UPI', code: 'UPI', requiresReference: true, isActive: true, sortOrder: 1 },
    { id: 2, name: 'Bank Transfer', code: 'BANK_TRANSFER', requiresReference: true, isActive: true, sortOrder: 2 },
    { id: 3, name: 'NEFT', code: 'NEFT', requiresReference: true, isActive: true, sortOrder: 3 },
    { id: 4, name: 'RTGS', code: 'RTGS', requiresReference: true, isActive: true, sortOrder: 4 },
    { id: 5, name: 'IMPS', code: 'IMPS', requiresReference: true, isActive: true, sortOrder: 5 },
    { id: 6, name: 'Debit Card', code: 'DEBIT_CARD', requiresReference: true, isActive: true, sortOrder: 6 },
    { id: 7, name: 'Credit Card', code: 'CREDIT_CARD', requiresReference: true, isActive: true, sortOrder: 7 },
    { id: 8, name: 'Payment Gateway', code: 'GATEWAY', requiresReference: true, isActive: true, sortOrder: 8 },
    { id: 9, name: 'Cash', code: 'CASH', requiresReference: false, isActive: true, sortOrder: 9 },
    { id: 10, name: 'Cheque', code: 'CHEQUE', requiresReference: true, isActive: true, sortOrder: 10 },
  ];

  const services: ServiceItem[] = [
    {
      id: 1,
      name: 'Residential Rent Agreement (11 Months)',
      category: 'Rent Agreement',
      defaultServiceFee: '1499.00',
      defaultGovernmentFee: '0.00',
      defaultStampDuty: '100.00',
      defaultNotaryFee: '250.00',
      defaultCourierCharge: '120.00',
      gstApplicable: true,
      gstRate: '18.00',
      hsnSac: '998213',
      description: 'Custom-drafted 11-month residential leave and license agreement with e-Stamp and notarization.',
      isActive: true,
    },
    {
      id: 2,
      name: 'Commercial Lease Agreement',
      category: 'Rent Agreement',
      defaultServiceFee: '3500.00',
      defaultGovernmentFee: '0.00',
      defaultStampDuty: '500.00',
      defaultNotaryFee: '400.00',
      defaultCourierCharge: '150.00',
      gstApplicable: true,
      gstRate: '18.00',
      hsnSac: '998213',
      description: 'Comprehensive commercial property lease deed drafted by corporate legal counsel.',
      isActive: true,
    },
    {
      id: 3,
      name: 'Name Change / Gap Affidavit',
      category: 'Affidavit',
      defaultServiceFee: '799.00',
      defaultGovernmentFee: '0.00',
      defaultStampDuty: '100.00',
      defaultNotaryFee: '200.00',
      defaultCourierCharge: '99.00',
      gstApplicable: false,
      gstRate: '0.00',
      hsnSac: '998213',
      description: 'Notarized affidavit on non-judicial e-Stamp paper with express courier dispatch.',
      isActive: true,
    },
    {
      id: 4,
      name: 'Delhi / Haryana e-Stamp Paper Procurement',
      category: 'E-Stamp Paper',
      defaultServiceFee: '350.00',
      defaultGovernmentFee: '0.00',
      defaultStampDuty: '500.00',
      defaultNotaryFee: '0.00',
      defaultCourierCharge: '100.00',
      gstApplicable: false,
      gstRate: '0.00',
      hsnSac: '998213',
      description: 'SHCIL authorized non-judicial e-Stamp certificate procurement and scan + hard copy delivery.',
      isActive: true,
    },
    {
      id: 5,
      name: 'Trademark Registration (Individual / MSME)',
      category: 'Trademark Registration',
      defaultServiceFee: '2500.00',
      defaultGovernmentFee: '4500.00',
      defaultStampDuty: '0.00',
      defaultNotaryFee: '0.00',
      defaultCourierCharge: '0.00',
      gstApplicable: true,
      gstRate: '18.00',
      hsnSac: '998213',
      description: 'TM-A filing with comprehensive class search, drafting, and TM application receipt.',
      isActive: true,
    },
    {
      id: 6,
      name: 'Copyright Registration (Literary / Software)',
      category: 'Copyright Registration',
      defaultServiceFee: '3200.00',
      defaultGovernmentFee: '500.00',
      defaultStampDuty: '0.00',
      defaultNotaryFee: '0.00',
      defaultCourierCharge: '0.00',
      gstApplicable: true,
      gstRate: '18.00',
      hsnSac: '998213',
      description: 'End-to-end copyright diary filing with NOC and Statement of Particulars.',
      isActive: true,
    },
    {
      id: 7,
      name: 'FSSAI Basic / State License',
      category: 'FSSAI License',
      defaultServiceFee: '1999.00',
      defaultGovernmentFee: '2000.00',
      defaultStampDuty: '0.00',
      defaultNotaryFee: '0.00',
      defaultCourierCharge: '0.00',
      gstApplicable: true,
      gstRate: '18.00',
      hsnSac: '998213',
      description: 'FoSCoS FSSAI registration & compliance filing.',
      isActive: true,
    },
  ];

  const customers: Customer[] = [
    {
      id: 1,
      customerCode: 'CUST-2026-0001',
      fullName: 'Rohan Deshmukh',
      businessName: 'Veridian CloudTech Pvt. Ltd.',
      mobileNumber: '9820411890',
      email: 'rohan.deshmukh@veridiancloud.in',
      billingAddress: 'Unit 402, Pinnacle Corporate Park, BKC',
      city: 'Mumbai',
      state: 'Maharashtra',
      pincode: '400051',
      gstin: '27AABCV7812M1Z4',
      pan: 'AABCV7812M',
      notes: '',
      createdBy: 'Arjun Malhotra',
      createdAt: nowIso,
    },
    {
      id: 2,
      customerCode: 'CUST-2026-0002',
      fullName: 'Ananya Verma',
      businessName: 'Veda Botanicals Studio',
      mobileNumber: '9811523401',
      email: 'ananya@vedabotanicals.co.in',
      billingAddress: 'B-18, Greater Kailash Part I',
      city: 'New Delhi',
      state: 'Delhi',
      pincode: '110048',
      gstin: '07AAECV3210B1Z1',
      pan: 'AAECV3210B',
      notes: '',
      createdBy: 'Priya Nair',
      createdAt: nowIso,
    },
  ];

  const o1Fin = calculateOrderFinancials({
    serviceFee: 2500,
    governmentFee: 4500,
    stampDuty: 0,
    notaryCharges: 0,
    courierCharges: 0,
    otherCharges: 0,
    discount: 0,
    cgstRate: 9,
    sgstRate: 9,
    igstRate: 0,
    previouslyPaid: 0,
    currentPayment: 8260,
  });

  const o2Fin = calculateOrderFinancials({
    serviceFee: 1499,
    governmentFee: 0,
    stampDuty: 100,
    notaryCharges: 250,
    courierCharges: 120,
    otherCharges: 0,
    discount: 0,
    cgstRate: 9,
    sgstRate: 9,
    igstRate: 0,
    previouslyPaid: 0,
    currentPayment: 1200,
  });

  const orders: OrderRecord[] = [
    {
      id: 1,
      orderCode: 'EDR-ORD-2026-0001',
      orderDate: today,
      customerId: 1,
      serviceId: 5,
      serviceCategory: 'Trademark Registration',
      serviceName: 'Trademark Registration (Individual / MSME)',
      documentName: 'TM-A Wordmark Application — Veridian',
      documentReferenceNumber: 'TM-2026-44102',
      state: 'Maharashtra',
      quantity: 1,
      description: 'Class 42 SaaS brand wordmark filing.',
      assignedExecutive: 'Arjun Malhotra',
      expectedDeliveryDate: '',
      deliveryMethod: 'Email',
      deliveryAddress: 'Unit 402, Pinnacle Corporate Park, BKC, Mumbai',
      internalNotes: '',
      orderStatus: 'Completed',
      serviceFee: '2500.00',
      governmentFee: '4500.00',
      stampDuty: '0.00',
      notaryCharges: '0.00',
      courierCharges: '0.00',
      otherCharges: '0.00',
      discount: '0.00',
      subtotal: o1Fin.subtotal.toFixed(2),
      taxableAmount: o1Fin.taxableAmount.toFixed(2),
      cgstRate: '9.00',
      sgstRate: '9.00',
      igstRate: '0.00',
      cgstAmount: o1Fin.cgstAmount.toFixed(2),
      sgstAmount: o1Fin.sgstAmount.toFixed(2),
      igstAmount: o1Fin.igstAmount.toFixed(2),
      totalGst: o1Fin.totalGst.toFixed(2),
      grandTotal: o1Fin.grandTotal.toFixed(2),
      totalPaid: o1Fin.totalPaid.toFixed(2),
      remainingBalance: o1Fin.remainingBalance.toFixed(2),
      paymentStatus: o1Fin.paymentStatus,
      createdBy: 'Arjun Malhotra',
      createdAt: nowIso,
    },
    {
      id: 2,
      orderCode: 'EDR-ORD-2026-0002',
      orderDate: today,
      customerId: 2,
      serviceId: 1,
      serviceCategory: 'Rent Agreement',
      serviceName: 'Residential Rent Agreement (11 Months)',
      documentName: '11-Month Leave & License — GK-I',
      documentReferenceNumber: 'RA-DL-2026-019',
      state: 'Delhi',
      quantity: 1,
      description: 'Residential lease agreement with e-Stamp and notary.',
      assignedExecutive: 'Priya Nair',
      expectedDeliveryDate: '',
      deliveryMethod: 'Courier',
      deliveryAddress: 'B-18, Greater Kailash Part I, New Delhi',
      internalNotes: '',
      orderStatus: 'Payment Confirmed',
      serviceFee: '1499.00',
      governmentFee: '0.00',
      stampDuty: '100.00',
      notaryCharges: '250.00',
      courierCharges: '120.00',
      otherCharges: '0.00',
      discount: '0.00',
      subtotal: o2Fin.subtotal.toFixed(2),
      taxableAmount: o2Fin.taxableAmount.toFixed(2),
      cgstRate: '9.00',
      sgstRate: '9.00',
      igstRate: '0.00',
      cgstAmount: o2Fin.cgstAmount.toFixed(2),
      sgstAmount: o2Fin.sgstAmount.toFixed(2),
      igstAmount: o2Fin.igstAmount.toFixed(2),
      totalGst: o2Fin.totalGst.toFixed(2),
      grandTotal: o2Fin.grandTotal.toFixed(2),
      totalPaid: o2Fin.totalPaid.toFixed(2),
      remainingBalance: o2Fin.remainingBalance.toFixed(2),
      paymentStatus: o2Fin.paymentStatus,
      createdBy: 'Priya Nair',
      createdAt: nowIso,
    },
  ];

  const payments: PaymentRecord[] = [
    {
      id: 1,
      paymentCode: 'PAY-2026-0001',
      orderId: 1,
      customerId: 1,
      paymentDate: today,
      paymentTime: '10:30',
      amount: '8260.00',
      paymentType: 'Full Payment',
      paymentMode: 'UPI',
      transactionId: 'UTR9021847712',
      upiReference: '410612349876',
      upiId: '',
      bankName: 'HDFC Bank',
      chequeNumber: '',
      chequeDate: '',
      paymentGateway: '',
      gatewayReference: '',
      paymentReceivedBy: 'Arjun Malhotra',
      paymentVerified: true,
      verificationStatus: 'Verified',
      paymentStatus: 'Paid',
      notes: '',
      verifiedBy: 'Arjun Malhotra',
      createdAt: nowIso,
    },
    {
      id: 2,
      paymentCode: 'PAY-2026-0002',
      orderId: 2,
      customerId: 2,
      paymentDate: today,
      paymentTime: '12:15',
      amount: '1200.00',
      paymentType: 'Advance Payment',
      paymentMode: 'Bank Transfer',
      transactionId: 'NEFT774120983',
      upiReference: '',
      upiId: '',
      bankName: 'ICICI Bank',
      chequeNumber: '',
      chequeDate: '',
      paymentGateway: '',
      gatewayReference: '',
      paymentReceivedBy: 'Priya Nair',
      paymentVerified: true,
      verificationStatus: 'Verified',
      paymentStatus: 'Partially Paid',
      notes: '',
      verifiedBy: 'Arjun Malhotra',
      createdAt: nowIso,
    },
  ];

  const receipts: ReceiptRecord[] = [
    {
      id: 1,
      receiptNumber: 'EDR/PR/2026-27/00001',
      receiptDate: today,
      orderId: 1,
      paymentId: 1,
      customerId: 1,
      verificationToken: 'edr_sample_verify_token_00001',
      paymentStatus: 'Paid',
      paymentType: 'Full Payment',
      serviceAmount: '2500.00',
      governmentFee: '4500.00',
      stampDuty: '0.00',
      notaryFee: '0.00',
      courierCharge: '0.00',
      otherCharges: '0.00',
      discount: '0.00',
      taxableAmount: o1Fin.taxableAmount.toFixed(2),
      cgstRate: '9.00',
      cgstAmount: o1Fin.cgstAmount.toFixed(2),
      sgstRate: '9.00',
      sgstAmount: o1Fin.sgstAmount.toFixed(2),
      igstRate: '0.00',
      igstAmount: '0.00',
      totalGst: o1Fin.totalGst.toFixed(2),
      grandTotal: o1Fin.grandTotal.toFixed(2),
      previouslyPaid: '0.00',
      currentPayment: '8260.00',
      totalPaid: '8260.00',
      remainingBalance: '0.00',
      amountInWords: amountToIndianWords(8260),
      status: 'Issued',
      revisionNumber: 1,
      parentReceiptId: null,
      cancellationReason: '',
      reprintCount: 0,
      issuedBy: 'Arjun Malhotra',
      createdAt: nowIso,
    },
    {
      id: 2,
      receiptNumber: 'EDR/PR/2026-27/00002',
      receiptDate: today,
      orderId: 2,
      paymentId: 2,
      customerId: 2,
      verificationToken: 'edr_sample_verify_token_00002',
      paymentStatus: 'Partially Paid',
      paymentType: 'Advance Payment',
      serviceAmount: '1499.00',
      governmentFee: '0.00',
      stampDuty: '100.00',
      notaryFee: '250.00',
      courierCharge: '120.00',
      otherCharges: '0.00',
      discount: '0.00',
      taxableAmount: o2Fin.taxableAmount.toFixed(2),
      cgstRate: '9.00',
      cgstAmount: o2Fin.cgstAmount.toFixed(2),
      sgstRate: '9.00',
      sgstAmount: o2Fin.sgstAmount.toFixed(2),
      igstRate: '0.00',
      igstAmount: '0.00',
      totalGst: o2Fin.totalGst.toFixed(2),
      grandTotal: o2Fin.grandTotal.toFixed(2),
      previouslyPaid: '0.00',
      currentPayment: '1200.00',
      totalPaid: '1200.00',
      remainingBalance: o2Fin.remainingBalance.toFixed(2),
      amountInWords: amountToIndianWords(1200),
      status: 'Issued',
      revisionNumber: 1,
      parentReceiptId: null,
      cancellationReason: '',
      reprintCount: 0,
      issuedBy: 'Arjun Malhotra',
      createdAt: nowIso,
    },
  ];

  const receiptItems: ReceiptItemRow[] = [
    { id: 1, receiptId: 1, sNo: 1, particulars: 'Professional / Service Fee', amount: '2500.00', itemType: 'charge' },
    { id: 2, receiptId: 1, sNo: 2, particulars: 'Government / Statutory Fee', amount: '4500.00', itemType: 'charge' },
    { id: 3, receiptId: 1, sNo: 3, particulars: 'CGST @ 9.00%', amount: o1Fin.cgstAmount.toFixed(2), itemType: 'tax' },
    { id: 4, receiptId: 1, sNo: 4, particulars: 'SGST @ 9.00%', amount: o1Fin.sgstAmount.toFixed(2), itemType: 'tax' },
    { id: 5, receiptId: 2, sNo: 1, particulars: 'Professional / Service Fee', amount: '1499.00', itemType: 'charge' },
    { id: 6, receiptId: 2, sNo: 2, particulars: 'Non-Judicial e-Stamp Duty', amount: '100.00', itemType: 'charge' },
    { id: 7, receiptId: 2, sNo: 3, particulars: 'Notary & Attestation Charges', amount: '250.00', itemType: 'charge' },
    { id: 8, receiptId: 2, sNo: 4, particulars: 'Express Courier & Dispatch Charges', amount: '120.00', itemType: 'charge' },
    { id: 9, receiptId: 2, sNo: 5, particulars: 'CGST @ 9.00%', amount: o2Fin.cgstAmount.toFixed(2), itemType: 'tax' },
    { id: 10, receiptId: 2, sNo: 6, particulars: 'SGST @ 9.00%', amount: o2Fin.sgstAmount.toFixed(2), itemType: 'tax' },
  ];

  return {
    companySettings: settings,
    permissions: ALL_PERMISSION_DEFS,
    roles,
    users,
    paymentMethods,
    services,
    customers,
    orders,
    payments,
    receipts,
    receiptItems,
    documents: [],
    refunds: [],
    auditLogs: [
      {
        id: 1,
        actorId: 1,
        actorName: 'Arjun Malhotra',
        actorEmail: 'admin@edrafter.in',
        action: 'PORTAL_INITIALIZED',
        entityType: 'system',
        entityId: 'local',
        summary: 'Portal opened in direct browser mode (data saved locally in your browser).',
        ipAddress: 'local',
        createdAt: nowIso,
      },
    ],
    loginHistory: [],
  };
}

let memoryStore: LocalStore | null = null;

function readStore(): LocalStore {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
    if (!memoryStore) memoryStore = buildSeedStore();
    return memoryStore;
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as LocalStore;
      if (parsed && parsed.companySettings && Array.isArray(parsed.receipts)) {
        return parsed;
      }
    }
  } catch {
    // fall through to seed
  }
  const seeded = buildSeedStore();
  writeStore(seeded);
  return seeded;
}

function writeStore(store: LocalStore) {
  memoryStore = store;
  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch {
      // ignore storage quota errors
    }
  }
}

export function getLocalAuthUser(store?: LocalStore): AuthUser {
  const s = store || readStore();
  const primary = s.users.find((u) => u.roleSlug === 'super_admin') || s.users[0];
  const role = s.roles.find((r) => r.slug === primary.roleSlug) || s.roles[0];
  return {
    id: primary.id,
    uid: primary.uid,
    email: primary.email,
    fullName: primary.fullName,
    designation: primary.designation,
    roleSlug: role.slug,
    roleName: role.name,
    permissions: role.permissions,
  };
}

export function getLocalCompanySettings(): CompanySettings {
  return readStore().companySettings;
}

function appendAudit(
  store: LocalStore,
  action: string,
  entityType: string,
  entityId: string | number,
  summary: string
) {
  const user = getLocalAuthUser(store);
  store.auditLogs.unshift({
    id: nextId(store.auditLogs),
    actorId: user.id,
    actorName: user.fullName,
    actorEmail: user.email,
    action,
    entityType,
    entityId: String(entityId),
    summary,
    ipAddress: 'browser',
    createdAt: new Date().toISOString(),
  });
}

function generateReceiptNo(store: LocalStore): string {
  const prefix = store.companySettings.receiptPrefix || 'EDR/PR';
  const fy = store.companySettings.financialYear || '2026-27';
  let maxSeq = 0;
  for (const r of store.receipts) {
    const parts = r.receiptNumber.split('/');
    const tail = parseInt(parts[parts.length - 1], 10);
    if (Number.isFinite(tail) && tail > maxSeq) maxSeq = tail;
  }
  return formatReceiptNumber(prefix, fy, maxSeq + 1);
}

function generateCode(prefix: string, rows: Array<{ id: number }>): string {
  const year = new Date().getFullYear();
  return `${prefix}-${year}-${String(nextId(rows)).padStart(4, '0')}`;
}

function buildReceiptAndItems(
  store: LocalStore,
  order: OrderRecord,
  payment: PaymentRecord,
  prevPaid: number
): ReceiptRecord {
  const fin = calculateOrderFinancials({
    serviceFee: Number(order.serviceFee),
    governmentFee: Number(order.governmentFee),
    stampDuty: Number(order.stampDuty),
    notaryCharges: Number(order.notaryCharges),
    courierCharges: Number(order.courierCharges),
    otherCharges: Number(order.otherCharges),
    discount: Number(order.discount),
    cgstRate: Number(order.cgstRate),
    sgstRate: Number(order.sgstRate),
    igstRate: Number(order.igstRate),
    previouslyPaid: prevPaid,
    currentPayment: Number(payment.amount),
  });

  const receiptId = nextId(store.receipts);
  const receipt: ReceiptRecord = {
    id: receiptId,
    receiptNumber: generateReceiptNo(store),
    receiptDate: payment.paymentDate || new Date().toISOString().slice(0, 10),
    orderId: order.id,
    paymentId: payment.id,
    customerId: order.customerId,
    verificationToken: createToken(32),
    paymentStatus: fin.paymentStatus,
    paymentType: payment.paymentType,
    serviceAmount: order.serviceFee,
    governmentFee: order.governmentFee,
    stampDuty: order.stampDuty,
    notaryFee: order.notaryCharges,
    courierCharge: order.courierCharges,
    otherCharges: order.otherCharges,
    discount: order.discount,
    taxableAmount: fin.taxableAmount.toFixed(2),
    cgstRate: order.cgstRate,
    cgstAmount: fin.cgstAmount.toFixed(2),
    sgstRate: order.sgstRate,
    sgstAmount: fin.sgstAmount.toFixed(2),
    igstRate: order.igstRate,
    igstAmount: fin.igstAmount.toFixed(2),
    totalGst: fin.totalGst.toFixed(2),
    grandTotal: fin.grandTotal.toFixed(2),
    previouslyPaid: fin.previouslyPaid.toFixed(2),
    currentPayment: fin.currentPayment.toFixed(2),
    totalPaid: fin.totalPaid.toFixed(2),
    remainingBalance: fin.remainingBalance.toFixed(2),
    amountInWords: amountToIndianWords(fin.currentPayment),
    status: 'Issued',
    revisionNumber: 1,
    parentReceiptId: null,
    cancellationReason: '',
    reprintCount: 0,
    issuedBy: getLocalAuthUser(store).fullName,
    createdAt: new Date().toISOString(),
  };

  store.receipts.push(receipt);

  let sNo = 1;
  const push = (cond: number, label: string, amt: number, type: string) => {
    if (cond > 0) {
      store.receiptItems.push({
        id: nextId(store.receiptItems),
        receiptId,
        sNo: sNo++,
        particulars: label,
        amount: amt.toFixed(2),
        itemType: type,
      });
    }
  };
  push(Number(order.serviceFee), 'Professional / Service Fee', Number(order.serviceFee), 'charge');
  push(Number(order.governmentFee), 'Government / Statutory Fee', Number(order.governmentFee), 'charge');
  push(Number(order.stampDuty), 'Non-Judicial e-Stamp Duty', Number(order.stampDuty), 'charge');
  push(Number(order.notaryCharges), 'Notary & Attestation Charges', Number(order.notaryCharges), 'charge');
  push(Number(order.courierCharges), 'Express Courier & Dispatch Charges', Number(order.courierCharges), 'charge');
  push(Number(order.otherCharges), 'Additional Documentation Charges', Number(order.otherCharges), 'charge');
  if (Number(order.discount) > 0) {
    store.receiptItems.push({
      id: nextId(store.receiptItems),
      receiptId,
      sNo: sNo++,
      particulars: 'Less: Discount',
      amount: (-Number(order.discount)).toFixed(2),
      itemType: 'discount',
    });
  }
  push(fin.cgstAmount, `CGST @ ${order.cgstRate}%`, fin.cgstAmount, 'tax');
  push(fin.sgstAmount, `SGST @ ${order.sgstRate}%`, fin.sgstAmount, 'tax');
  push(fin.igstAmount, `IGST @ ${order.igstRate}%`, fin.igstAmount, 'tax');

  return receipt;
}

export function exportLocalBackupJson(): string {
  return JSON.stringify(readStore(), null, 2);
}

export function verifyReceiptTokenLocal(token: string) {
  const store = readStore();
  const r = store.receipts.find((x) => x.verificationToken === token);
  if (!r) {
    return {
      success: false,
      verified: false,
      message: 'Receipt not found or invalid verification token.',
    };
  }
  const customer = store.customers.find((c) => c.id === r.customerId);
  const order = store.orders.find((o) => o.id === r.orderId);
  const payment = store.payments.find((p) => p.id === r.paymentId);
  return {
    success: true,
    verified: r.status === 'Issued',
    data: {
      receiptNumber: r.receiptNumber,
      receiptDate: r.receiptDate,
      receiptStatus: r.status,
      revisionNumber: r.revisionNumber,
      cancellationReason: r.cancellationReason || undefined,
      customerNameMasked: maskNameForVerification(customer?.fullName || ''),
      mobileMasked: maskMobileForVerification(customer?.mobileNumber || ''),
      orderCode: order?.orderCode || '',
      serviceName: order?.serviceName || '',
      paymentAmount: Number(r.currentPayment),
      grandTotal: Number(r.grandTotal),
      paymentStatus: r.paymentStatus,
      paymentMode: payment?.paymentMode || '',
      companyName: store.companySettings.companyName,
      logoUrl: store.companySettings.logoUrl,
      verifiedAt: new Date().toISOString(),
    },
  };
}

function parseBody(body: BodyInit | null | undefined): Record<string, unknown> {
  if (!body) return {};
  if (typeof body === 'string') {
    try {
      return JSON.parse(body) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return {};
}

export async function localApiFetch<T = unknown>(url: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const parsedUrl = new URL(url, 'http://localhost');
  const pathname = parsedUrl.pathname;
  const qp = parsedUrl.searchParams;
  const store = readStore();
  const body = options.body instanceof FormData ? {} : parseBody(options.body);
  const user = getLocalAuthUser(store);

  // /api/auth/me
  if (pathname === '/api/auth/me' && method === 'GET') {
    return {
      success: true,
      data: { user, companySettings: store.companySettings },
    } as T;
  }

  // /api/auth/login-history
  if (pathname === '/api/auth/login-history' && method === 'GET') {
    return { success: true, data: store.loginHistory } as T;
  }

  // /api/dashboard
  if (pathname === '/api/dashboard' && method === 'GET') {
    const range = qp.get('range') || 'all';
    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);
    const yesterdayStr = new Date(now.getTime() - 86400000).toISOString().slice(0, 10);
    let fromDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
    let toDate = todayStr;
    if (range === 'today') fromDate = todayStr;
    else if (range === 'yesterday') {
      fromDate = yesterdayStr;
      toDate = yesterdayStr;
    } else if (range === '7d') {
      fromDate = new Date(now.getTime() - 6 * 86400000).toISOString().slice(0, 10);
    } else if (range === 'prev_month') {
      fromDate = new Date(now.getFullYear(), now.getMonth() - 1, 1).toISOString().slice(0, 10);
      toDate = new Date(now.getFullYear(), now.getMonth(), 0).toISOString().slice(0, 10);
    } else if (range === 'custom' && qp.get('from') && qp.get('to')) {
      fromDate = qp.get('from')!;
      toDate = qp.get('to')!;
    } else if (range === 'all') {
      fromDate = '2020-01-01';
    }

    const custMap = new Map(store.customers.map((c) => [c.id, c]));
    const orderMap = new Map(store.orders.map((o) => [o.id, o]));
    const receiptByPayment = new Map(
      store.receipts.filter((r) => r.status === 'Issued').map((r) => [r.paymentId, r])
    );

    const filteredOrders = [...store.orders]
      .sort((a, b) => b.id - a.id)
      .filter((o) => o.orderDate >= fromDate && o.orderDate <= toDate);
    const filteredPayments = [...store.payments]
      .sort((a, b) => b.id - a.id)
      .filter((p) => p.paymentDate >= fromDate && p.paymentDate <= toDate);
    const verifiedPayments = store.payments.filter((p) => p.paymentVerified);

    const dailyMap = new Map<string, number>();
    for (let i = 9; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 86400000).toISOString().slice(0, 10);
      dailyMap.set(d, 0);
    }
    for (const p of verifiedPayments) {
      if (dailyMap.has(p.paymentDate)) {
        dailyMap.set(p.paymentDate, roundInr((dailyMap.get(p.paymentDate) || 0) + Number(p.amount)));
      }
    }

    const monthlyMap = new Map<string, number>();
    for (const p of verifiedPayments) {
      const ym = p.paymentDate.slice(0, 7);
      monthlyMap.set(ym, roundInr((monthlyMap.get(ym) || 0) + Number(p.amount)));
    }

    const modeMap = new Map<string, { count: number; amount: number }>();
    for (const p of verifiedPayments) {
      const prev = modeMap.get(p.paymentMode) || { count: 0, amount: 0 };
      modeMap.set(p.paymentMode, { count: prev.count + 1, amount: roundInr(prev.amount + Number(p.amount)) });
    }

    const statusMap = new Map<string, number>();
    for (const o of store.orders) {
      statusMap.set(o.orderStatus, (statusMap.get(o.orderStatus) || 0) + 1);
    }

    const serviceRevMap = new Map<string, number>();
    for (const o of store.orders) {
      serviceRevMap.set(o.serviceCategory, roundInr((serviceRevMap.get(o.serviceCategory) || 0) + Number(o.grandTotal)));
    }

    return {
      success: true,
      data: {
        range: { fromDate, toDate },
        kpis: {
          totalOrders: filteredOrders.length,
          allTimeOrders: store.orders.length,
          totalCustomers: store.customers.length,
          totalPaymentsReceived: roundInr(
            filteredPayments.filter((p) => p.paymentVerified).reduce((s, p) => s + Number(p.amount), 0)
          ),
          todaysCollections: roundInr(
            verifiedPayments.filter((p) => p.paymentDate === todayStr).reduce((s, p) => s + Number(p.amount), 0)
          ),
          monthlyCollections: roundInr(
            verifiedPayments
              .filter((p) => p.paymentDate.startsWith(todayStr.slice(0, 7)))
              .reduce((s, p) => s + Number(p.amount), 0)
          ),
          pendingPaymentsAmount: roundInr(
            store.orders.filter((o) => o.orderStatus !== 'Cancelled').reduce((s, o) => s + Number(o.remainingBalance), 0)
          ),
          partiallyPaidOrders: store.orders.filter((o) => o.paymentStatus === 'Partially Paid').length,
          completedOrders: store.orders.filter((o) => o.orderStatus === 'Completed' || o.orderStatus === 'Delivered').length,
          pendingDocuments: store.documents.filter((d) => d.approvalStatus === 'Pending Approval').length,
          totalRefunds: roundInr(
            store.refunds.filter((r) => r.status === 'Processed').reduce((s, r) => s + Number(r.amount), 0)
          ),
        },
        charts: {
          dailyCollectionChart: Array.from(dailyMap.entries()).map(([date, amount]) => ({ label: date.slice(5), date, amount })),
          monthlyRevenueChart: Array.from(monthlyMap.entries())
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([month, amount]) => ({ month, amount })),
          paymentMethodChart: Array.from(modeMap.entries()).map(([mode, stats]) => ({ mode, ...stats })),
          orderStatusChart: Array.from(statusMap.entries()).map(([status, count]) => ({ status, count })),
          serviceRevenueChart: Array.from(serviceRevMap.entries())
            .map(([category, amount]) => ({ category, amount }))
            .sort((a, b) => b.amount - a.amount),
        },
        recentOrders: filteredOrders.slice(0, 6).map((o) => ({
          ...o,
          customerName: custMap.get(o.customerId)?.fullName || 'Unknown',
          customerMobile: custMap.get(o.customerId)?.mobileNumber || '',
        })),
        recentTransactions: filteredPayments.slice(0, 6).map((p) => ({
          ...p,
          customerName: custMap.get(p.customerId)?.fullName || 'Unknown',
          orderCode: orderMap.get(p.orderId)?.orderCode || '',
          receiptId: receiptByPayment.get(p.id)?.id || null,
          receiptNumber: receiptByPayment.get(p.id)?.receiptNumber || '',
        })),
      },
    } as T;
  }

  // /api/customers
  if (pathname === '/api/customers' && method === 'GET') {
    const q = (qp.get('q') || '').trim().toLowerCase();
    const list = [...store.customers]
      .sort((a, b) => b.id - a.id)
      .map((c) => {
        const cOrders = store.orders.filter((o) => o.customerId === c.id);
        return {
          ...c,
          orderCount: cOrders.length,
          totalBilled: roundInr(cOrders.reduce((s, o) => s + Number(o.grandTotal), 0)),
          totalPaid: roundInr(cOrders.reduce((s, o) => s + Number(o.totalPaid), 0)),
          outstandingBalance: roundInr(cOrders.reduce((s, o) => s + Number(o.remainingBalance), 0)),
        };
      })
      .filter((c) => {
        if (!q) return true;
        return `${c.customerCode} ${c.fullName} ${c.businessName} ${c.mobileNumber} ${c.email} ${c.gstin}`
          .toLowerCase()
          .includes(q);
      });
    return { success: true, data: list } as T;
  }

  const custMatch = pathname.match(/^\/api\/customers\/(\d+)$/);
  if (custMatch && method === 'GET') {
    const cid = Number(custMatch[1]);
    const customer = store.customers.find((c) => c.id === cid);
    if (!customer) throw new Error('Customer not found');
    const cOrders = store.orders.filter((o) => o.customerId === cid).sort((a, b) => b.id - a.id);
    const cPayments = store.payments.filter((p) => p.customerId === cid).sort((a, b) => b.id - a.id);
    const cReceipts = store.receipts.filter((r) => r.customerId === cid).sort((a, b) => b.id - a.id);
    return {
      success: true,
      data: {
        customer,
        summary: {
          totalBilled: roundInr(cOrders.reduce((s, o) => s + Number(o.grandTotal), 0)),
          totalPaid: roundInr(cOrders.reduce((s, o) => s + Number(o.totalPaid), 0)),
          outstandingBalance: roundInr(cOrders.reduce((s, o) => s + Number(o.remainingBalance), 0)),
          orderCount: cOrders.length,
          receiptCount: cReceipts.length,
        },
        orders: cOrders,
        payments: cPayments,
        receipts: cReceipts,
      },
    } as T;
  }

  if (pathname === '/api/customers' && method === 'POST') {
    const fullName = String(body.fullName || '').trim();
    const mobileNumber = String(body.mobileNumber || '').trim();
    const gstin = String(body.gstin || '').trim().toUpperCase();
    const pan = String(body.pan || '').trim().toUpperCase();
    if (!fullName) throw new Error('Customer full name is required.');
    if (!isValidIndianMobile(mobileNumber)) throw new Error('Enter a valid 10-digit Indian mobile number.');
    if (!isValidGstin(gstin)) throw new Error('Invalid GSTIN format.');
    if (!isValidPan(pan)) throw new Error('Invalid PAN format.');
    const created: Customer = {
      id: nextId(store.customers),
      customerCode: generateCode('CUST', store.customers),
      fullName,
      businessName: String(body.businessName || '').trim(),
      mobileNumber: mobileNumber.replace(/\D/g, '').slice(-10),
      email: String(body.email || '').trim().toLowerCase(),
      billingAddress: String(body.billingAddress || '').trim(),
      city: String(body.city || '').trim(),
      state: String(body.state || '').trim(),
      pincode: String(body.pincode || '').trim(),
      gstin,
      pan,
      notes: String(body.notes || '').trim(),
      createdBy: user.fullName,
      createdAt: new Date().toISOString(),
    };
    store.customers.push(created);
    appendAudit(store, 'CUSTOMER_CREATED', 'customer', created.customerCode, `Created customer ${created.fullName}`);
    writeStore(store);
    return { success: true, message: 'Customer created successfully', data: created } as T;
  }

  if (custMatch && method === 'PUT') {
    const cid = Number(custMatch[1]);
    const idx = store.customers.findIndex((c) => c.id === cid);
    if (idx === -1) throw new Error('Customer not found');
    const prev = store.customers[idx];
    const updated: Customer = {
      ...prev,
      fullName: String(body.fullName ?? prev.fullName).trim(),
      businessName: String(body.businessName ?? prev.businessName).trim(),
      mobileNumber: String(body.mobileNumber ?? prev.mobileNumber).replace(/\D/g, '').slice(-10),
      email: String(body.email ?? prev.email).trim().toLowerCase(),
      billingAddress: String(body.billingAddress ?? prev.billingAddress).trim(),
      city: String(body.city ?? prev.city).trim(),
      state: String(body.state ?? prev.state).trim(),
      pincode: String(body.pincode ?? prev.pincode).trim(),
      gstin: String(body.gstin ?? prev.gstin).trim().toUpperCase(),
      pan: String(body.pan ?? prev.pan).trim().toUpperCase(),
      notes: String(body.notes ?? prev.notes).trim(),
    };
    store.customers[idx] = updated;
    appendAudit(store, 'CUSTOMER_UPDATED', 'customer', updated.customerCode, `Updated customer ${updated.fullName}`);
    writeStore(store);
    return { success: true, message: 'Customer updated', data: updated } as T;
  }

  // /api/services
  if (pathname === '/api/services' && method === 'GET') {
    return { success: true, data: store.services } as T;
  }
  if (pathname === '/api/services' && method === 'POST') {
    const created: ServiceItem = {
      id: nextId(store.services),
      name: String(body.name || '').trim(),
      category: String(body.category || '').trim(),
      defaultServiceFee: roundInr(body.defaultServiceFee as number).toFixed(2),
      defaultGovernmentFee: roundInr(body.defaultGovernmentFee as number).toFixed(2),
      defaultStampDuty: roundInr(body.defaultStampDuty as number).toFixed(2),
      defaultNotaryFee: roundInr(body.defaultNotaryFee as number).toFixed(2),
      defaultCourierCharge: roundInr(body.defaultCourierCharge as number).toFixed(2),
      gstApplicable: Boolean(body.gstApplicable),
      gstRate: Number(body.gstRate || 0).toFixed(2),
      hsnSac: String(body.hsnSac || '998213').trim(),
      description: String(body.description || '').trim(),
      isActive: body.isActive !== false,
    };
    store.services.push(created);
    appendAudit(store, 'SERVICE_CREATED', 'service', created.id, `Added service "${created.name}"`);
    writeStore(store);
    return { success: true, message: 'Service added', data: created } as T;
  }

  // /api/orders
  if (pathname === '/api/orders' && method === 'GET') {
    const q = (qp.get('q') || '').trim().toLowerCase();
    const status = qp.get('status') || '';
    const category = qp.get('category') || '';
    const custMap = new Map(store.customers.map((c) => [c.id, c]));
    const data = [...store.orders]
      .sort((a, b) => b.id - a.id)
      .map((o) => ({
        ...o,
        customerName: custMap.get(o.customerId)?.fullName || 'Unknown',
        customerMobile: custMap.get(o.customerId)?.mobileNumber || '',
        customerCode: custMap.get(o.customerId)?.customerCode || '',
      }))
      .filter((o) => {
        if (status && status !== 'All' && o.orderStatus !== status) return false;
        if (category && category !== 'All' && o.serviceCategory !== category) return false;
        if (q) {
          const hay = `${o.orderCode} ${o.customerName} ${o.customerMobile} ${o.serviceName} ${o.documentName}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    return { success: true, data } as T;
  }

  const ordStatusMatch = pathname.match(/^\/api\/orders\/(\d+)\/status$/);
  if (ordStatusMatch && method === 'PATCH') {
    const oid = Number(ordStatusMatch[1]);
    const o = store.orders.find((x) => x.id === oid);
    if (!o) throw new Error('Order not found');
    const prevStatus = o.orderStatus;
    o.orderStatus = String(body.orderStatus || o.orderStatus);
    appendAudit(store, 'ORDER_STATUS_UPDATED', 'order', o.orderCode, `Status changed from "${prevStatus}" to "${o.orderStatus}"`);
    writeStore(store);
    return { success: true, data: o } as T;
  }

  const ordMatch = pathname.match(/^\/api\/orders\/(\d+)$/);
  if (ordMatch && method === 'GET') {
    const oid = Number(ordMatch[1]);
    const order = store.orders.find((o) => o.id === oid);
    if (!order) throw new Error('Order not found');
    const customer = store.customers.find((c) => c.id === order.customerId)!;
    return {
      success: true,
      data: {
        order,
        customer,
        payments: store.payments.filter((p) => p.orderId === oid).sort((a, b) => b.id - a.id),
        receipts: store.receipts.filter((r) => r.orderId === oid).sort((a, b) => b.id - a.id),
        documents: store.documents.filter((d) => d.orderId === oid).sort((a, b) => b.id - a.id),
        refunds: store.refunds.filter((rf) => rf.orderId === oid).sort((a, b) => b.id - a.id),
        auditLogs: store.auditLogs.filter((l) => l.entityType === 'order' && l.entityId === order.orderCode),
      },
    } as T;
  }

  if (pathname === '/api/orders' && method === 'POST') {
    const customerId = Number(body.customerId);
    const cust = store.customers.find((c) => c.id === customerId);
    if (!cust) throw new Error('Please select a valid customer.');
    const fin = calculateOrderFinancials({
      serviceFee: Number(body.serviceFee || 0),
      governmentFee: Number(body.governmentFee || 0),
      stampDuty: Number(body.stampDuty || 0),
      notaryCharges: Number(body.notaryCharges || 0),
      courierCharges: Number(body.courierCharges || 0),
      otherCharges: Number(body.otherCharges || 0),
      discount: Number(body.discount || 0),
      cgstRate: Number(body.cgstRate || 0),
      sgstRate: Number(body.sgstRate || 0),
      igstRate: Number(body.igstRate || 0),
      previouslyPaid: 0,
      currentPayment: 0,
    });
    const created: OrderRecord = {
      id: nextId(store.orders),
      orderCode: generateCode('EDR-ORD', store.orders),
      orderDate: String(body.orderDate || new Date().toISOString().slice(0, 10)),
      customerId,
      serviceId: body.serviceId ? Number(body.serviceId) : null,
      serviceCategory: String(body.serviceCategory || 'Rent Agreement').trim(),
      serviceName: String(body.serviceName || '').trim(),
      documentName: String(body.documentName || body.serviceName || '').trim(),
      documentReferenceNumber: String(body.documentReferenceNumber || '').trim(),
      state: String(body.state || cust.state || '').trim(),
      quantity: Math.max(1, Number(body.quantity || 1)),
      description: String(body.description || '').trim(),
      assignedExecutive: String(body.assignedExecutive || user.fullName).trim(),
      expectedDeliveryDate: String(body.expectedDeliveryDate || '').trim(),
      deliveryMethod: String(body.deliveryMethod || 'Email').trim(),
      deliveryAddress: String(body.deliveryAddress || cust.billingAddress || '').trim(),
      internalNotes: String(body.internalNotes || '').trim(),
      orderStatus: String(body.orderStatus || 'New Order'),
      serviceFee: roundInr(body.serviceFee as number).toFixed(2),
      governmentFee: roundInr(body.governmentFee as number).toFixed(2),
      stampDuty: roundInr(body.stampDuty as number).toFixed(2),
      notaryCharges: roundInr(body.notaryCharges as number).toFixed(2),
      courierCharges: roundInr(body.courierCharges as number).toFixed(2),
      otherCharges: roundInr(body.otherCharges as number).toFixed(2),
      discount: roundInr(body.discount as number).toFixed(2),
      subtotal: fin.subtotal.toFixed(2),
      taxableAmount: fin.taxableAmount.toFixed(2),
      cgstRate: Number(body.cgstRate || 0).toFixed(2),
      sgstRate: Number(body.sgstRate || 0).toFixed(2),
      igstRate: Number(body.igstRate || 0).toFixed(2),
      cgstAmount: fin.cgstAmount.toFixed(2),
      sgstAmount: fin.sgstAmount.toFixed(2),
      igstAmount: fin.igstAmount.toFixed(2),
      totalGst: fin.totalGst.toFixed(2),
      grandTotal: fin.grandTotal.toFixed(2),
      totalPaid: '0.00',
      remainingBalance: fin.grandTotal.toFixed(2),
      paymentStatus: fin.grandTotal === 0 ? 'Paid' : 'Pending',
      createdBy: user.fullName,
      createdAt: new Date().toISOString(),
    };
    store.orders.push(created);
    appendAudit(store, 'ORDER_CREATED', 'order', created.orderCode, `Created order ${created.orderCode} for ${cust.fullName}`);
    writeStore(store);
    return { success: true, message: 'Order created successfully', data: created } as T;
  }

  // /api/payments
  if (pathname === '/api/payments' && method === 'GET') {
    const mode = qp.get('mode') || '';
    const status = qp.get('status') || '';
    const q = (qp.get('q') || '').trim().toLowerCase();
    const custMap = new Map(store.customers.map((c) => [c.id, c]));
    const orderMap = new Map(store.orders.map((o) => [o.id, o]));
    const receiptMap = new Map(
      store.receipts.filter((r) => r.status === 'Issued').map((r) => [r.paymentId, r])
    );
    const data = [...store.payments]
      .sort((a, b) => b.id - a.id)
      .map((p) => ({
        ...p,
        customerName: custMap.get(p.customerId)?.fullName || 'Unknown',
        orderCode: orderMap.get(p.orderId)?.orderCode || '',
        serviceName: orderMap.get(p.orderId)?.serviceName || '',
        receiptId: receiptMap.get(p.id)?.id || null,
        receiptNumber: receiptMap.get(p.id)?.receiptNumber || '',
      }))
      .filter((p) => {
        if (mode && mode !== 'All' && p.paymentMode !== mode) return false;
        if (status && status !== 'All' && p.verificationStatus !== status && p.paymentStatus !== status) return false;
        if (q) {
          const hay = `${p.paymentCode} ${p.customerName} ${p.orderCode} ${p.transactionId} ${p.receiptNumber}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    return { success: true, data } as T;
  }

  if (pathname === '/api/payments' && method === 'POST') {
    const orderId = Number(body.orderId);
    const amount = roundInr(body.amount as number);
    const order = store.orders.find((o) => o.id === orderId);
    if (!order || amount <= 0) throw new Error('Valid order and positive amount required.');
    const verifyNow = Boolean(body.verifyNow);
    const prevPaid = Number(order.totalPaid);
    const fin = calculateOrderFinancials({
      serviceFee: Number(order.serviceFee),
      governmentFee: Number(order.governmentFee),
      stampDuty: Number(order.stampDuty),
      notaryCharges: Number(order.notaryCharges),
      courierCharges: Number(order.courierCharges),
      otherCharges: Number(order.otherCharges),
      discount: Number(order.discount),
      cgstRate: Number(order.cgstRate),
      sgstRate: Number(order.sgstRate),
      igstRate: Number(order.igstRate),
      previouslyPaid: prevPaid,
      currentPayment: verifyNow ? amount : 0,
    });
    const payment: PaymentRecord = {
      id: nextId(store.payments),
      paymentCode: generateCode('PAY', store.payments),
      orderId,
      customerId: order.customerId,
      paymentDate: String(body.paymentDate || new Date().toISOString().slice(0, 10)),
      paymentTime: String(body.paymentTime || new Date().toTimeString().slice(0, 5)),
      amount: amount.toFixed(2),
      paymentType: String(body.paymentType || 'Full Payment'),
      paymentMode: String(body.paymentMode || 'UPI'),
      transactionId: String(body.transactionId || '').trim(),
      upiReference: String(body.upiReference || '').trim(),
      upiId: String(body.upiId || '').trim(),
      bankName: String(body.bankName || '').trim(),
      chequeNumber: String(body.chequeNumber || '').trim(),
      chequeDate: String(body.chequeDate || '').trim(),
      paymentGateway: String(body.paymentGateway || '').trim(),
      gatewayReference: String(body.gatewayReference || '').trim(),
      paymentReceivedBy: String(body.paymentReceivedBy || user.fullName),
      paymentVerified: verifyNow,
      verificationStatus: verifyNow ? 'Verified' : 'Pending',
      paymentStatus: verifyNow ? fin.paymentStatus : 'Pending',
      notes: String(body.notes || '').trim(),
      verifiedBy: verifyNow ? user.fullName : '',
      createdAt: new Date().toISOString(),
    };
    store.payments.push(payment);
    let receipt: ReceiptRecord | null = null;
    if (verifyNow) {
      order.totalPaid = fin.totalPaid.toFixed(2);
      order.remainingBalance = fin.remainingBalance.toFixed(2);
      order.paymentStatus = fin.paymentStatus;
      if (order.orderStatus === 'New Order' || order.orderStatus === 'Awaiting Payment') {
        order.orderStatus = 'Payment Confirmed';
      }
      receipt = buildReceiptAndItems(store, order, payment, prevPaid);
    }
    appendAudit(store, verifyNow ? 'PAYMENT_VERIFIED' : 'PAYMENT_RECORDED', 'payment', payment.paymentCode, `Recorded ₹${payment.amount} on ${order.orderCode}`);
    writeStore(store);
    return { success: true, data: { payment, receipt } } as T;
  }

  const payVerifyMatch = pathname.match(/^\/api\/payments\/(\d+)\/verify$/);
  if (payVerifyMatch && method === 'PATCH') {
    const pid = Number(payVerifyMatch[1]);
    const p = store.payments.find((x) => x.id === pid);
    if (!p) throw new Error('Payment not found');
    const order = store.orders.find((o) => o.id === p.orderId)!;
    if (body.action === 'fail') {
      p.verificationStatus = 'Failed';
      p.paymentStatus = 'Failed';
      p.paymentVerified = false;
      writeStore(store);
      return { success: true, data: { payment: p } } as T;
    }
    const prevPaid = Number(order.totalPaid);
    const fin = calculateOrderFinancials({
      serviceFee: Number(order.serviceFee),
      governmentFee: Number(order.governmentFee),
      stampDuty: Number(order.stampDuty),
      notaryCharges: Number(order.notaryCharges),
      courierCharges: Number(order.courierCharges),
      otherCharges: Number(order.otherCharges),
      discount: Number(order.discount),
      cgstRate: Number(order.cgstRate),
      sgstRate: Number(order.sgstRate),
      igstRate: Number(order.igstRate),
      previouslyPaid: prevPaid,
      currentPayment: Number(p.amount),
    });
    p.paymentVerified = true;
    p.verificationStatus = 'Verified';
    p.paymentStatus = fin.paymentStatus;
    p.verifiedBy = user.fullName;
    order.totalPaid = fin.totalPaid.toFixed(2);
    order.remainingBalance = fin.remainingBalance.toFixed(2);
    order.paymentStatus = fin.paymentStatus;
    const receipt = buildReceiptAndItems(store, order, p, prevPaid);
    appendAudit(store, 'PAYMENT_VERIFIED', 'payment', p.paymentCode, `Verified ${p.paymentCode} and issued ${receipt.receiptNumber}`);
    writeStore(store);
    return { success: true, data: { payment: p, receipt } } as T;
  }

  const payRefundMatch = pathname.match(/^\/api\/payments\/(\d+)\/refund$/);
  if (payRefundMatch && method === 'POST') {
    const pid = Number(payRefundMatch[1]);
    const p = store.payments.find((x) => x.id === pid);
    if (!p) throw new Error('Payment not found');
    const amount = roundInr(body.amount as number);
    const refund: RefundRecord = {
      id: nextId(store.refunds),
      refundCode: generateCode('REF', store.refunds),
      orderId: p.orderId,
      paymentId: p.id,
      customerId: p.customerId,
      amount: amount.toFixed(2),
      reason: String(body.reason || 'Customer refund'),
      refundMode: String(body.refundMode || 'Bank Transfer'),
      referenceNumber: String(body.referenceNumber || ''),
      status: 'Processed',
      processedBy: user.fullName,
      processedAt: new Date().toISOString(),
    };
    store.refunds.push(refund);
    const order = store.orders.find((o) => o.id === p.orderId);
    if (order) {
      const np = Math.max(0, roundInr(Number(order.totalPaid) - amount));
      const nb = Math.max(0, roundInr(Number(order.grandTotal) - np));
      order.totalPaid = np.toFixed(2);
      order.remainingBalance = nb.toFixed(2);
      order.paymentStatus = np === 0 ? 'Pending' : nb === 0 ? 'Paid' : 'Partially Paid';
    }
    writeStore(store);
    return { success: true, data: refund } as T;
  }

  // /api/receipts
  if (pathname === '/api/receipts' && method === 'GET') {
    const q = (qp.get('q') || '').trim().toLowerCase();
    const status = qp.get('status') || '';
    const custMap = new Map(store.customers.map((c) => [c.id, c]));
    const orderMap = new Map(store.orders.map((o) => [o.id, o]));
    const payMap = new Map(store.payments.map((p) => [p.id, p]));
    const data = [...store.receipts]
      .sort((a, b) => b.id - a.id)
      .map((r) => ({
        ...r,
        customerName: custMap.get(r.customerId)?.fullName || 'Unknown',
        businessName: custMap.get(r.customerId)?.businessName || '',
        customerMobile: custMap.get(r.customerId)?.mobileNumber || '',
        orderCode: orderMap.get(r.orderId)?.orderCode || '',
        serviceName: orderMap.get(r.orderId)?.serviceName || '',
        paymentMode: payMap.get(r.paymentId)?.paymentMode || '',
        transactionId: payMap.get(r.paymentId)?.transactionId || '',
      }))
      .filter((r) => {
        if (status && status !== 'All' && r.status !== status) return false;
        if (q) {
          const hay = `${r.receiptNumber} ${r.customerName} ${r.orderCode} ${r.serviceName} ${r.transactionId}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    return { success: true, data } as T;
  }

  if (pathname === '/api/receipts' && method === 'POST') {
    const mode = body.mode === 'direct' ? 'direct' : 'existing_order';
    const amount = roundInr(body.amount as number);
    if (amount <= 0) throw new Error('Payment amount must be greater than zero.');

    const paymentDate = String(body.paymentDate || new Date().toISOString().slice(0, 10));
    const paymentTime = String(body.paymentTime || new Date().toTimeString().slice(0, 5));
    let order: OrderRecord;
    let prevPaid = 0;

    if (mode === 'existing_order') {
      const found = store.orders.find((o) => o.id === Number(body.orderId));
      if (!found) throw new Error('Selected order not found.');
      order = found;
      prevPaid = Number(order.totalPaid);
    } else {
      let customer: Customer | undefined;
      if (body.customerId) {
        customer = store.customers.find((c) => c.id === Number(body.customerId));
        if (!customer) throw new Error('Selected customer not found.');
      } else {
        const custIn = (body.customer || {}) as Record<string, unknown>;
        const fullName = String(custIn.fullName || '').trim();
        const mobileNumber = String(custIn.mobileNumber || '').trim();
        if (!fullName) throw new Error('Customer full name is required.');
        if (!isValidIndianMobile(mobileNumber)) throw new Error('Enter a valid 10-digit Indian mobile number.');
        const normalized = mobileNumber.replace(/\D/g, '').slice(-10);
        customer = store.customers.find((c) => c.mobileNumber.replace(/\D/g, '').slice(-10) === normalized);
        if (!customer) {
          customer = {
            id: nextId(store.customers),
            customerCode: generateCode('CUST', store.customers),
            fullName,
            businessName: String(custIn.businessName || '').trim(),
            mobileNumber: normalized,
            email: String(custIn.email || '').trim().toLowerCase(),
            billingAddress: String(custIn.billingAddress || '').trim(),
            city: String(custIn.city || '').trim(),
            state: String(custIn.state || '').trim(),
            pincode: String(custIn.pincode || '').trim(),
            gstin: String(custIn.gstin || '').trim().toUpperCase(),
            pan: '',
            notes: 'Created via Direct Receipt',
            createdBy: user.fullName,
            createdAt: new Date().toISOString(),
          };
          store.customers.push(customer);
        }
      }

      const orderFin = calculateOrderFinancials({
        serviceFee: Number(body.serviceFee || 0),
        governmentFee: Number(body.governmentFee || 0),
        stampDuty: Number(body.stampDuty || 0),
        notaryCharges: Number(body.notaryCharges || 0),
        courierCharges: Number(body.courierCharges || 0),
        otherCharges: Number(body.otherCharges || 0),
        discount: Number(body.discount || 0),
        cgstRate: Number(body.cgstRate || 0),
        sgstRate: Number(body.sgstRate || 0),
        igstRate: Number(body.igstRate || 0),
        previouslyPaid: 0,
        currentPayment: 0,
      });

      order = {
        id: nextId(store.orders),
        orderCode: generateCode('EDR-ORD', store.orders),
        orderDate: paymentDate,
        customerId: customer.id,
        serviceId: body.serviceId ? Number(body.serviceId) : null,
        serviceCategory: String(body.serviceCategory || 'Rent Agreement').trim(),
        serviceName: String(body.serviceName || '').trim(),
        documentName: String(body.documentName || body.serviceName || '').trim(),
        documentReferenceNumber: String(body.documentReferenceNumber || '').trim(),
        state: String(body.state || customer.state || '').trim(),
        quantity: Math.max(1, Number(body.quantity || 1)),
        description: String(body.description || '').trim(),
        assignedExecutive: user.fullName,
        expectedDeliveryDate: '',
        deliveryMethod: String(body.deliveryMethod || 'Email').trim(),
        deliveryAddress: customer.billingAddress || '',
        internalNotes: 'Created via Create Receipt',
        orderStatus: 'Payment Confirmed',
        serviceFee: roundInr(body.serviceFee as number).toFixed(2),
        governmentFee: roundInr(body.governmentFee as number).toFixed(2),
        stampDuty: roundInr(body.stampDuty as number).toFixed(2),
        notaryCharges: roundInr(body.notaryCharges as number).toFixed(2),
        courierCharges: roundInr(body.courierCharges as number).toFixed(2),
        otherCharges: roundInr(body.otherCharges as number).toFixed(2),
        discount: roundInr(body.discount as number).toFixed(2),
        subtotal: orderFin.subtotal.toFixed(2),
        taxableAmount: orderFin.taxableAmount.toFixed(2),
        cgstRate: Number(body.cgstRate || 0).toFixed(2),
        sgstRate: Number(body.sgstRate || 0).toFixed(2),
        igstRate: Number(body.igstRate || 0).toFixed(2),
        cgstAmount: orderFin.cgstAmount.toFixed(2),
        sgstAmount: orderFin.sgstAmount.toFixed(2),
        igstAmount: orderFin.igstAmount.toFixed(2),
        totalGst: orderFin.totalGst.toFixed(2),
        grandTotal: orderFin.grandTotal.toFixed(2),
        totalPaid: '0.00',
        remainingBalance: orderFin.grandTotal.toFixed(2),
        paymentStatus: 'Pending',
        createdBy: user.fullName,
        createdAt: new Date().toISOString(),
      };
      store.orders.push(order);
    }

    const finPreview = calculateOrderFinancials({
      serviceFee: Number(order.serviceFee),
      governmentFee: Number(order.governmentFee),
      stampDuty: Number(order.stampDuty),
      notaryCharges: Number(order.notaryCharges),
      courierCharges: Number(order.courierCharges),
      otherCharges: Number(order.otherCharges),
      discount: Number(order.discount),
      cgstRate: Number(order.cgstRate),
      sgstRate: Number(order.sgstRate),
      igstRate: Number(order.igstRate),
      previouslyPaid: prevPaid,
      currentPayment: amount,
    });

    const payment: PaymentRecord = {
      id: nextId(store.payments),
      paymentCode: generateCode('PAY', store.payments),
      orderId: order.id,
      customerId: order.customerId,
      paymentDate,
      paymentTime,
      amount: amount.toFixed(2),
      paymentType: String(body.paymentType || 'Full Payment'),
      paymentMode: String(body.paymentMode || 'UPI'),
      transactionId: String(body.transactionId || '').trim(),
      upiReference: String(body.upiReference || '').trim(),
      upiId: '',
      bankName: String(body.bankName || '').trim(),
      chequeNumber: '',
      chequeDate: '',
      paymentGateway: '',
      gatewayReference: '',
      paymentReceivedBy: user.fullName,
      paymentVerified: true,
      verificationStatus: 'Verified',
      paymentStatus: finPreview.paymentStatus,
      notes: String(body.notes || '').trim(),
      verifiedBy: user.fullName,
      createdAt: new Date().toISOString(),
    };
    store.payments.push(payment);

    order.totalPaid = finPreview.totalPaid.toFixed(2);
    order.remainingBalance = finPreview.remainingBalance.toFixed(2);
    order.paymentStatus = finPreview.paymentStatus;
    if (order.orderStatus === 'New Order' || order.orderStatus === 'Awaiting Payment') {
      order.orderStatus = 'Payment Confirmed';
    }

    const receipt = buildReceiptAndItems(store, order, payment, prevPaid);
    appendAudit(
      store,
      'RECEIPT_CREATED',
      'receipt',
      receipt.receiptNumber,
      `Created receipt ${receipt.receiptNumber} for ${order.orderCode} (₹${amount.toFixed(2)})`
    );
    writeStore(store);

    return {
      success: true,
      message: `Receipt ${receipt.receiptNumber} issued successfully.`,
      data: { receipt, payment, order },
    } as T;
  }

  const rReprintMatch = pathname.match(/^\/api\/receipts\/(\d+)\/reprint$/);
  if (rReprintMatch && method === 'POST') {
    const rid = Number(rReprintMatch[1]);
    const r = store.receipts.find((x) => x.id === rid);
    if (!r) throw new Error('Receipt not found');
    r.reprintCount += 1;
    appendAudit(store, 'RECEIPT_REPRINTED', 'receipt', r.receiptNumber, `Reprinted/downloaded (count: ${r.reprintCount})`);
    writeStore(store);
    return { success: true, data: r } as T;
  }

  const rReviseMatch = pathname.match(/^\/api\/receipts\/(\d+)\/cancel-and-reissue$/);
  if (rReviseMatch && method === 'POST') {
    const rid = Number(rReviseMatch[1]);
    const old = store.receipts.find((x) => x.id === rid);
    if (!old) throw new Error('Receipt not found');
    const reason = String(body.reason || 'Revised').trim();
    old.status = 'Superseded';
    old.cancellationReason = reason;
    const newId = nextId(store.receipts);
    const reissued: ReceiptRecord = {
      ...old,
      id: newId,
      receiptNumber: generateReceiptNo(store),
      receiptDate: new Date().toISOString().slice(0, 10),
      verificationToken: createToken(32),
      status: 'Issued',
      cancellationReason: '',
      revisionNumber: old.revisionNumber + 1,
      parentReceiptId: old.id,
      reprintCount: 0,
      issuedBy: user.fullName,
      createdAt: new Date().toISOString(),
    };
    store.receipts.push(reissued);
    const oldItems = store.receiptItems.filter((i) => i.receiptId === old.id);
    for (const it of oldItems) {
      store.receiptItems.push({ ...it, id: nextId(store.receiptItems), receiptId: newId });
    }
    appendAudit(store, 'RECEIPT_REVISED', 'receipt', reissued.receiptNumber, `Superseded ${old.receiptNumber}: ${reason}`);
    writeStore(store);
    return { success: true, data: reissued } as T;
  }

  const rDetailMatch = pathname.match(/^\/api\/receipts\/(\d+)$/);
  if (rDetailMatch && method === 'GET') {
    const rid = Number(rDetailMatch[1]);
    const receipt = store.receipts.find((x) => x.id === rid);
    if (!receipt) throw new Error('Receipt not found');
    const items = store.receiptItems.filter((i) => i.receiptId === rid).sort((a, b) => a.sNo - b.sNo);
    const customer = store.customers.find((c) => c.id === receipt.customerId)!;
    const order = store.orders.find((o) => o.id === receipt.orderId)!;
    const payment = store.payments.find((p) => p.id === receipt.paymentId)!;
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://edrafter.in';
    const verificationUrl = `${origin}/verify-receipt/${receipt.verificationToken}`;
    const qrCodeDataUrl = await QRCode.toDataURL(verificationUrl, {
      margin: 1,
      width: 180,
      color: { dark: '#310D35', light: '#FFFFFF' },
    });
    const history = store.auditLogs.filter((l) => l.entityType === 'receipt' && l.entityId === receipt.receiptNumber);
    const bundle: ReceiptDetailBundle = {
      receipt,
      items,
      customer,
      order,
      payment,
      companySettings: store.companySettings,
      verificationUrl,
      qrCodeDataUrl,
      history,
    };
    return { success: true, data: bundle } as T;
  }

  // /api/documents
  if (pathname === '/api/documents' && method === 'GET') {
    const orderMap = new Map(store.orders.map((o) => [o.id, o]));
    const custMap = new Map(store.customers.map((c) => [c.id, c]));
    const data = [...store.documents]
      .sort((a, b) => b.id - a.id)
      .map((d) => ({
        ...d,
        orderCode: orderMap.get(d.orderId)?.orderCode || '',
        serviceName: orderMap.get(d.orderId)?.serviceName || '',
        customerName: custMap.get(d.customerId)?.fullName || '',
      }));
    return { success: true, data } as T;
  }

  if (pathname === '/api/documents' && method === 'POST') {
    const fd = options.body instanceof FormData ? options.body : null;
    const orderId = Number(fd?.get('orderId') || body.orderId);
    const order = store.orders.find((o) => o.id === orderId);
    if (!order) throw new Error('Order not found');
    const file = fd?.get('file') as File | null;
    const doc: DocumentRecord = {
      id: nextId(store.documents),
      orderId,
      customerId: order.customerId,
      title: String(fd?.get('title') || file?.name || 'Uploaded Document'),
      category: String(fd?.get('category') || 'Supporting Document'),
      versionType: String(fd?.get('versionType') || 'Draft'),
      versionNumber: store.documents.filter((d) => d.orderId === orderId).length + 1,
      approvalStatus: 'Pending Approval',
      fileName: file?.name || 'document.pdf',
      originalName: file?.name || 'document.pdf',
      mimeType: file?.type || 'application/pdf',
      fileSize: file?.size || 0,
      uploadedBy: user.fullName,
      createdAt: new Date().toISOString(),
    };
    store.documents.push(doc);
    appendAudit(store, 'DOCUMENT_UPLOADED', 'document', doc.id, `Added document "${doc.title}" on ${order.orderCode}`);
    writeStore(store);
    return { success: true, data: doc } as T;
  }

  const docApprovalMatch = pathname.match(/^\/api\/documents\/(\d+)\/approval$/);
  if (docApprovalMatch && method === 'PATCH') {
    const d = store.documents.find((x) => x.id === Number(docApprovalMatch[1]));
    if (!d) throw new Error('Document not found');
    if (body.approvalStatus) d.approvalStatus = String(body.approvalStatus);
    if (body.versionType) d.versionType = String(body.versionType);
    writeStore(store);
    return { success: true, data: d } as T;
  }

  // /api/reports
  if (pathname === '/api/reports' && method === 'GET') {
    const type = qp.get('type') || 'daily';
    const from = qp.get('from') || '';
    const to = qp.get('to') || '';
    const custMap = new Map(store.customers.map((c) => [c.id, c]));
    const orderMap = new Map(store.orders.map((o) => [o.id, o]));
    const inRange = (d: string) => (!from || d >= from) && (!to || d <= to);
    const verified = store.payments.filter((p) => p.paymentVerified && inRange(p.paymentDate));
    let rows: Array<Record<string, string | number>> = [];

    if (type === 'service_revenue') {
      const grp = new Map<string, { orders: number; billed: number; collected: number }>();
      for (const o of store.orders.filter((x) => inRange(x.orderDate))) {
        const c = grp.get(o.serviceCategory) || { orders: 0, billed: 0, collected: 0 };
        grp.set(o.serviceCategory, {
          orders: c.orders + 1,
          billed: roundInr(c.billed + Number(o.grandTotal)),
          collected: roundInr(c.collected + Number(o.totalPaid)),
        });
      }
      rows = Array.from(grp.entries()).map(([k, v]) => ({
        ServiceCategory: k,
        Orders: v.orders,
        TotalBilled: v.billed,
        TotalCollected: v.collected,
      }));
    } else if (type === 'customer_payments') {
      const grp = new Map<number, { orders: number; paid: number; outstanding: number }>();
      for (const o of store.orders) {
        const c = grp.get(o.customerId) || { orders: 0, paid: 0, outstanding: 0 };
        grp.set(o.customerId, {
          orders: c.orders + 1,
          paid: roundInr(c.paid + Number(o.totalPaid)),
          outstanding: roundInr(c.outstanding + Number(o.remainingBalance)),
        });
      }
      rows = Array.from(grp.entries()).map(([cid, s]) => ({
        CustomerCode: custMap.get(cid)?.customerCode || '',
        CustomerName: custMap.get(cid)?.fullName || '',
        Mobile: custMap.get(cid)?.mobileNumber || '',
        Orders: s.orders,
        TotalPaid: s.paid,
        OutstandingBalance: s.outstanding,
      }));
    } else if (type === 'outstanding_balances') {
      rows = store.orders
        .filter((o) => Number(o.remainingBalance) > 0 && o.orderStatus !== 'Cancelled')
        .map((o) => ({
          OrderCode: o.orderCode,
          CustomerName: custMap.get(o.customerId)?.fullName || '',
          ServiceName: o.serviceName,
          GrandTotal: roundInr(o.grandTotal),
          TotalPaid: roundInr(o.totalPaid),
          RemainingBalance: roundInr(o.remainingBalance),
          PaymentStatus: o.paymentStatus,
        }));
    } else if (type === 'pending_payments') {
      rows = store.payments
        .filter((p) => !p.paymentVerified && p.verificationStatus === 'Pending')
        .map((p) => ({
          PaymentCode: p.paymentCode,
          OrderCode: orderMap.get(p.orderId)?.orderCode || '',
          CustomerName: custMap.get(p.customerId)?.fullName || '',
          Date: p.paymentDate,
          Mode: p.paymentMode,
          Amount: roundInr(p.amount),
          Status: p.verificationStatus,
        }));
    } else if (type === 'refunds') {
      rows = store.refunds.map((rf) => ({
        RefundCode: rf.refundCode,
        OrderCode: orderMap.get(rf.orderId)?.orderCode || '',
        CustomerName: custMap.get(rf.customerId)?.fullName || '',
        Amount: roundInr(rf.amount),
        Mode: rf.refundMode,
        Reason: rf.reason,
        Status: rf.status,
      }));
    } else if (type === 'payment_modes') {
      const grp = new Map<string, { count: number; total: number }>();
      for (const p of verified) {
        const c = grp.get(p.paymentMode) || { count: 0, total: 0 };
        grp.set(p.paymentMode, { count: c.count + 1, total: roundInr(c.total + Number(p.amount)) });
      }
      rows = Array.from(grp.entries()).map(([m, s]) => ({ PaymentMode: m, Transactions: s.count, TotalAmount: s.total }));
    } else if (type === 'staff_collections') {
      const grp = new Map<string, { count: number; total: number }>();
      for (const p of verified) {
        const st = p.paymentReceivedBy || 'Unassigned';
        const c = grp.get(st) || { count: 0, total: 0 };
        grp.set(st, { count: c.count + 1, total: roundInr(c.total + Number(p.amount)) });
      }
      rows = Array.from(grp.entries()).map(([st, s]) => ({
        StaffMember: st,
        VerifiedTransactions: s.count,
        CollectedAmount: s.total,
      }));
    } else {
      const grp = new Map<string, { tx: number; amt: number }>();
      for (const p of verified) {
        const b = type === 'monthly' ? p.paymentDate.slice(0, 7) : type === 'annual' ? p.paymentDate.slice(0, 4) : p.paymentDate;
        const c = grp.get(b) || { tx: 0, amt: 0 };
        grp.set(b, { tx: c.tx + 1, amt: roundInr(c.amt + Number(p.amount)) });
      }
      rows = Array.from(grp.entries())
        .sort(([a], [b]) => b.localeCompare(a))
        .map(([period, v]) => ({ Period: period, Transactions: v.tx, CollectedAmount: v.amt }));
    }
    return { success: true, data: { type, rows } } as T;
  }

  // /api/users, /api/roles
  if (pathname === '/api/users' && method === 'GET') {
    return { success: true, data: store.users } as T;
  }
  if (pathname === '/api/users' && method === 'POST') {
    const role = store.roles.find((r) => r.slug === body.roleSlug) || store.roles[3];
    const u: LocalStaffUser = {
      id: nextId(store.users),
      uid: `staff-${Date.now()}`,
      email: String(body.email || '').trim().toLowerCase(),
      fullName: String(body.fullName || '').trim(),
      phone: String(body.phone || '').trim(),
      designation: String(body.designation || 'Legal Executive').trim(),
      roleSlug: role.slug,
      roleName: role.name,
      isActive: true,
      lastLoginAt: null,
    };
    store.users.push(u);
    writeStore(store);
    return { success: true, data: u } as T;
  }
  const userMatch = pathname.match(/^\/api\/users\/(\d+)$/);
  if (userMatch && method === 'PUT') {
    const u = store.users.find((x) => x.id === Number(userMatch[1]));
    if (!u) throw new Error('User not found');
    if (typeof body.isActive === 'boolean') u.isActive = body.isActive;
    writeStore(store);
    return { success: true, data: u } as T;
  }

  if (pathname === '/api/roles' && method === 'GET') {
    return { success: true, data: { roles: store.roles, permissions: store.permissions } } as T;
  }
  const roleMatch = pathname.match(/^\/api\/roles\/(\d+)$/);
  if (roleMatch && method === 'PUT') {
    const role = store.roles.find((r) => r.id === Number(roleMatch[1]));
    if (!role) throw new Error('Role not found');
    if (Array.isArray(body.permissions)) role.permissions = body.permissions as string[];
    writeStore(store);
    return { success: true, data: role } as T;
  }

  // /api/settings, /api/payment-methods
  if (pathname === '/api/settings' && method === 'GET') {
    return { success: true, data: { settings: store.companySettings, paymentMethods: store.paymentMethods } } as T;
  }
  if (pathname === '/api/settings' && method === 'PUT') {
    store.companySettings = { ...store.companySettings, ...(body as Partial<CompanySettings>) };
    appendAudit(store, 'SETTINGS_UPDATED', 'settings', 'company', 'Updated company & receipt settings');
    writeStore(store);
    return { success: true, data: store.companySettings } as T;
  }
  const pmMatch = pathname.match(/^\/api\/payment-methods\/(\d+)$/);
  if (pmMatch && method === 'PUT') {
    const pm = store.paymentMethods.find((x) => x.id === Number(pmMatch[1]));
    if (pm && typeof body.isActive === 'boolean') pm.isActive = body.isActive;
    writeStore(store);
    return { success: true, data: pm } as T;
  }

  // /api/audit-logs
  if (pathname === '/api/audit-logs' && method === 'GET') {
    const entity = qp.get('entityType') || '';
    const data = entity && entity !== 'All'
      ? store.auditLogs.filter((l) => l.entityType === entity)
      : store.auditLogs;
    return { success: true, data } as T;
  }

  throw new Error(`Unsupported endpoint in local mode: ${method} ${pathname}`);
}

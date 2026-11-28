import { Language, ModuleId } from '../types/domain';

export interface NavGroup {
  id: string;
  en: string;
  ta: string;
  items: ModuleId[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    id: 'executive',
    en: 'Executive & Intelligence',
    ta: 'நிர்வாகம் & நுண்ணறிவு',
    items: [
      'executive_dashboard',
      'ai_advisor',
      'marketing_intelligence',
      'google_analytics',
    ],
  },
  {
    id: 'pos_cash',
    en: 'POS, Orders & Cash',
    ta: 'POS, ஆர்டர் & பணம்',
    items: [
      'pos_billing',
      'orders_kitchen',
      'shift_cash',
      'petty_cash',
      'daily_expenses',
    ],
  },
  {
    id: 'kitchen_sop',
    en: 'Kitchen, Recipes & SOPs',
    ta: 'சமையலறை & செய்முறை SOP',
    items: ['recipes_production', 'menu_engineering'],
  },
  {
    id: 'inventory',
    en: 'Inventory & Procurement',
    ta: 'சரக்கு & கொள்முதல்',
    items: ['inventory', 'procurement', 'suppliers'],
  },
  {
    id: 'finance',
    en: 'Finance & Accounting',
    ta: 'நிதி & கணக்கியல்',
    items: [
      'finance_accounting',
      'investment_assets',
      'bank_reconciliation',
      'reports',
    ],
  },
  {
    id: 'customers_store',
    en: 'Customers & Storefront',
    ta: 'வாடிக்கையாளர் & தளம்',
    items: ['customers_loyalty', 'customer_website'],
  },
  {
    id: 'workforce',
    en: 'Workforce & Facilities',
    ta: 'பணியாளர் & வசதிகள்',
    items: [
      'employees_attendance',
      'cctv_vision',
      'workforce_intelligence',
      'energy_management',
      'equipment_maintenance',
      'housekeeping',
    ],
  },
  {
    id: 'governance',
    en: 'Governance & Integration',
    ta: 'நிர்வாகம் & இணைப்பு மையம்',
    items: [
      'compliance_licences',
      'branch_management',
      'franchise_management',
      'integration_control',
      'backup_recovery',
      'self_healing',
      'system_admin',
    ],
  },
];

export const MODULE_LABELS: Record<ModuleId, { en: string; ta: string }> = {
  executive_dashboard: { en: 'Executive Dashboard', ta: 'நிர்வாக முகப்பு' },
  pos_billing: { en: 'POS & Billing', ta: 'விற்பனை & பில்லிங்' },
  orders_kitchen: { en: 'Orders & Kitchen', ta: 'ஆர்டர்கள் & சமையலறை' },
  shift_cash: { en: 'Shift & Cash', ta: 'ஷிப்ட் & பணம்' },
  petty_cash: { en: 'Petty Cash', ta: 'சில்லறை பணம்' },
  daily_expenses: { en: 'Daily Expenses', ta: 'தினசரி செலவுகள்' },
  inventory: { en: 'Inventory (FIFO)', ta: 'சரக்கு இருப்பு' },
  procurement: { en: 'Procurement', ta: 'கொள்முதல்' },
  suppliers: { en: 'Suppliers', ta: 'விநியோகஸ்தர்கள்' },
  recipes_production: { en: 'Recipes, SOP & Production', ta: 'செய்முறை, SOP & தயாரிப்பு' },
  menu_engineering: { en: 'Menu Engineering', ta: 'மெனு பொறியியல்' },
  finance_accounting: { en: 'Finance & Accounting', ta: 'நிதி & கணக்கியல்' },
  investment_assets: { en: 'Investment & Assets', ta: 'முதலீடு & சொத்துக்கள்' },
  bank_reconciliation: { en: 'Bank Reconciliation', ta: 'வங்கி சமரசம்' },
  customers_loyalty: { en: 'Customers & Loyalty', ta: 'வாடிக்கையாளர் விசுவாசம்' },
  marketing_intelligence: { en: 'Paanagam Intelligence', ta: 'பானகம் நுண்ணறிவு' },
  google_analytics: { en: 'Google Analytics', ta: 'கூகுள் அனலிட்டிக்ஸ்' },
  ai_advisor: { en: 'Paanagam AI Advisor', ta: 'AI வணிக ஆலோசகர்' },
  employees_attendance: { en: 'Employees, Training & Payroll', ta: 'பணியாளர், பயிற்சி & சம்பளம்' },
  cctv_vision: { en: 'CCTV & Vision AI', ta: 'சிசிடிவி & பார்வை AI' },
  workforce_intelligence: { en: 'Workforce AI', ta: 'பணியாளர் திறன்' },
  energy_management: { en: 'Energy AI', ta: 'மின்சார மேலாண்மை' },
  equipment_maintenance: { en: 'Equipment & Maintenance', ta: 'உபகரண பராமரிப்பு' },
  housekeeping: { en: 'Housekeeping & Checklists', ta: 'தூய்மை & சரிபார்ப்பு' },
  compliance_licences: { en: 'Compliance & Licences', ta: 'உரிமம் & இணக்கம்' },
  branch_management: { en: 'Branch Management', ta: 'கிளை மேலாண்மை' },
  franchise_management: { en: 'Franchise Management', ta: 'பிரான்சைஸ் நிர்வாகம்' },
  reports: { en: 'Reports & Exports', ta: 'அறிக்கைகள்' },
  integration_control: { en: 'Ecosystem Integration Hub', ta: 'இணைப்பு மையம்' },
  backup_recovery: { en: 'Backup & Recovery', ta: 'காப்புப்பிரதி' },
  self_healing: { en: 'Self-Healing Centre', ta: 'சுய-சீரமைப்பு' },
  system_admin: { en: 'System Admin', ta: 'அமைப்பு நிர்வாகம்' },
  customer_website: { en: 'Customer Storefront', ta: 'வாடிக்கையாளர் தளம்' },
};

export const UI_COPY: Record<Language, Record<string, string>> = {
  en: {
    brandName: 'Paanagam Cafe',
    osTitle: 'Paanagam Business OS',
    tagline: 'Kaapiyum Kadhaiyum · Valayapatty, Namakkal',
    online: 'Online · Synced',
    offline: 'Offline Mode · Local Outbox Active',
    switchLang: 'தமிழ்',
    completeSale: 'Complete Sale',
    printReceipt: 'Print Receipt',
    downloadPdf: 'Download PDF',
    sendWhatsApp: 'Send WhatsApp Receipt',
    printAndWhatsApp: 'Print & Send WhatsApp',
    skipReceipt: 'Skip Receipt',
    blindShiftNotice:
      'Blind Closing Active: Expected cash & sales totals are strictly concealed from cashier view.',
    signOut: 'Switch Role / Sign Out',
  },
  ta: {
    brandName: 'பானகம் கஃபே',
    osTitle: 'பானகம் வணிக அமைப்பு',
    tagline: 'காபியும் கதையும் · வளையப்பட்டி, நாமக்கல்',
    online: 'இணைப்பில் உள்ளது',
    offline: 'இணையம் இல்லை · உள்ளூர் சேமிப்பு',
    switchLang: 'English',
    completeSale: 'விற்பனையை முடிக்கவும்',
    printReceipt: 'ரசீது அச்சிடு',
    downloadPdf: 'PDF பதிவிறக்கு',
    sendWhatsApp: 'வாட்ஸ்அப் ரசீது அனுப்பு',
    printAndWhatsApp: 'அச்சிடு & வாட்ஸ்அப் அனுப்பு',
    skipReceipt: 'ரசீது தவிர்க்கவும்',
    blindShiftNotice:
      'குருட்டு ஷிப்ட் மூடல்: எதிர்பார்க்கப்படும் பண இருப்பு மற்றும் மொத்த விற்பனை காசாளருக்கு மறைக்கப்பட்டுள்ளது.',
    signOut: 'பங்கு மாற்றம் / வெளியேறு',
  },
};

export function labelModule(id: ModuleId, lang: Language): string {
  return MODULE_LABELS[id]?.[lang] ?? id;
}

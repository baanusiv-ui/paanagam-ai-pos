export interface DemoDaySummary {
  date: string;
  dayName: string;
  totalSalesInr: number;
  ordersCount: number;
  dineInCount: number;
  takeawayCount: number;
  deliveryCount: number;
  expensesInr: number;
  ingredientPurchasesInr: number;
  topSellingItem: string;
  customerSatisfactionScore: number; // out of 5
}

export interface DemoReviewItem {
  id: string;
  platform: 'Google' | 'Facebook';
  author: string;
  rating: number; // 1 to 5
  date: string;
  commentEn: string;
  commentTa: string;
  branch: string;
}

export interface DemoStockItem {
  name: string;
  nameTa: string;
  category: string;
  currentStockQty: number;
  unit: string;
  reorderLevel: number;
  estimatedCostPerUnitInr: number;
}

export interface DemoChatDataset {
  cafeName: string;
  location: string;
  periodDays: number;
  summaryMetrics: {
    totalRevenueInr: number;
    totalOrders: number;
    totalExpensesInr: number;
    totalIngredientPurchasesInr: number;
    netOperatingProfitInr: number;
    averageDailySalesInr: number;
    averageGoogleRating: number;
    averageFacebookRating: number;
  };
  dailyRecords: DemoDaySummary[];
  stockItems: DemoStockItem[];
  googleReviews: DemoReviewItem[];
  facebookReviews: DemoReviewItem[];
}

export const PAANAGAM_DEMO_DATASET: DemoChatDataset = {
  cafeName: "Paanagam Cafe & Heritage Bar",
  location: "Valayapatty, Namakkal District, Tamil Nadu",
  periodDays: 30,
  summaryMetrics: {
    totalRevenueInr: 784500,
    totalOrders: 3120,
    totalExpensesInr: 215000,
    totalIngredientPurchasesInr: 295000,
    netOperatingProfitInr: 274500,
    averageDailySalesInr: 26150,
    averageGoogleRating: 4.6,
    averageFacebookRating: 4.5,
  },
  dailyRecords: [
    { date: "2026-10-28", dayName: "Wednesday", totalSalesInr: 24500, ordersCount: 98, dineInCount: 52, takeawayCount: 30, deliveryCount: 16, expensesInr: 6500, ingredientPurchasesInr: 9200, topSellingItem: "Karupatti Filter Coffee", customerSatisfactionScore: 4.7 },
    { date: "2026-10-29", dayName: "Thursday", totalSalesInr: 25100, ordersCount: 102, dineInCount: 55, takeawayCount: 31, deliveryCount: 16, expensesInr: 7200, ingredientPurchasesInr: 8500, topSellingItem: "Traditional Paanagam", customerSatisfactionScore: 4.6 },
    { date: "2026-10-30", dayName: "Friday", totalSalesInr: 28900, ordersCount: 118, dineInCount: 64, takeawayCount: 36, deliveryCount: 18, expensesInr: 8100, ingredientPurchasesInr: 12400, topSellingItem: "Kumbakonam Degree Coffee", customerSatisfactionScore: 4.8 },
    { date: "2026-10-31", dayName: "Saturday", totalSalesInr: 34200, ordersCount: 142, dineInCount: 78, takeawayCount: 42, deliveryCount: 22, expensesInr: 9500, ingredientPurchasesInr: 15100, topSellingItem: "Ragi Mutton Soup & Tiffin", customerSatisfactionScore: 4.9 },
    { date: "2026-11-01", dayName: "Sunday", totalSalesInr: 36800, ordersCount: 156, dineInCount: 88, takeawayCount: 44, deliveryCount: 24, expensesInr: 10200, ingredientPurchasesInr: 16800, topSellingItem: "Karupatti Mysurpa & Coffee", customerSatisfactionScore: 4.8 },
    { date: "2026-11-02", dayName: "Monday", totalSalesInr: 22400, ordersCount: 89, dineInCount: 48, takeawayCount: 27, deliveryCount: 14, expensesInr: 5800, ingredientPurchasesInr: 7100, topSellingItem: "Karupatti Filter Coffee", customerSatisfactionScore: 4.5 },
    { date: "2026-11-03", dayName: "Tuesday", totalSalesInr: 23100, ordersCount: 94, dineInCount: 50, takeawayCount: 30, deliveryCount: 14, expensesInr: 6100, ingredientPurchasesInr: 8200, topSellingItem: "Traditional Paanagam", customerSatisfactionScore: 4.6 },
    { date: "2026-11-04", dayName: "Wednesday", totalSalesInr: 24000, ordersCount: 97, dineInCount: 52, takeawayCount: 31, deliveryCount: 14, expensesInr: 6400, ingredientPurchasesInr: 9000, topSellingItem: "Karupatti Filter Coffee", customerSatisfactionScore: 4.7 },
    { date: "2026-11-05", dayName: "Thursday", totalSalesInr: 24800, ordersCount: 101, dineInCount: 54, takeawayCount: 32, deliveryCount: 15, expensesInr: 6900, ingredientPurchasesInr: 8800, topSellingItem: "Kumbakonam Degree Coffee", customerSatisfactionScore: 4.6 },
    { date: "2026-11-06", dayName: "Friday", totalSalesInr: 29500, ordersCount: 122, dineInCount: 66, takeawayCount: 38, deliveryCount: 18, expensesInr: 8300, ingredientPurchasesInr: 13200, topSellingItem: "Traditional Paanagam", customerSatisfactionScore: 4.8 },
    { date: "2026-11-07", dayName: "Saturday", totalSalesInr: 35100, ordersCount: 148, dineInCount: 82, takeawayCount: 44, deliveryCount: 22, expensesInr: 9800, ingredientPurchasesInr: 16000, topSellingItem: "Ragi Mutton Soup & Tiffin", customerSatisfactionScore: 4.9 },
    { date: "2026-11-08", dayName: "Sunday", totalSalesInr: 37900, ordersCount: 162, dineInCount: 92, takeawayCount: 46, deliveryCount: 24, expensesInr: 10500, ingredientPurchasesInr: 17500, topSellingItem: "Karupatti Filter Coffee", customerSatisfactionScore: 4.9 },
    { date: "2026-11-09", dayName: "Monday", totalSalesInr: 22900, ordersCount: 92, dineInCount: 50, takeawayCount: 28, deliveryCount: 14, expensesInr: 5900, ingredientPurchasesInr: 7500, topSellingItem: "Traditional Paanagam", customerSatisfactionScore: 4.5 },
    { date: "2026-11-10", dayName: "Tuesday", totalSalesInr: 23500, ordersCount: 95, dineInCount: 51, takeawayCount: 30, deliveryCount: 14, expensesInr: 6200, ingredientPurchasesInr: 8100, topSellingItem: "Karupatti Filter Coffee", customerSatisfactionScore: 4.6 },
    { date: "2026-11-11", dayName: "Wednesday", totalSalesInr: 24200, ordersCount: 98, dineInCount: 53, takeawayCount: 31, deliveryCount: 14, expensesInr: 6500, ingredientPurchasesInr: 9100, topSellingItem: "Kumbakonam Degree Coffee", customerSatisfactionScore: 4.7 },
    { date: "2026-11-12", dayName: "Thursday", totalSalesInr: 25000, ordersCount: 102, dineInCount: 55, takeawayCount: 32, deliveryCount: 15, expensesInr: 7000, ingredientPurchasesInr: 8900, topSellingItem: "Traditional Paanagam", customerSatisfactionScore: 4.6 },
    { date: "2026-11-13", dayName: "Friday", totalSalesInr: 30100, ordersCount: 125, dineInCount: 68, takeawayCount: 39, deliveryCount: 18, expensesInr: 8500, ingredientPurchasesInr: 13800, topSellingItem: "Ragi Mutton Soup & Tiffin", customerSatisfactionScore: 4.8 },
    { date: "2026-11-14", dayName: "Saturday", totalSalesInr: 35800, ordersCount: 151, dineInCount: 84, takeawayCount: 45, deliveryCount: 22, expensesInr: 10000, ingredientPurchasesInr: 16500, topSellingItem: "Karupatti Filter Coffee", customerSatisfactionScore: 4.9 },
    { date: "2026-11-15", dayName: "Sunday", totalSalesInr: 38500, ordersCount: 165, dineInCount: 94, takeawayCount: 47, deliveryCount: 24, expensesInr: 10800, ingredientPurchasesInr: 18000, topSellingItem: "Traditional Paanagam", customerSatisfactionScore: 4.9 },
    { date: "2026-11-16", dayName: "Monday", totalSalesInr: 23200, ordersCount: 94, dineInCount: 51, takeawayCount: 29, deliveryCount: 14, expensesInr: 6000, ingredientPurchasesInr: 7600, topSellingItem: "Karupatti Filter Coffee", customerSatisfactionScore: 4.5 },
    { date: "2026-11-17", dayName: "Tuesday", totalSalesInr: 23800, ordersCount: 96, dineInCount: 52, takeawayCount: 30, deliveryCount: 14, expensesInr: 6300, ingredientPurchasesInr: 8300, topSellingItem: "Kumbakonam Degree Coffee", customerSatisfactionScore: 4.6 },
    { date: "2026-11-18", dayName: "Wednesday", totalSalesInr: 24500, ordersCount: 99, dineInCount: 53, takeawayCount: 31, deliveryCount: 15, expensesInr: 6600, ingredientPurchasesInr: 9300, topSellingItem: "Traditional Paanagam", customerSatisfactionScore: 4.7 },
    { date: "2026-11-19", dayName: "Thursday", totalSalesInr: 25300, ordersCount: 103, dineInCount: 56, takeawayCount: 32, deliveryCount: 15, expensesInr: 7100, ingredientPurchasesInr: 9000, topSellingItem: "Karupatti Filter Coffee", customerSatisfactionScore: 4.6 },
    { date: "2026-11-20", dayName: "Friday", totalSalesInr: 30800, ordersCount: 128, dineInCount: 70, takeawayCount: 40, deliveryCount: 18, expensesInr: 8700, ingredientPurchasesInr: 14200, topSellingItem: "Ragi Mutton Soup & Tiffin", customerSatisfactionScore: 4.8 },
    { date: "2026-11-21", dayName: "Saturday", totalSalesInr: 36500, ordersCount: 154, dineInCount: 86, takeawayCount: 46, deliveryCount: 22, expensesInr: 10200, ingredientPurchasesInr: 17000, topSellingItem: "Traditional Paanagam", customerSatisfactionScore: 4.9 },
    { date: "2026-11-22", dayName: "Sunday", totalSalesInr: 39200, ordersCount: 168, dineInCount: 96, takeawayCount: 48, deliveryCount: 24, expensesInr: 11000, ingredientPurchasesInr: 18500, topSellingItem: "Karupatti Filter Coffee", customerSatisfactionScore: 4.9 },
    { date: "2026-11-23", dayName: "Monday", totalSalesInr: 23500, ordersCount: 95, dineInCount: 52, takeawayCount: 29, deliveryCount: 14, expensesInr: 6100, ingredientPurchasesInr: 7800, topSellingItem: "Traditional Paanagam", customerSatisfactionScore: 4.5 },
    { date: "2026-11-24", dayName: "Tuesday", totalSalesInr: 24100, ordersCount: 98, dineInCount: 53, takeawayCount: 31, deliveryCount: 14, expensesInr: 6400, ingredientPurchasesInr: 8500, topSellingItem: "Karupatti Filter Coffee", customerSatisfactionScore: 4.6 },
    { date: "2026-11-25", dayName: "Wednesday", totalSalesInr: 24800, ordersCount: 100, dineInCount: 54, takeawayCount: 31, deliveryCount: 15, expensesInr: 6700, ingredientPurchasesInr: 9500, topSellingItem: "Kumbakonam Degree Coffee", customerSatisfactionScore: 4.7 },
    { date: "2026-11-26", dayName: "Thursday", totalSalesInr: 25600, ordersCount: 104, dineInCount: 56, takeawayCount: 33, deliveryCount: 15, expensesInr: 7200, ingredientPurchasesInr: 9200, topSellingItem: "Traditional Paanagam", customerSatisfactionScore: 4.7 },
  ],
  stockItems: [
    { name: "Karupatti (Palm Jaggery)", nameTa: "கருப்பட்டி", category: "Raw Material", currentStockQty: 85, unit: "kg", reorderLevel: 25, estimatedCostPerUnitInr: 140 },
    { name: "Coffee Beans (Chicory Blend)", nameTa: "காபி கொட்டை", category: "Raw Material", currentStockQty: 42, unit: "kg", reorderLevel: 15, estimatedCostPerUnitInr: 380 },
    { name: "Country Cow Milk", nameTa: "நாட்டு பசு பால்", category: "Raw Material", currentStockQty: 120, unit: "l", reorderLevel: 40, estimatedCostPerUnitInr: 60 },
    { name: "Ragi Flour", nameTa: "கேழ்வரகு மாவு", category: "Raw Material", currentStockQty: 65, unit: "kg", reorderLevel: 20, estimatedCostPerUnitInr: 45 },
    { name: "Mutton Bone-In", nameTa: "ஆட்டிறைச்சி", category: "Raw Material", currentStockQty: 18, unit: "kg", reorderLevel: 10, estimatedCostPerUnitInr: 650 },
    { name: "Sesame Oil", nameTa: "நல்லெண்ணெய்", category: "Consumable", currentStockQty: 30, unit: "l", reorderLevel: 10, estimatedCostPerUnitInr: 220 },
    { name: "Dry Ginger (Chukku)", nameTa: "சுக்கு", category: "Raw Material", currentStockQty: 12, unit: "kg", reorderLevel: 5, estimatedCostPerUnitInr: 320 },
    { name: "Cardamom", nameTa: "ஏலக்காய்", category: "Raw Material", currentStockQty: 5, unit: "kg", reorderLevel: 2, estimatedCostPerUnitInr: 1800 },
    { name: "Paper Cups (8oz)", nameTa: "பேப்பர் கோப்பைகள்", category: "Packaging", currentStockQty: 1800, unit: "nos", reorderLevel: 500, estimatedCostPerUnitInr: 1.5 },
    { name: "Eco Leaf Plates", nameTa: "மஞ்சள் இலை தட்டுகள்", category: "Packaging", currentStockQty: 950, unit: "nos", reorderLevel: 300, estimatedCostPerUnitInr: 3.0 },
    { name: "Country Sugar", nameTa: "நாட்டு சர்க்கரை", category: "Raw Material", currentStockQty: 50, unit: "kg", reorderLevel: 15, estimatedCostPerUnitInr: 55 },
    { name: "Tamarind", nameTa: "புளி", category: "Raw Material", currentStockQty: 25, unit: "kg", reorderLevel: 8, estimatedCostPerUnitInr: 120 },
    { name: "Black Pepper", nameTa: "மிளகு", category: "Raw Material", currentStockQty: 8, unit: "kg", reorderLevel: 3, estimatedCostPerUnitInr: 750 },
    { name: "Ghee (A2 Cow)", nameTa: "சுத்தமான நெய்", category: "Raw Material", currentStockQty: 22, unit: "l", reorderLevel: 8, estimatedCostPerUnitInr: 680 },
    { name: "Wheat Flour", nameTa: "கோதுமை மாவு", category: "Raw Material", currentStockQty: 75, unit: "kg", reorderLevel: 25, estimatedCostPerUnitInr: 40 },
  ],
  googleReviews: [
    { id: "g1", platform: "Google", author: "Karthik R.", rating: 5, date: "2026-11-25", commentEn: "Amazing traditional filter coffee and karupatti sweets. Authentic taste of rural Tamil Nadu right here in Valayapatty!", commentTa: "அற்புதமான பாரம்பரிய ஃபில்டர் காபி மற்றும் கருப்பட்டி இனிப்புகள். வளையப்பட்டியில் கிராமத்து அசல் சுவை!", branch: "Valayapatty Main" },
    { id: "g2", platform: "Google", author: "Priya S.", rating: 5, date: "2026-11-24", commentEn: "The traditional Paanagam drink is so refreshing and cooling. Excellent hygiene and friendly staff.", commentTa: "பாரம்பரிய பானகம் மிகவும் புத்துணர்ச்சியாகவும் குளிர்ச்சியாகவும் உள்ளது. சிறந்த தூய்மை மற்றும் நட்பு பணியாளர்கள்.", branch: "Valayapatty Main" },
    { id: "g3", platform: "Google", author: "Murugan V.", rating: 4, date: "2026-11-22", commentEn: "Good ragi soup and tiffin items. Parking can be crowded on weekends but service is fast.", commentTa: "நல்ல கேழ்வரகு சூப் மற்றும் டிபன் வகைகள். வார இறுதி நாட்களில் பார்க்கிங் கூட்டமாக இருக்கலாம் ஆனால் சேவை விரைவானது.", branch: "Valayapatty Main" },
    { id: "g4", platform: "Google", author: "Anitha M.", rating: 5, date: "2026-11-20", commentEn: "Love the ambiance with teak wood and brass vessels. Best place for evening snacks with family.", commentTa: "தேக்கு மர மற்றும் வெண்கல பாத்திரங்களுடன் கூடிய சூழல் மிகவும் பிடிக்கும். குடும்பத்துடன் மாலை சிற்றுண்டிக்கு சிறந்த இடம்.", branch: "Valayapatty Main" },
    { id: "g5", platform: "Google", author: "Senthil K.", rating: 4, date: "2026-11-18", commentEn: "Authentic Kumbakonam degree coffee flavor. Slightly pricey compared to tea stalls but worth the quality.", commentTa: "அசல் கும்பகோணம் டிகிரி காபி சுவை. டீ கடைகளை விட சற்று விலை அதிகம் என்றாலும் தரத்திற்கு தகுந்தது.", branch: "Valayapatty Main" },
    { id: "g6", platform: "Google", author: "Deepika R.", rating: 5, date: "2026-11-15", commentEn: "Cleanest cafe in Namakkal district. The WhatsApp digital receipt feature is super convenient.", commentTa: "நாமக்கல் மாவட்டத்தின் மிக தூய்மையான சிற்றுண்டிச்சாலை. வாட்ஸ்அப் டிஜிட்டல் ரசீது வசதி மிகவும் வசதியானது.", branch: "Valayapatty Main" },
    { id: "g7", platform: "Google", author: "Ramesh P.", rating: 3, date: "2026-11-12", commentEn: "Coffee was good but waiting time was 15 minutes during peak evening rush.", commentTa: "காபி நன்றாக இருந்தது ஆனால் மாலை நேர கூட்ட நெரிசலில் 15 நிமிடங்கள் காத்திருக்க வேண்டியிருந்தது.", branch: "Valayapatty Main" },
    { id: "g8", platform: "Google", author: "Viji N.", rating: 5, date: "2026-11-10", commentEn: "Best karupatti mysurpa I've ever tasted! Will definitely visit again.", commentTa: "நான் இதுவரை சுவைத்ததில் மிகச் சிறந்த கருப்பட்டி மைசூர்பா! நிச்சயமாக மீண்டும் வருவேன்.", branch: "Valayapatty Main" },
    { id: "g9", platform: "Google", author: "Prabhu G.", rating: 4, date: "2026-11-08", commentEn: "Nice heritage theme. Good spot for travelers on Namakkal highway.", commentTa: "நல்ல பாரம்பரிய தீம். நாமக்கல் நெடுஞ்சாலையில் பயணம் செய்வோருக்கு நல்ல ஓய்வு இடம்.", branch: "Valayapatty Main" },
    { id: "g10", platform: "Google", author: "Meena K.", rating: 5, date: "2026-11-05", commentEn: "Very hygienic preparation visible through CCTV and glass kitchen. Impressed!", commentTa: "CCTV மற்றும் கண்ணாடி சமையலறை மூலம் மிகத் தூய்மையான தயாரிப்பு. மிகவும் ஈர்க்கிறது!", branch: "Valayapatty Main" },
    { id: "g11", platform: "Google", author: "Sundar B.", rating: 4, date: "2026-11-03", commentEn: "Great tea and snacks. Try their special ginger jaggery tea.", commentTa: "சிறந்த தேநீர் மற்றும் சிற்றுண்டிகள். அவர்களின் சிறப்பு இஞ்சி வெல்லம் தேநீர் முயற்சிக்கவும்.", branch: "Valayapatty Main" },
    { id: "g12", platform: "Google", author: "Lakshmi T.", rating: 5, date: "2026-11-01", commentEn: "Traditional recipes made with pure unrefined palm jaggery. Healthy and tasty.", commentTa: "தூய்மையான பதநீர் கருப்பட்டியால் தயாரிக்கப்பட்ட பாரம்பரிய சமையல். ஆரோக்கியமான மற்றும் சுவையான.", branch: "Valayapatty Main" },
    { id: "g13", platform: "Google", author: "Kavitha R.", rating: 3, date: "2026-10-30", commentEn: "Tables were not cleared quickly enough on Sunday evening.", commentTa: "ஞாயிற்றுக்கிழமை மாலை நேரத்தில் மேசைகள் உடனடியாக சுத்தம் செய்யப்படவில்லை.", branch: "Valayapatty Main" },
    { id: "g14", platform: "Google", author: "Bala S.", rating: 5, date: "2026-10-28", commentEn: "Superb taste and excellent customer service by the cashier team.", commentTa: "அற்புதமான சுவை மற்றும் காசாளர் குழுவினரின் சிறந்த வாடிக்கையாளர் சேவை.", branch: "Valayapatty Main" },
    { id: "g15", platform: "Google", author: "Naveen M.", rating: 4, date: "2026-10-25", commentEn: "Good atmosphere. Traditional music playing in background adds great value.", commentTa: "நல்ல சூழ்நிலை. பின்னணியில் இசைக்கப்படும் பாரம்பரிய இசை கூடுதல் மதிப்பு அளிக்கிறது.", branch: "Valayapatty Main" },
  ],
  facebookReviews: [
    { id: "f1", platform: "Facebook", author: "Selvam Perumal", rating: 5, date: "2026-11-26", commentEn: "Namma Valayapatty la ippadi oru nalla cafe vandhadhu romba magizhchi. Filter coffee super!", commentTa: "நம்ம வளையப்பட்டியில இப்படி ஒரு நல்ல கபே வந்தது ரொம்ப மகிழ்ச்சி. ஃபில்டர் காபி சூப்பர்!", branch: "Valayapatty Main" },
    { id: "f2", platform: "Facebook", author: "Gayathri Devi", rating: 5, date: "2026-11-25", commentEn: "Paanagam drink is pure health in a cup. Kids loved the palm jaggery sweets.", commentTa: "பானகம் ஒரு கப் ஆரோக்கியம். குழந்தைகளுக்கு கருப்பட்டி இனிப்புகள் ரொம்ப பிடிச்சிருந்தது.", branch: "Valayapatty Main" },
    { id: "f3", platform: "Facebook", author: "Manikandan E.", rating: 4, date: "2026-11-23", commentEn: "Clean tables, polite staff and wonderful aroma of roasted coffee beans.", commentTa: "சுத்தமான மேசைகள், கனிவான பணியாளர்கள் மற்றும் வறுத்த காபி கொட்டைகளின் அற்புதமான வாசனை.", branch: "Valayapatty Main" },
    { id: "f4", platform: "Facebook", author: "Revathi K.", rating: 5, date: "2026-11-21", commentEn: "Best place for evening tea in Namakkal. Very traditional and neat.", commentTa: "நாமக்களில் மாலை நேர தேநீருக்கு சிறந்த இடம். மிகவும் பாரம்பரியமான மற்றும் சுத்தமான.", branch: "Valayapatty Main" },
    { id: "f5", platform: "Facebook", author: "Anand Kumar", rating: 4, date: "2026-11-19", commentEn: "Good quality ingredients used. You can feel the natural taste without white sugar.", commentTa: "நல்ல தரமான பொருட்கள் பயன்படுத்தப்படுகின்றன. வெள்ளை சர்க்கரை இல்லாமல் இயற்கையான சுவையை உணரலாம்.", branch: "Valayapatty Main" },
    { id: "f6", platform: "Facebook", author: "Divya Bharathi", rating: 5, date: "2026-11-16", commentEn: "The ragi soup gave such warmth on a rainy evening. Highly recommended!", commentTa: "மழைக்கால மாலையில் கேழ்வரகு சூப் அருமையான கதகதப்பை தந்தது. மிகவும் பரிந்துரைக்கிறேன்!", branch: "Valayapatty Main" },
    { id: "f7", platform: "Facebook", author: "Saravanan P.", rating: 3, date: "2026-11-14", commentEn: "Decent food but need more seating capacity during peak hours.", commentTa: "தரமான உணவு ஆனால் உச்ச நேரங்களில் கூடுதல் அமரும் வசதி தேவை.", branch: "Valayapatty Main" },
    { id: "f8", platform: "Facebook", author: "Kirthika V.", rating: 5, date: "2026-11-11", commentEn: "Superb hospitality! Got my digital receipt instantly on WhatsApp.", commentTa: "அற்புதமான விருந்தோம்பல்! வாட்ஸ்அப்பில் உடனடியாக டிஜிட்டல் ரசீது கிடைத்தது.", branch: "Valayapatty Main" },
    { id: "f9", platform: "Facebook", author: "Tamilselvan M.", rating: 4, date: "2026-11-09", commentEn: "Traditional drinks like paanagam and nannari sharbath are very authentic.", commentTa: "பானகம் மற்றும் நன்னாரி சர்பத் போன்ற பாரம்பரிய பானங்கள் மிகவும் அசல்.", branch: "Valayapatty Main" },
    { id: "f10", platform: "Facebook", author: "Meenakshi S.", rating: 5, date: "2026-11-07", commentEn: "Very neat restrooms and clean dining area. Kudos to management.", commentTa: "மிகவும் சுத்தமான கழிப்பறைகள் மற்றும் சுத்தமான உணவு உண்ணும் பகுதி. மேலாண்மைக்கு வாழ்த்துகள்.", branch: "Valayapatty Main" },
    { id: "f11", platform: "Facebook", author: "Kishore R.", rating: 4, date: "2026-11-04", commentEn: "Great place to hang out with friends for evening snacks and filter coffee.", commentTa: "நண்பர்களுடன் மாலை சிற்றுண்டி மற்றும் ஃபில்டர் காபி குடிக்க சிறந்த இடம்.", branch: "Valayapatty Main" },
    { id: "f12", platform: "Facebook", author: "Bhuvaneshwari N.", rating: 5, date: "2026-11-02", commentEn: "Absolute bliss! The karupatti sweets taste just like our grandmother made.", commentTa: "அருமையான சுவை! கருப்பட்டி இனிப்புகள் எங்கள் பாட்டி செய்ததை போலவே சுவையாக இருக்கிறது.", branch: "Valayapatty Main" },
    { id: "f13", platform: "Facebook", author: "Ganesh V.", rating: 3, date: "2026-10-31", commentEn: "Slightly crowded on Saturday night, but coffee made up for it.", commentTa: "சனி இரவு சற்று கூட்டம் அதிகமாக இருந்தது, ஆனால் காபி அதை சரிசெய்தது.", branch: "Valayapatty Main" },
    { id: "f14", platform: "Facebook", author: "Shanthi M.", rating: 5, date: "2026-10-29", commentEn: "Pure organic palm jaggery used. Felt very healthy after drinking their coffee.", commentTa: "தூய்மையான இயற்கை பனை கருப்பட்டி பயன்படுத்தப்படுகிறது. அவர்களின் காபி குடித்த பிறகு மிகவும் ஆரோக்கியமாக உணர்ந்தேன்.", branch: "Valayapatty Main" },
    { id: "f15", platform: "Facebook", author: "Venkatesh P.", rating: 4, date: "2026-10-26", commentEn: "Very nice initiative to promote traditional Tamil Nadu heritage beverages.", commentTa: "தமிழ்நாடு பாரம்பரிய பானங்களை ஊக்குவிக்க இது ஒரு மிகச் சிறந்த முயற்சி.", branch: "Valayapatty Main" },
  ],
};

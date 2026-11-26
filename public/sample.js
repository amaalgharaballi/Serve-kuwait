const DAY = 86_400_000;
const now = Date.now();
const SAMPLE_PHONE = "00000000";

function sampleAd(id, kind, category, jobTitle, area, salary, posterName, description, daysAgo, extra = {}) {
  return {
    id,
    is_sample: true,
    kind,
    lang: "en",
    category,
    job_title: jobTitle,
    title: jobTitle,
    area,
    salary,
    poster_name: posterName,
    description,
    benefits: [],
    can_transfer: null,
    residency_title: null,
    age: null,
    whatsapp: SAMPLE_PHONE,
    created_at: new Date(now - daysAgo * DAY).toISOString(),
    expires_at: new Date(now + 30 * DAY).toISOString(),
    featured: false,
    hidden: false,
    ...extra
  };
}

export const SAMPLE_ADS = [
  sampleAd("sample-job-01", "hiring", "cafe", "Barista", "Salmiya", 280, "Example Coffee House", "Prepare espresso drinks, keep the counter tidy, and help with opening shifts. Café experience preferred.", 0.2, { benefits: ["food"] }),
  sampleAd("sample-job-02", "hiring", "kitchen", "Line cook", "Hawalli", 260, "Sample Kitchen", "Prepare lunch service in a busy casual kitchen. Two years of grill or fryer experience preferred.", 0.5, { benefits: ["accommodation", "food"] }),
  sampleAd("sample-job-03", "hiring", "service_crew", "Restaurant server", "Mahboula", 210, "Sample Garden Restaurant", "Welcome guests, take orders, and support table service during evening shifts.", 0.8, { benefits: ["transport"] }),
  sampleAd("sample-job-04", "hiring", "shop_sales", "Shop sales assistant", "Farwaniya", 230, "Sample Corner Market", "Help customers, restock shelves, and assist with the daily till close.", 1.1),
  sampleAd("sample-job-05", "hiring", "cleaning", "Office cleaner", "Sharq", 170, "Sample Facilities Team", "Clean office floors and shared areas on a morning schedule. Training provided.", 1.4, { benefits: ["accommodation"] }),
  sampleAd("sample-job-06", "hiring", "salon", "Hair stylist", "Jabriya", 320, "Sample Salon Studio", "Provide cuts and styling for a mixed walk-in and appointment schedule.", 1.8),
  sampleAd("sample-job-07", "hiring", "cafe", "Juice bar crew member", "Mishref", 200, "Sample Citrus Café", "Prepare fresh juices and desserts, maintain food-safety routines, and support weekend shifts.", 2.2, { benefits: ["food"] }),
  sampleAd("sample-job-08", "hiring", "kitchen", "Bakery assistant", "Kuwait City", 240, "Sample Oven Bakery", "Portion dough, prepare trays, and keep the work area clean during early shifts.", 2.6),
  sampleAd("sample-worker-01", "seeking", "cafe", "Barista", "Salmiya", 300, "Sample worker · Alex", "Four years preparing espresso drinks and handling a busy café counter. Available for morning or evening shifts.", 0.3, { age: 29, can_transfer: "ready", residency_title: "Barista" }),
  sampleAd("sample-worker-02", "seeking", "kitchen", "Cook", "Farwaniya", 290, "Sample worker · Rafi", "Experienced in South Asian home-style meals, prep work, and keeping a clean kitchen.", 0.7, { age: 35, can_transfer: "ready", residency_title: "Cook" }),
  sampleAd("sample-worker-03", "seeking", "service_crew", "Restaurant server", "Hawalli", 220, "Sample worker · Mia", "Three years of table service, order taking, and cashier support. Comfortable with busy dinner shifts.", 1, { age: 27, can_transfer: "needs_release", residency_title: "Server" }),
  sampleAd("sample-worker-04", "seeking", "shop_sales", "Sales assistant", "Kuwait City", 250, "Sample worker · Sam", "Retail experience with customer service, stock counts, and point-of-sale systems.", 1.3, { age: 31, can_transfer: "ready", residency_title: "Sales assistant" }),
  sampleAd("sample-worker-05", "seeking", "cleaning", "Cleaner", "Jleeb Al-Shuyoukh", 160, "Sample worker · Noor", "Five years cleaning offices and shared buildings. Available for a day shift.", 1.7, { age: 38, can_transfer: "unknown", residency_title: "Cleaner" }),
  sampleAd("sample-worker-06", "seeking", "salon", "Hair stylist", "Jabriya", 350, "Sample worker · Lina", "Salon stylist with experience in haircuts, blow-drying, and client appointments.", 2, { age: 30, can_transfer: "ready", residency_title: "Hair stylist" }),
  sampleAd("sample-worker-07", "seeking", "kitchen", "Kitchen helper", "Mahboula", 190, "Sample worker · Imran", "Reliable kitchen helper with experience in dishwashing, vegetable prep, and closing cleanup.", 2.4, { age: 26, can_transfer: "needs_release", residency_title: "Kitchen helper" }),
  sampleAd("sample-worker-08", "seeking", "service_crew", "Cashier", "Salmiya", 210, "Sample worker · Bea", "Restaurant cashier with experience balancing tills and helping guests in English and Filipino.", 2.8, { age: 28, can_transfer: "ready", residency_title: "Cashier" })
];

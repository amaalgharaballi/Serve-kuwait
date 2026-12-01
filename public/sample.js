const DAY = 86_400_000;
const now = Date.now();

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
    whatsapp: null,
    created_at: new Date(now - daysAgo * DAY).toISOString(),
    expires_at: new Date(now + 30 * DAY).toISOString(),
    featured: false,
    hidden: false,
    ...extra
  };
}

export const SAMPLE_JOB_CATALOG = [
  sampleAd("sample-job-01", "hiring", "cafe", "Barista", "Salmiya", 280, "Sample Pearl Coffee", "Prepare espresso drinks and keep the counter welcoming. Two years of café experience preferred; eight-hour shifts.", 0, { benefits: ["food"] }),
  sampleAd("sample-job-02", "hiring", "cafe", "Café attendant", "Kuwait City", 180, "Sample Seafront Café", "Welcome guests, serve drinks and help keep the café clean. Training provided for reliable applicants.", 0, { benefits: ["transport", "food"] }),
  sampleAd("sample-job-03", "hiring", "kitchen", "Line cook", "Hawalli", 300, "Sample Olive Kitchen", "Prepare lunch and dinner orders in a casual kitchen. Grill or fryer experience and good food-safety habits preferred.", 0, { benefits: ["accommodation", "food"] }),
  sampleAd("sample-job-04", "hiring", "kitchen", "Kitchen helper", "Farwaniya", 150, "Sample Cedar Restaurant", "Help with vegetable preparation, washing dishes and closing cleanup. Full-time kitchen support role.", 0, { benefits: ["accommodation", "transport", "food"] }),
  sampleAd("sample-job-05", "hiring", "cleaning", "Cleaner (commercial)", "Sharq", 140, "Sample Bright Facilities", "Clean office floors, desks and shared spaces on a morning schedule. Supplies and training provided.", 0, { benefits: ["accommodation", "transport"] }),
  sampleAd("sample-job-06", "hiring", "salon", "Nail technician", "Jabriya", 350, "Sample Sand Salon", "Provide manicures and pedicures, maintain hygienic tools and welcome clients. Salon experience required.", 0, { benefits: ["transport"] }),
  sampleAd("sample-job-07", "hiring", "other", "Pet groomer", "Shuwaikh", 320, "Sample Paws Studio", "Groom and bathe small pets with calm handling. Previous professional grooming experience preferred.", 0),
  sampleAd("sample-job-08", "hiring", "shop_sales", "Shop sales assistant", "Fahaheel", 230, "Sample Corner Shop", "Help shoppers, arrange displays, restock shelves and assist with the till. Basic English preferred.", 0, { benefits: ["food"] }),
  sampleAd("sample-job-09", "hiring", "service_crew", "Restaurant crew", "Mangaf", 200, "Sample Garden Grill", "Take counter orders, serve meals and support the dining team. Full-time restaurant role; no driving or delivery.", 0, { benefits: ["accommodation", "food"] })
];

export const SAMPLE_ADS = [
  ...SAMPLE_JOB_CATALOG,
  sampleAd("sample-worker-01", "seeking", "cafe", "Barista", "Salmiya", 300, "Sample worker · Alex", "Four years preparing espresso drinks and handling a busy café counter. Available for morning or evening shifts.", 0.3, { age: 29, can_transfer: "ready", residency_title: "Barista" }),
  sampleAd("sample-worker-02", "seeking", "kitchen", "Cook", "Farwaniya", 290, "Sample worker · Rafi", "Experienced in South Asian home-style meals, prep work, and keeping a clean kitchen.", 0.7, { age: 35, can_transfer: "ready", residency_title: "Cook" }),
  sampleAd("sample-worker-03", "seeking", "service_crew", "Restaurant server", "Hawalli", 220, "Sample worker · Mia", "Three years of table service, order taking, and cashier support. Comfortable with busy dinner shifts.", 1, { age: 27, can_transfer: "needs_release", residency_title: "Server" }),
  sampleAd("sample-worker-04", "seeking", "shop_sales", "Sales assistant", "Kuwait City", 250, "Sample worker · Sam", "Retail experience with customer service, stock counts, and point-of-sale systems.", 1.3, { age: 31, can_transfer: "ready", residency_title: "Sales assistant" }),
  sampleAd("sample-worker-05", "seeking", "cleaning", "Cleaner", "Jleeb Al-Shuyoukh", 160, "Sample worker · Noor", "Five years cleaning offices and shared buildings. Available for a day shift.", 1.7, { age: 38, can_transfer: "unknown", residency_title: "Cleaner" }),
  sampleAd("sample-worker-06", "seeking", "salon", "Hair stylist", "Jabriya", 350, "Sample worker · Lina", "Salon stylist with experience in haircuts, blow-drying, and client appointments.", 2, { age: 30, can_transfer: "ready", residency_title: "Hair stylist" }),
  sampleAd("sample-worker-07", "seeking", "kitchen", "Kitchen helper", "Mahboula", 190, "Sample worker · Imran", "Reliable kitchen helper with experience in dishwashing, vegetable prep, and closing cleanup.", 2.4, { age: 26, can_transfer: "needs_release", residency_title: "Kitchen helper" }),
  sampleAd("sample-worker-08", "seeking", "service_crew", "Cashier", "Salmiya", 210, "Sample worker · Bea", "Restaurant cashier with experience balancing tills and helping guests in English and Filipino.", 2.8, { age: 28, can_transfer: "ready", residency_title: "Cashier" })
];

// Predefined categories. `key` is what gets stored on items; labels are for the UI.
// Custom per-group categories are stored in the `categories` table and use their name as the key.
export const OTHER = "other";

export const PREDEFINED_CATEGORIES = [
  { key: "produce", he: "פירות וירקות", en: "Produce" },
  { key: "dairy", he: "מוצרי חלב וביצים", en: "Dairy & Eggs" },
  { key: "meat_fish", he: "בשר ודגים", en: "Meat & Fish" },
  { key: "bakery", he: "לחם ומאפים", en: "Bakery" },
  { key: "pantry", he: "מזווה", en: "Pantry" },
  { key: "frozen", he: "קפואים", en: "Frozen" },
  { key: "drinks", he: "משקאות", en: "Drinks" },
  { key: "snacks", he: "חטיפים וממתקים", en: "Snacks & Sweets" },
  { key: "cleaning", he: "ניקיון", en: "Cleaning" },
  { key: "hygiene", he: "טואלטיקה", en: "Personal Care" },
  { key: OTHER, he: "אחר", en: "Other" },
] as const;

/**
 * Keyword map used by the classifier. TO EXTEND: add words (Hebrew and/or English, lowercase)
 * to a category's list, or add a new category above plus a row here. No other code changes needed.
 * Multi-word keywords are matched against the whole normalized name; single words match whole tokens.
 */
export const CATEGORY_KEYWORDS: Record<string, string[]> = {
  produce: ["עגבנייה", "עגבניות", "מלפפון", "מלפפונים", "תפוח", "תפוחים", "בננה", "בננות", "גזר", "בצל", "שום", "חסה", "תפוז", "לימון", "תפוח אדמה", "תפוחי אדמה", "פלפל", "אבוקדו", "tomato", "tomatoes", "cucumber", "apple", "apples", "banana", "bananas", "carrot", "onion", "garlic", "lettuce", "orange", "lemon", "potato", "potatoes", "pepper", "avocado"],
  dairy: ["חלב", "גבינה", "יוגורט", "שמנת", "חמאה", "ביצים", "ביצה", "קוטג", "milk", "cheese", "yogurt", "yoghurt", "cream", "butter", "eggs", "egg", "cottage"],
  meat_fish: ["עוף", "בשר", "דג", "דגים", "סלמון", "שניצל", "נקניק", "חזה עוף", "טונה", "chicken", "beef", "meat", "fish", "salmon", "steak", "sausage", "tuna"],
  bakery: ["לחם", "פיתה", "פיתות", "לחמניה", "לחמניות", "חלה", "בגט", "עוגה", "bread", "pita", "bagel", "baguette", "challah", "cake", "roll", "rolls"],
  pantry: ["אורז", "פסטה", "קמח", "סוכר", "מלח", "שמן", "קפה", "תה", "עדשים", "שימורים", "רסק עגבניות", "שמן אבוקדו", "שמן קנולה", "שמן קוקוס", "שמן שומשום", "שמן חמניות", "שמן תירס", "שמן סויה", "שמן שקדים", "שמן לימון", "avocado oil", "coconut oil", "sesame oil", "canola oil", "sunflower oil", "almond oil", "rice", "pasta", "flour", "sugar", "salt", "oil", "coffee", "tea", "lentils", "beans", "cereal"],
  frozen: ["גלידה", "קפוא", "קפואים", "פיצה קפואה", "ice cream", "frozen"],
  drinks: ["מים", "מיץ", "קולה", "בירה", "יין", "סודה", "water", "juice", "cola", "beer", "wine", "soda"],
  snacks: ["שוקולד", "במבה", "ביסלי", "עוגיות", "חטיף", "חטיפים", "סוכריות", "chocolate", "chips", "cookies", "candy", "snack", "snacks"],
  cleaning: ["סבון כלים", "אקונומיקה", "נייר סופג", "שקיות אשפה", "מרכך כביסה", "אבקת כביסה", "דטרגנט", "detergent", "bleach", "sponge", "trash bags", "paper towels", "dish soap"],
  hygiene: ["שמפו", "משחת שיניים", "דאודורנט", "נייר טואלט", "מברשת שיניים", "סבון", "shampoo", "toothpaste", "deodorant", "toilet paper", "toothbrush", "soap"],
};

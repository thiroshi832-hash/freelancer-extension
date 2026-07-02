// Detects budget amounts in any currency Freelancer shows (symbol or ISO code),
// shared by the feed and project content scripts. Attaches to globalThis.FBH.
(function () {
  const ns = (typeof globalThis !== "undefined") ? globalThis : self;
  ns.FBH = ns.FBH || {};

  // Currency symbols (multi-char first so e.g. "US$" wins over "$").
  const SYMBOLS = [
    "US$", "AU$", "A$", "CA$", "C$", "NZ$", "HK$", "NT$", "R$", "RM", "Rp", "Rs.", "Rs",
    "CHF", "kr", "zł", "Kč", "Ft", "Lei",
    "$", "€", "£", "₹", "¥", "₩", "₱", "฿", "₫", "₪", "₴", "₦", "₲", "₵", "₸", "₺", "₼", "₾", "৳", "؋"
  ];
  // ISO 4217 codes commonly seen on Freelancer, plus a long tail.
  const CODES = [
    "USD", "AUD", "CAD", "EUR", "GBP", "NZD", "INR", "SGD", "HKD", "MYR", "ZAR",
    "PHP", "MXN", "BRL", "AED", "SAR", "QAR", "KWD", "BHD", "OMR", "JOD", "JPY",
    "CNY", "CNH", "KRW", "THB", "IDR", "VND", "PKR", "BDT", "LKR", "NPR", "NGN",
    "KES", "GHS", "EGP", "MAD", "TND", "DZD", "TRY", "RUB", "UAH", "PLN", "CZK",
    "HUF", "RON", "BGN", "SEK", "NOK", "DKK", "CHF", "ILS", "COP", "CLP", "ARS",
    "PEN", "UYU", "BOB", "TWD", "CRC", "DOP", "GTQ", "XOF", "XAF"
  ];

  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const SYM_ALT = SYMBOLS.slice().sort((a, b) => b.length - a.length).map(esc).join("|");
  // A currency token: a known symbol, or a known ISO code as a whole word.
  const TOKEN = `(?:${SYM_ALT}|\\b(?:${CODES.join("|")})\\b)`;
  const NUM = "\\d(?:[\\d.,]*\\d)?";

  const tokenRe = new RegExp(TOKEN);
  const amountRe = new RegExp(`(${TOKEN})\\s*(${NUM})|(${NUM})\\s*(${TOKEN})`);
  const rangeRe = new RegExp(`(${TOKEN})?\\s*(${NUM})\\s*[-–—~]\\s*(${TOKEN})?\\s*(${NUM})\\s*(${TOKEN})?`);

  // Parse a number written in either convention: "1,234.56" (en) or "1.234,56"
  // (eu/latam). The separator that appears last is the decimal one; a lone
  // separator in groups of three is treated as a thousands separator.
  function toNum(raw) {
    if (raw == null) return null;
    let s = String(raw).trim();
    const dot = s.includes("."), comma = s.includes(",");
    if (dot && comma) {
      s = s.lastIndexOf(",") > s.lastIndexOf(".")
        ? s.replace(/\./g, "").replace(",", ".")   // 2.500,00 -> 2500.00
        : s.replace(/,/g, "");                       // 1,234.56 -> 1234.56
    } else if (comma) {
      s = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, "") : s.replace(",", ".");
    } else if (dot) {
      if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, ""); // 2.500 -> 2500
    }
    const n = parseFloat(s);
    return Number.isNaN(n) ? null : n;
  }

  ns.FBH.currency = {
    SYMBOLS, CODES, TOKEN, NUM,

    // First currency token in the text, e.g. "$", "USD", "₹". "" if none.
    detect(text) {
      const m = (text || "").match(tokenRe);
      return m ? m[0].trim() : "";
    },

    // First currency-anchored amount: { currency, value } or null.
    amount(text) {
      const m = (text || "").match(amountRe);
      if (!m) return null;
      return { currency: (m[1] || m[4] || "").trim(), value: toNum(m[2] || m[3]) };
    },

    // First currency-anchored range: { currency, min, max } or null. A bare
    // "130 - 250" with no currency is NOT a budget (could be a date, a time, a
    // count), so skip those and keep scanning for one that has a currency token.
    range(text) {
      const re = new RegExp(rangeRe.source, "g");
      let m;
      while ((m = re.exec(text || "")) !== null) {
        const currency = (m[1] || m[3] || m[5] || "").trim();
        if (currency) return { currency, min: toNum(m[2]), max: toNum(m[4]) };
        if (m.index === re.lastIndex) re.lastIndex++; // guard against zero-width
      }
      return null;
    }
  };
})();

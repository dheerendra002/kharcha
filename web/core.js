/* Kharcha core: SMS parsing + categorisation. Shared by the browser preview, the Android app and the tests. */
(function (root) {
  'use strict';

  const CAT = {
    MONEY_IN: 'Money in',
    SELF: 'Card bill / self transfer',
    LOAD: 'Wallet & gift card loads',
    PEOPLE: 'Transfers to people',
    UPI: 'Everyday UPI',
  };
  const NOT_SPENDING = new Set([CAT.MONEY_IN, CAT.SELF, CAT.LOAD]);

  const CATEGORIES = [
    { name: 'Groceries', icon: '🛒', color: '#43A047' },
    { name: 'Food & drinks', icon: '☕', color: '#FB8C00' },
    { name: 'Food delivery', icon: '🛵', color: '#F4511E' },
    { name: 'Shopping', icon: '🛍️', color: '#8E24AA' },
    { name: 'Travel', icon: '🚕', color: '#1E88E5' },
    { name: 'Fuel', icon: '⛽', color: '#6D4C41' },
    { name: 'Bills & utilities', icon: '💡', color: '#FDD835' },
    { name: 'Rent', icon: '🏠', color: '#5E35B1' },
    { name: 'Health', icon: '💊', color: '#E53935' },
    { name: 'Entertainment', icon: '🎬', color: '#D81B60' },
    { name: 'Education', icon: '📚', color: '#3949AB' },
    { name: 'Personal care', icon: '💇', color: '#EC407A' },
    { name: 'Gifts & family', icon: '🎁', color: '#C2185B' },
    { name: CAT.PEOPLE, icon: '👤', color: '#00897B' },
    { name: CAT.UPI, icon: '📲', color: '#5C6BC0' },
    { name: 'Investments', icon: '📈', color: '#2E7D32' },
    { name: 'EMI & loans', icon: '🏦', color: '#546E7A' },
    { name: 'Insurance', icon: '🛡️', color: '#00ACC1' },
    { name: 'Cash withdrawal', icon: '💵', color: '#7CB342' },
    { name: CAT.SELF, icon: '🔁', color: '#90A4AE' },
    { name: CAT.LOAD, icon: '👛', color: '#78909C' },
    { name: 'Other', icon: '📦', color: '#9E9E9E' },
    { name: CAT.MONEY_IN, icon: '💰', color: '#2E7D32' },
  ];
  const CATEGORY_BY_NAME = Object.fromEntries(CATEGORIES.map((c) => [c.name, c]));

  // ---------- Parsing ----------

  const IGNORE = new RegExp(
    [
      '\\bOTP\\b', 'one[- ]time password', 'verification code', 'pre-?approved', 'eligible for', 'apply now',
      'is due on', 'bill of', 'minimum (amount )?due', 'due date', 'will be debited', 'has requested',
      'request(ed)? (for|of) ', 'e-?mandate', 'autopay (is )?(set|registered)', 'reward points',
      'statement (for|of|is)', '\\bcashback of\\b.*\\b(win|get|earn)\\b', '\\boffer\\b', 'upto|up to',
      'loan of', 'limit (has been )?(increased|enhanced)', 'failed', 'declined', 'unsuccessful', 'reversed',
      'will be deducted', 'increasing the limit', 'raise the limit', 'will be discontinued', 'mandate has been',
    ].join('|'),
    'i',
  );
  const AMOUNT = /(?:Rs\.?|INR|₹)\s*([\d,]+(?:\.\d{1,2})?)/i;
  const AMOUNT_NO_CURRENCY = /debited by\s*([\d,]+(?:\.\d{1,2})?)/i;
  const ACCOUNT = /(?:A\/c|AC|Acct|Account|Card)(?:\s*no\.?)?\s*(?:ending\s*)?(?:X+|x+|\*+)?\s*(\d{3,4})\b/i;
  const REF = /(?:UPI Ref(?:\s*No\.?)?|Ref(?:\s*No\.?)?|Refno|UPI:|UPI\/P2[AM]\/|RRN)\s*:?\s*(\d{12})/i;
  const DEBIT = /\b(debited|sent|spent|debit|paid|withdrawn|purchase|transferred|txn)\b/i;
  const CREDIT = /\b(credited|received|deposited|refund(ed)?)\b/i;
  const P2A = /(UPI|IMPS)\/P2A\//i;

  const PAYEE_PATTERNS = [
    /\bAt (\S+) by UPI\b/i, // HDFC card UPI: "At *cnoz@paytm by UPI" (bank masks the VPA)
    /UPI\/P2[AM]\/\d+\/([^/\n]+?)(?:\/|\s+Not you|\s*$)/i,
    /IMPS\/P2[AM]\/\d+\/([^/\n]+?)(?:\/|\s+any|\s*$)/i,
    /NEFT Cr-\w+-([^-]+)-/i,
    /debited towards (.+?) for\b/i,
    /\bto (a\/c \*+\d+)/i,
    /(?:by|from) VPA\s+(\S+@[\w.]+)/i,
    /towards UPI to (\S+@[\w.]+)/i,
    /trf to (.+?)\s+Ref\s?no/i,
    /; (.+?) credited/i,
    /\bTo (.+?)\s+On\b/,
    /\bto (\S+@[\w.]+)/i,
    /\bto ([A-Z][A-Za-z0-9 &.'-]+?)\.\s*Avl/,
    /\bat ([A-Za-z0-9][A-Za-z0-9 &.*'_-]+?)\s+on\b/i,
    /\bon ([A-Z0-9][A-Z0-9 &.*'-]+?)\.\s*Avl/,
    /\bInfo:?\s*([A-Z0-9][A-Za-z0-9 &.*'/_-]+?)(?:\.|\s+Avl|\s*$)/,
  ];

  // Spending from a prepaid balance (money was already counted as a load, not as spending)
  const WALLETS = [
    {
      name: 'Amazon Pay balance',
      re: /Payment of (?:Rs\.?|INR|₹)\s*([\d,]+(?:\.\d{1,2})?) using Apay balance is successful at (.+?)\.\s*(?:Updated|Latest) balance is (?:Rs\.?|INR|₹)\s*([\d,]+(?:\.\d{1,2})?)/i,
      payee: (m) => (/^A\.in$/i.test(m[2].trim()) ? 'Amazon' : m[2].trim()),
    },
  ];
  const num = (s) => parseFloat(String(s).replace(/,/g, ''));

  function parseWallet(text) {
    for (const w of WALLETS) {
      const m = text.match(w.re);
      if (m) return { direction: 'debit', amount: num(m[1]), account: null, payee: w.payee(m), ref: null, p2a: false, wallet: w.name, balance: num(m[3]) };
    }
    return null;
  }

  function parse(body) {
    const text = String(body).replace(/\s+/g, ' ').trim();
    const w = parseWallet(text);
    if (w) return w;
    if (IGNORE.test(text)) return null;
    const am = text.match(AMOUNT) || text.match(AMOUNT_NO_CURRENCY);
    if (!am) return null;
    const amount = parseFloat(am[1].replace(/,/g, ''));
    if (!(amount > 0)) return null;

    // Whichever keyword appears first decides, e.g. "debited ...; ZOMATO credited" is a debit
    const d = text.search(DEBIT);
    const c = text.search(CREDIT);
    let direction;
    if (d >= 0 && (c < 0 || d < c)) direction = 'debit';
    else if (c >= 0) direction = 'credit';
    else return null;

    let payee = null;
    // Keep line breaks as a marker so a payee on its own line (Axis) doesn't swallow the next line
    const lined = String(body).replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, ' ¦ ').trim();
    for (const re of PAYEE_PATTERNS) {
      // Prefer the line-aware form (stops at a line break); fall back to the flattened text
      const m = lined.match(re) || text.match(re);
      if (m) {
        payee = m[1].split('¦')[0].trim().replace(/[.,;:]+$/, '').replace(/^VPA\s+/i, '').trim() || null;
        if (payee && /^(NA|N\/A|null|-)$/i.test(payee)) payee = null;
        break;
      }
    }
    const acct = text.match(ACCOUNT);
    const ref = text.match(REF);
    return {
      direction,
      amount,
      account: acct ? acct[1].slice(-4) : null,
      payee,
      ref: ref ? ref[1] : null,
      p2a: P2A.test(text),
    };
  }

  const LOOKS_FINANCIAL = /(Rs\.?|INR|₹)\s*[\d,]+/i;
  const MONEY_WORDS = /debit|credit|spent|sent|paid|withdraw|transferred|txn|transaction/i;

  function looksLikeMissedTxn(body) {
    const text = String(body).replace(/\s+/g, ' ');
    return LOOKS_FINANCIAL.test(text) && MONEY_WORDS.test(text) && !IGNORE.test(text) && parse(text) === null;
  }

  // Banks / card issuers / UPI apps whose SMS we trust as transaction sources. Merchant SMS
  // (Swiggy, Amazon...) are ignored so the same payment isn't counted twice.
  const BANKS = [
    ['HDFC', 'HDFC'], ['SBI', 'SBI'], ['ICICI', 'ICICI'], ['AXIS', 'Axis'], ['KOTAK', 'Kotak'], ['KMB', 'Kotak'],
    ['YESB', 'Yes Bank'], ['IDFC', 'IDFC First'], ['INDUS', 'IndusInd'], ['IIB', 'IndusInd'], ['PNB', 'PNB'],
    ['BOB', 'Bank of Baroda'], ['BARODA', 'Bank of Baroda'], ['CANBNK', 'Canara'], ['CANARA', 'Canara'],
    ['UNION', 'Union Bank'], ['UBI', 'Union Bank'], ['AUBANK', 'AU Bank'], ['FEDBNK', 'Federal'], ['FEDERAL', 'Federal'], ['FEDSCP', 'Scapia (Federal)'],
    ['RBL', 'RBL'], ['PAYTM', 'Paytm'], ['AMEX', 'Amex'], ['SCB', 'Standard Chartered'], ['BOI', 'Bank of India'],
    ['IOB', 'Indian Overseas'], ['CENTBK', 'Central Bank'], ['INDBNK', 'Indian Bank'], ['DBS', 'DBS'],
    ['HSBC', 'HSBC'], ['CITI', 'Citi'], ['JUPITER', 'Jupiter'], ['FIMONY', 'Fi'], ['SLICE', 'Slice'],
    ['ONECRD', 'OneCard'], ['BOBCRD', 'BoB Card'], ['SBICRD', 'SBI Card'], ['SBMBNK', 'SBM'], ['EQUITAS', 'Equitas'],
    ['UJJIVN', 'Ujjivan'], ['IDBI', 'IDBI'], ['BANDHN', 'Bandhan'], ['KVB', 'Karur Vysya'], ['CUB', 'City Union'],
    ['SIB', 'South Indian'], ['DCB', 'DCB'], ['NSDL', 'NSDL Payments'], ['AIRBNK', 'Airtel Payments'], ['IPPB', 'India Post'],
    ['QCAMZN', 'Amazon Pay'], ['AMZPAY', 'Amazon Pay'], ['APAYBL', 'Amazon Pay'],
  ];

  /** "AX-HDFCBK-S" -> "HDFC". Returns null for personal numbers and non-bank senders. */
  function bankFromSender(address) {
    if (!/[A-Za-z]/.test(address || '')) return null;
    const parts = address.toUpperCase().split('-');
    const code = parts.length >= 2 ? parts[1] : parts[0];
    for (const [key, name] of BANKS) if (code.includes(key)) return name;
    return null;
  }

  // ---------- Categorisation ----------

  // Keywords are matched as whole words, and words of 5+ letters are also found inside
  // squashed strings like "apollopharmacy@icici". Order matters: first match wins.
  const MERCHANTS = [
    [CAT.SELF, 'CRED CLUB|CREDCLUB|CRED|CREDIT CARD|CC PAYMENT|CARD PAYMENT|CCBILLPAY|BILLDESK CC|SBI CARD|SBICARD|ONECARD|AMEX|PZHDFCC|PAYZAPP CC|UPICC|SCAPIA|UNI CARDS|UNICARDS|KIWI'],
    [CAT.LOAD, 'GYFTR|GYFTRSM|SMARTBUY|GIFT CARD|GIFTCARD|EGIFT|VOUCHER|VOUCHERS|QWIKCILVER|PINE LABS GIFT|WOOHOO|AMAZON PAY BALANCE|AMAZONPAY BALANCE|ADD MONEY|WALLET LOAD|WALLET TOPUP|PAYZAPP WALLET|MOBIKWIK WALLET|PAYTM WALLET'],
    // Instamart is Swiggy's grocery delivery; must come before the Swiggy food rule
    ['Groceries', 'INSTAMART|SWIGGY INSTAMART|SWIGGYINSTAMART'],
    ['Food delivery', 'SWIGGY|ZOMATO|EATSURE|EATCLUB|BOX8|FAASOS|REBEL FOODS|MAGICPIN|THRIVE'],
    ['Groceries', 'BLINKIT|GROFERS|BIGBASKET|BBNOW|ZEPTO|KIRANA|INSTAMART|DMART|AVENUE SUPERMARTS|JIOMART|MORE RETAIL|SUPERMARKET|SUPERMART|GROCER|GROCERY|GROCERIES|SPENCER|NATURES BASKET|COUNTRY DELIGHT|MILKBASKET|RATNADEEP|STAR BAZAAR|RELIANCE FRESH|RELIANCE SMART|SMART BAZAAR|VEGETABLE|VEGETABLES|FRUITS|SABJI|SABZI|DAIRY|MILK|NANDINI|PROVISION|PROVISIONS|GENERAL STORE|TRADERS|KPN FRESH|FRESHTOHOME|LICIOUS|AKSHAYAKALPA|HERITAGE'],
    ['Food & drinks', 'STARBUCKS|CHAAYOS|CAFE|COFFEE|RESTAURANT|RESTRO|HOTEL|DHABA|DOMINOS|MCDONALD|MCDONALDS|KFC|PIZZA|BAKERY|BAKERS|CHAI|TEA|BURGER|SUBWAY|HALDIRAM|BIRYANI|SWEETS|ICE CREAM|ICECREAM|JUICE|KITCHEN|FOODS|FOOD|CANTEEN|MESS|DARSHINI|TIFFIN|CHAI POINT|THIRD WAVE|BLUE TOKAI|BARISTA|COSTA|WOW MOMO|BEHROUZ|MEGHANA|TOIT|A2B|ADYAR ANANDA|ADYARANANDABHAVAN|ADYAR|UDUPI|SOCIAL|BREW|TACO BELL|BASKIN|NATURALS|CAKE|BAR|PUB|BREWERY|WINES|BEVERAGES|BEVERAGE|DRINKS|SNACKS|CHAAT'],
    ['Health', 'APOLLO|PHARMACY|PHARMA|PHARMEASY|MEDICAL|MEDICALS|MED|MEDS|MEDICINE|MEDICINES|MULTISPECIAL|MULTISPECIALITY|MULTISPECIALTY|CHEMIST|CHEMISTS|DRUG|DRUGS|MEDPLUS|1MG|TATA 1MG|NETMEDS|HOSPITAL|HOSPITALS|CLINIC|DENTAL|DIAGNOSTIC|DIAGNOSTICS|LAB|LABS|PATHOLOGY|PRACTO|HEALTHCARE|HEALTH|WELLNESS|NURSING|MANIPAL|FORTIS|NARAYANA|ASTER|CLOUDNINE|THYROCARE|LAL PATH|METROPOLIS|DOCTOR|OPTICAL|OPTICALS|CULTFIT|CULT FIT|GYM|FITNESS'],
    ['Shopping', 'AMAZON|AMZN|EKART|FLIPKART|MYNTRA|AJIO|NYKAA|MEESHO|DECATHLON|CROMA|RELIANCE DIGITAL|RELIANCE TRENDS|IKEA|TATA CLIQ|LENSKART|PEPPERFRY|SNAPDEAL|SHOPPERS STOP|LIFESTYLE|PANTALOONS|WESTSIDE|ZUDIO|MAX FASHION|UNIQLO|H AND M|ZARA|TRENDS|FASHION|TEXTILES|FOOTWEAR|ELECTRONICS|MOBILES|APPLE|VIJAY SALES|HAMLEYS|FIRSTCRY|PURPLLE|BEWAKOOF|SOULED STORE|URBAN LADDER|WAKEFIT|HOMECENTRE|HARDWARE|STATIONERY|BOOKS'],
    ['Travel', 'UBERINDIA|UBER INDIA|CTFLIGHT|CTFLIGH|CTHOTEL|EMTFLIG|EASEMYTRIP|EASE MY TRIP|MMTFLIG|MMTHOTE|MMTHOTEL|TCS CHARGES|FOREX|NIUM|LOUNGE|WWWLOUN|DREAMFOLKS|UBER|OLA|OLACABS|RAPIDO|IRCTC|MAKEMYTRIP|GOIBIBO|REDBUS|INDIGO|INTERGLOBE|AIR INDIA|AKASA|SPICEJET|VISTARA|METRO|BMRCL|DMRC|FASTAG|NAMMA YATRI|NAMMAYATRI|CLEARTRIP|IXIGO|YATRA|BLUSMART|PARKING|TOLL|BUS|RAILWAY|AIRPORT|TRAVELS|TOURS|AGODA|BOOKING COM|OYO|AIRBNB|ZOOMCAR|YULU|BOUNCE'],
    ['Fuel', 'PETROL|PETROLEUM|FUEL|FUELS|HPCL|BPCL|IOCL|INDIAN OIL|INDIANOIL|HINDUSTAN PETROLEUM|BHARAT PETROLEUM|SHELL|NAYARA|FILLING STATION|SERVICE STATION|AUTOMOBILES'],
    ['Bills & utilities', 'BESCOM|ELECTRICITY|POWER|AIRTEL|JIO|RELIANCE JIO|VODAFONE|VI|BSNL|ACT FIBERNET|FIBERNET|BROADBAND|TATA PLAY|TATASKY|RECHARGE|GAS|INDANE|HP GAS|BHARATGAS|WATER|BWSSB|MSEDCL|TNEB|TANGEDCO|BBMP|TPDDL|BSES|ADANI ELECTRICITY|TORRENT POWER|HATHWAY|EXCITEL|DTH|POSTPAID|PREPAID|BILLDESK|BBPS|MAINTENANCE|NOBROKERHOOD|MYGATE|APARTMENT|SOCIETY|LAUNDRY|DRY CLEAN|URBAN COMPANY|URBANCLAP'],
    ['Entertainment', 'NETFLIX|GOOGLE|GOOGLE ONE|HOTSTAR|DISNEY|JIOCINEMA|JIOHOTSTAR|SPOTIFY|PRIME VIDEO|PRIMEVIDEO|BOOKMYSHOW|BMS|PVR|INOX|CINEPOLIS|YOUTUBE|GOOGLE PLAY|GOOGLEPLAY|APPLE COM|APPLE SERVICES|SONYLIV|ZEE5|STEAM|PLAYSTATION|XBOX|DISTRICT|PAYTM INSIDER|AUDIBLE|KINDLE|GAANA|WYNK|CINEMA|CINEMAS|MOVIES|GAMES|GAMING'],
    ['Personal care', 'SALON|PARLOUR|PARLOR|SPA|BARBER|HAIR|BEAUTY|LAKME|COSMETICS|NATURALS SALON|ENRICH|TONI AND GUY|GROOMING'],
    ['Education', 'SCHOOL|COLLEGE|UNIVERSITY|ACADEMY|UDEMY|COURSERA|UNACADEMY|BYJU|BYJUS|VEDANTU|TUITION|COACHING|INSTITUTE|CLASSES|EDUCATION|EXAM|FEES'],
    ['Investments', 'ZERODHA|GROWW|UPSTOX|MUTUAL FUND|MUTUALFUND|KUVERA|INDMONEY|NPS|PPF|BSE LIMITED|BSESTARMF|NSE CLEARING|ICCL|INDIAN CLEARING|NSDL|CDSL|ANGEL ONE|ANGELONE|DHAN|PAYTM MONEY|COIN|SIP|SMALLCASE|ETMONEY|ET MONEY|SCRIPBOX|FIXED DEPOSIT|STABLE MONEY|JAR|GOLD'],
    ['Insurance', 'INSURANCE|LIC|LIFE INSURANCE|POLICYBAZAAR|ACKO|DIGIT|STAR HEALTH|NIVA BUPA|HDFC ERGO|ICICI LOMBARD|TATA AIG|BAJAJ ALLIANZ|MAX LIFE|PREMIUM'],
    ['EMI & loans', 'EMI|LOAN|BAJAJ FINANCE|BAJAJ FINSERV|HOME CREDIT|TATA CAPITAL|HDB FIN|HDBFS|NACH|ACH D|LENDING|FINANCE LTD|FINCORP|KREDITBEE|MONEYVIEW|NAVI|SIMPL|LAZYPAY|ZESTMONEY'],
    ['Gifts & family', 'ART OF LIVING|ARTOFLIVING|SATSANG|SATSANGFOUNDATION|FOUNDATION|TRUST|TEMPLE|DEVASTHANAM|DONATION|DONATIONS|CHARITY|ISKCON|AKSHAYA PATRA|GIVEINDIA|KETTO|MILAAP|SADHANA|SADHANAFOU|VEDIC'],
    ['Rent', 'RENT|RENTAL|NOBROKER|HOUSING COM|NESTAWAY|ZOLO|STANZA|COLIVE|PG '],
    ['Cash withdrawal', 'ATM|CASH WDL|CASH WITHDRAWAL|NWD|ATW'],
  ].map(([category, words]) => {
    const list = words.split('|').map((w) => w.trim()).filter(Boolean);
    const phrases = list.map((w) => w.replace(/\s+/g, ' '));
    const wordRe = new RegExp('\\b(' + phrases.map(escapeRe).join('|') + ')\\b', 'i');
    const squashed = list.map((w) => w.replace(/[^A-Z0-9]/gi, '')).filter((w) => w.length >= 5);
    return { category, wordRe, squashed: squashed.map((w) => w.toUpperCase()) };
  });

  function escapeRe(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  const VPA = /^\*?[\w.\-]+@[\w.]+$/;
  // Razorpay / Cashfree / PayU merchant IDs, e.g. "yogacentre123.rzp@rxairtel"
  const GATEWAY_VPA = /^[a-z][\w]*\.(rzp|cf|payu)@/i;
  // Handles used by personal UPI IDs on GPay / PhonePe / Paytm / BHIM
  const PERSONAL_HANDLE = /@(ok(axis|hdfcbank|icici|sbi)|ybl|ibl|axl|paytm|ptyes|ptaxis|pthdfc|ptsbi|upi|apl|yapl|naviaxis|fbl|jupiteraxis|slc|kotak|axisbank|hdfcbank|icici|sbi)$/i;
  const MERCHANT_VPA = /^(q\d+|paytmqr|paytm\.s|bharatpe|bpe|mab\.|gpay-|stk|merchant|m\.|ezetap|razorpay|rzp|cf\.|cashfree|pinelabs|payu|juspay|billdesk|ccavenue|euronet|ibkpos|pos)/i;
  const BUSINESS_WORD = /\b(PVT|PRIVATE|LTD|LIMITED|LLP|INDIA|ENTERPRISES?|STORES?|MART|SERVICES?|SOLUTIONS|TECHNOLOGIES|CORP|CO|COMPANY|AGENCY|AGENCIES|CENTRE|CENTER|SHOP|INDUSTRIES|RETAIL|VENTURES|GROUP|TRUST|FOUNDATION|BANK)\b/i;

  /** Splits "apollo.pharmacy-123@icici" / "APOLLO PHARMACIES LTD" into comparable forms. */
  function normalise(payee) {
    const local = String(payee).split('@')[0];
    const spaced = local.toUpperCase().replace(/[^A-Z0-9]+/g, ' ').replace(/\b\d+\b/g, ' ').replace(/\s+/g, ' ').trim();
    return { spaced, squashed: spaced.replace(/\s+/g, '') };
  }

  function matchMerchant(payee) {
    const { spaced, squashed } = normalise(payee);
    if (!spaced) return null;
    for (const m of MERCHANTS) {
      const hit = spaced.match(m.wordRe);
      if (hit) return { category: m.category, keyword: hit[1] };
    }
    for (const m of MERCHANTS) {
      const kw = m.squashed.find((w) => squashed.includes(w));
      if (kw) return { category: m.category, keyword: kw };
    }
    return null;
  }

  function isOpaque(payee) {
    if (!payee) return true;
    if (!VPA.test(payee)) return false;
    const local = payee.split('@')[0];
    if (local.startsWith('*')) return true; // masked by the bank
    return MERCHANT_VPA.test(local) || /^\d+$/.test(local) || !/[a-z]{3}/i.test(local) || /\d{5,}/.test(local);
  }

  /** Personal transfer heuristics: UPI P2A, a personal UPI handle with a name-like ID, or a plain person name. */
  // A card swipe or "credit card ... at X" can only pay a shop, even if the shop is named after someone
  const CARD_SPEND = /\b(credit|debit) card\b.*\b(txn|spent|purchase)\b|\b(txn|spent|purchase)\b.*\b(credit|debit) card\b/i;

  function looksLikePerson(txn) {
    const p = txn.payee;
    if (txn.p2a) return true;
    if (!p) return false;
    if (txn.body && CARD_SPEND.test(txn.body) && !VPA.test(p)) return false;
    if (VPA.test(p)) {
      const local = p.split('@')[0];
      if (MERCHANT_VPA.test(local)) return false;
      if (/^\d{10}$/.test(local)) return PERSONAL_HANDLE.test(p); // mobile number UPI ID
      return PERSONAL_HANDLE.test(p) && /^[a-z]+([._-]?[a-z]+)*\d{0,4}$/i.test(local);
    }
    if (BUSINESS_WORD.test(p) || matchMerchant(p)) return false;
    // "K L RAJU", "Arun P", "Mr S RAMESH", "Imran S": 2-4 name-like tokens, initials allowed
    const name = p.trim().replace(/^(MR|MRS|MS|SHRI|SMT|DR)\.?\s+/i, '');
    const tokens = name.split(/\s+/);
    return tokens.length >= 2 && tokens.length <= 4 && tokens.every((t) => /^[A-Za-z]+\.?$/.test(t)) &&
      tokens.some((t) => t.replace('.', '').length >= 3);
  }

  /** contacts: [{name, phones:[10-digit]}] -> fast lookup by phone and by name tokens. */
  function contactIndex(contacts) {
    if (!contacts || !contacts.length) return null;
    const phones = new Set();
    const names = [];
    for (const c of contacts) {
      (c.phones || []).forEach((p) => phones.add(String(p).replace(/\D/g, '').slice(-10)));
      const toks = String(c.name || '').toUpperCase().replace(/[^A-Z ]+/g, ' ').split(/\s+/).filter((t) => t.length >= 3);
      if (toks.length) names.push(new Set(toks));
    }
    return { phones, names };
  }

  /** True if the payee (name or UPI ID) looks like someone in the user's contacts. */
  function inContacts(payee, idx) {
    if (!idx || !payee) return false;
    const local = String(payee).split('@')[0];
    const digits = local.replace(/\D/g, '');
    if (digits.length >= 10 && idx.phones.has(digits.slice(-10))) return true;
    const toks = local.toUpperCase().replace(/[^A-Z]+/g, ' ').replace(/^(MR|MRS|MS|SHRI|SMT|DR) /, '').split(/\s+/).filter((t) => t.length >= 3);
    if (!toks.length) return false;
    return idx.names.some((set) => toks.every((t) => set.has(t)));
  }

  function payeeKey(payee) {
    return payee ? payee.toLowerCase().replace(/\s+/g, ' ').trim() : null;
  }

  function titleCase(s) {
    return s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
  }

  function displayName(payee, keyword) {
    if (!payee) return 'Unknown payee';
    if (VPA.test(payee)) return keyword ? titleCase(keyword) : payee;
    const cleaned = payee.replace(/\d{5,}/g, '').trim();
    return titleCase(cleaned || payee);
  }

  /**
   * Returns {name, category, source}. source: learned | manual | upi-app | merchant | person | rule | unknown.
   * labels: { payeeKey: {name, category} }, override: category for this one transaction,
   * hint: real payee name seen in a UPI app notification (GPay/PhonePe/...) for this payment or payee.
   */
  function classify(txn, labels, override, hint, contacts, aiCats) {
    const key = payeeKey(txn.payee);
    const learned = key && labels ? labels[key] : null;
    const merchant = txn.payee ? matchMerchant(txn.payee) : null;
    const name = learned ? learned.name : hint ? cleanName(hint) : displayName(txn.payee, merchant && merchant.keyword);
    if (override) return { name, category: override, source: 'manual' };
    if (learned) return { name, category: learned.category, source: 'learned' };
    if (txn.direction === 'credit') return { name, category: CAT.MONEY_IN, source: 'rule' };
    if (merchant) return { name, category: merchant.category, source: 'merchant' };
    if (hint) {
      const hm = matchMerchant(hint);
      if (hm) return { name, category: hm.category, source: 'upi-app' };
      if (looksLikePerson({ payee: hint })) return personOrUpi(name, hint, contacts, 'upi-app');
      return { name, category: CAT.UPI, source: 'auto' };
    }
    const ai = aiCats && key ? aiCats[key] : null;
    if (ai && ai.category && CATEGORY_BY_NAME[ai.category]) {
      return { name: ai.merchant ? cleanName(ai.merchant) : name, category: ai.category, source: 'ai' };
    }
    if (looksLikePerson(txn)) return personOrUpi(name, txn.payee, contacts, 'person');
    // Unknown shop / hidden payee: almost always everyday spending. Review only if it matters.
    return { name, category: CAT.UPI, source: 'auto' };
  }

  // Without contacts we can't tell friends from shopkeepers, so keep the "person" guess.
  // With contacts: someone you know -> transfer; a stranger -> everyday UPI spend.
  function personOrUpi(name, payee, contacts, source) {
    if (!contacts) return { name, category: CAT.PEOPLE, source };
    if (inContacts(payee, contacts)) return { name, category: CAT.PEOPLE, source: 'contact' };
    return { name, category: CAT.UPI, source: 'auto' };
  }

  function cleanName(s) {
    const t = String(s).trim();
    return t === t.toUpperCase() ? titleCase(t) : t;
  }

  // ---------- Learning from the user's own labels ----------
  // Naive Bayes over simple features of each payment. Trained only on payments the user labelled or
  // corrected, and used only for payments that would otherwise be "Everyday UPI".

  const LEARN_MIN_EXAMPLES = 3;
  const LEARN_MIN_CONFIDENCE = 0.75;

  function features(t) {
    const f = [];
    const p = String(t.payee || '');
    const handle = (p.match(/@([\w.]+)$/) || [])[1];
    if (handle) f.push('h:' + handle.toLowerCase());
    normalise(p).spaced.split(' ').filter((w) => w.length >= 3).forEach((w) => f.push('w:' + w));
    const a = t.amount;
    f.push('a:' + (a < 50 ? 'xs' : a < 200 ? 's' : a < 1000 ? 'm' : a < 5000 ? 'l' : 'xl'));
    const h = new Date(t.date).getHours();
    f.push('t:' + (h < 11 ? 'morning' : h < 16 ? 'day' : h < 20 ? 'evening' : 'night'));
    f.push('b:' + t.bank + (t.account || ''));
    if (t.wallet) f.push('wallet');
    return f;
  }

  function trainLearner(examples) {
    const cats = {};
    const vocab = new Set();
    for (const t of examples) {
      const c = (cats[t.category] = cats[t.category] || { n: 0, f: {}, total: 0 });
      c.n++;
      for (const x of features(t)) { c.f[x] = (c.f[x] || 0) + 1; c.total++; vocab.add(x); }
    }
    return { cats, n: examples.length, v: vocab.size };
  }

  function predict(model, t) {
    if (!model || model.n < LEARN_MIN_EXAMPLES) return null;
    const fs = features(t);
    // Guessing needs something to tell categories apart, so at least two of them
    const usable = Object.entries(model.cats).filter(([cat, c]) => c.n >= 2 && !NOT_SPENDING.has(cat));
    if (usable.length < 2) return null;
    const scores = usable.map(([cat, c]) => {
      let s = Math.log(c.n / model.n);
      for (const x of fs) s += Math.log(((c.f[x] || 0) + 1) / (c.total + model.v));
      return [cat, s];
    });
    if (!scores.length) return null;
    const max = Math.max(...scores.map((x) => x[1]));
    const exp = scores.map(([c, s]) => [c, Math.exp(s - max)]);
    const sum = exp.reduce((a, x) => a + x[1], 0);
    exp.sort((a, b) => b[1] - a[1]);
    const [category, w] = exp[0];
    const confidence = w / sum;
    if (confidence < LEARN_MIN_CONFIDENCE) return null;
    // Amount, time and bank alone are too weak: require a shared payee word or UPI handle
    const strong = model.cats[category].f;
    if (!fs.some((x) => (x.startsWith('w:') || x.startsWith('h:')) && strong[x])) return null;
    return { category, confidence };
  }

  /** Named, business-looking payees worth asking the AI about. Never people, phone numbers or hidden IDs. */
  function aiCandidates(txns, aiCats) {
    const out = new Map();
    for (const t of txns) {
      if (t.direction !== 'debit' || t.source !== 'auto' || !t.payee) continue;
      const key = payeeKey(t.payee);
      if (aiCats && aiCats[key]) continue;
      if (looksLikePerson(t)) continue;
      if (!GATEWAY_VPA.test(t.payee) && (isOpaque(t.payee) || /\d{6,}/.test(t.payee))) continue;
      const name = VPA.test(t.payee) ? normalise(t.payee.replace(/\.(rzp|cf|payu)\b.*$/i, '')).spaced : t.payee.trim();
      if (name.replace(/[^A-Za-z]/g, '').length < 4 || /^noreal$/i.test(name)) continue;
      const gatewayMerchant = GATEWAY_VPA.test(t.payee);
      // A single word could be a person's first name (e.g. "FAIZAN"); only send multi-word business names
      if (!gatewayMerchant && name.split(/\s+/).filter((w) => /[A-Za-z]{2,}/.test(w)).length < 2) continue;
      out.set(key, name);
    }
    return [...out].map(([key, name]) => ({ key, name }));
  }

  // ---------- UPI app notifications (GPay, PhonePe, Paytm, bank apps) ----------

  const NOTIF_NAME_PATTERNS = [
    /(?:paid|sent|payment of ₹?\s*[\d,.]+)\s+(?:₹\s*[\d,.]+\s+|Rs\.?\s*[\d,.]+\s+|INR\s*[\d,.]+\s+)?to\s+(.+?)(?:\s+(?:successfully|is successful|was successful|via|using|from|on|with|at)\b|\s*[.!|•\n]|$)/i,
    /payment (?:of ₹?\s*[\d,.]+ )?to (.+?) (?:was |is )?(?:successful|completed|done)/i,
    /^(.+?)\s+(?:received|got) (?:your )?(?:payment of )?₹/i,
    /^(?:You paid|Paid)\s+(.+?)\s+₹/i,
  ];
  const NOTIF_INCOMING = /\b(received ₹?[\d,.]+ from|sent you|credited to your|requested|request from|collect request|cashback|reward|scratch card|offer)\b/i;

  /** {time, pkg, title, text} -> {time, amount, name} for outgoing payments, else null. */
  function parseUpiNotification(n) {
    if (EMAIL_APPS.has(n.pkg)) return null; // emails are handled by parseAmazonEmail
    const text = [n.title, n.text].filter(Boolean).join(' • ').replace(/\s+/g, ' ').trim();
    if (!text || NOTIF_INCOMING.test(text)) return null;
    const am = text.match(/(?:₹|Rs\.?|INR)\s*([\d,]+(?:\.\d{1,2})?)/i);
    if (!am) return null;
    const amount = parseFloat(am[1].replace(/,/g, ''));
    if (!(amount > 0)) return null;
    for (const re of NOTIF_NAME_PATTERNS) {
      const m = text.match(re);
      if (m) {
        const name = m[1].replace(/[.,;:•|]+$/, '').trim();
        if (name && name.length <= 60 && !/^(you|your|me|₹)/i.test(name)) return { time: n.time, amount, name };
      }
    }
    return null;
  }

  // ---------- Amazon Pay payment emails, read from the Gmail notification on the phone ----------
  // Amazon often sends no SMS for Amazon Pay balance payments, but does email. Kharcha never opens the
  // mailbox: the phone only records Gmail notifications that mention Amazon and an amount.
  const EMAIL_APPS = new Set(['com.google.android.gm']);
  const EMAIL_PAID = /\b(payment (?:of|for)|paid|debited|deducted|spent|successful(?:ly)?|completed)\b/i;
  const EMAIL_NOT_A_PAYMENT = /\b(refund(?:ed)?|credited|added to|top.?up|cashback|reward|scratch|offer|deal|sale|% off|coupon|otp|verification|shipped|out for delivery|delivered|arriving|order (?:placed|confirmed)|failed|declined|unsuccessful|reversed|cancel+ed|request(?:ed)?|received (?:₹|rs|inr|from)|statement|bill is due|due on)\b/i;
  const EMAIL_SHOP = [
    /\b(?:paid|payment (?:of|for) (?:₹|Rs\.?|INR)\s*[\d,.]+)\s+(?:(?:₹|Rs\.?|INR)\s*[\d,.]+\s+)?(?:to|at)\s+(.+?)(?:\s+(?:on|using|via|with|from|is|was|has|for|successful(?:ly)?)\b|\s*[.,!•|\n]|$)/i,
    /\b(?:at|to)\s+([A-Z][\w&'.\- ]{1,40}?)\s+(?:is|was|has been)?\s*successful/i,
  ];

  /** Gmail notification -> { time, amount, name } for an Amazon Pay payment, else null. */
  function parseAmazonEmail(n) {
    if (!EMAIL_APPS.has(n.pkg)) return null;
    const text = [n.title, n.text].filter(Boolean).join(' • ').replace(/\s+/g, ' ').trim();
    if (!/amazon|apay/i.test(text) || !EMAIL_PAID.test(text) || EMAIL_NOT_A_PAYMENT.test(text)) return null;
    const am = text.match(/(?:₹|Rs\.?|INR)\s*([\d,]+(?:\.\d{1,2})?)/i);
    if (!am) return null;
    const amount = parseFloat(am[1].replace(/,/g, ''));
    if (!(amount > 0)) return null;
    let name = null;
    for (const re of EMAIL_SHOP) {
      const m = text.match(re);
      if (m) { name = m[1].replace(/[.,;:•|]+$/, '').trim(); break; }
    }
    if (name && (/^(you|your|me|amazon pay|a\.in)$/i.test(name) || name.length > 40)) name = /^a\.in$/i.test(name) ? 'Amazon' : null;
    return { time: n.time, amount, name, text };
  }

  const EMAIL_MATCH_MS = 30 * 60 * 1000;

  /**
   * Amazon payment emails either name an SMS payment we already have (same amount, within 30 min) or
   * are payments with no SMS at all, which become their own transactions.
   */
  function amazonEmailPayments(parsed, notifications) {
    const emails = (notifications || []).map(parseAmazonEmail).filter(Boolean).sort((a, b) => a.time - b.time);
    const used = new Set();
    const names = {};
    const extra = [];
    const seenEmail = new Set();
    for (const e of emails) {
      const k = e.amount + ':' + Math.round(e.time / 60000);
      if (seenEmail.has(k)) continue; // the same email notified twice
      seenEmail.add(k);
      let best = null;
      for (const t of parsed) {
        if (t.direction !== 'debit' || used.has(t.id) || Math.abs(t.amount - e.amount) > 0.01) continue;
        const gap = Math.abs(t.date - e.time);
        if (gap <= EMAIL_MATCH_MS && (!best || gap < best.gap)) best = { t, gap };
      }
      if (best) {
        used.add(best.t.id);
        if (e.name) names[best.t.id] = e.name;
      } else {
        extra.push({
          id: 'mail:' + e.time + ':' + e.amount, date: e.time, bank: 'Amazon Pay (email)', body: e.text,
          direction: 'debit', amount: e.amount, account: null, payee: e.name, ref: null, p2a: false, viaEmail: true,
        });
      }
    }
    return { names, extra };
  }

  const MATCH_WINDOW_MS = 15 * 60 * 1000;

  /**
   * Pairs bank SMS debits with UPI app payment notifications (same amount, within 15 minutes).
   * Returns { byTxnId: {id: name}, byPayee: {payeeKey: name} } so names can be remembered for masked payees.
   */
  function matchNotifications(txns, notifications) {
    const payments = notifications.map(parseUpiNotification).filter(Boolean).sort((a, b) => a.time - b.time);
    const used = new Set();
    const byTxnId = {};
    const byPayee = {};
    for (const t of txns) {
      if (t.direction !== 'debit') continue;
      let best = -1;
      let bestGap = Infinity;
      payments.forEach((p, i) => {
        if (used.has(i) || Math.abs(p.amount - t.amount) > 0.01) return;
        const gap = Math.abs(p.time - t.date);
        if (gap <= MATCH_WINDOW_MS && gap < bestGap) { best = i; bestGap = gap; }
      });
      if (best >= 0) {
        used.add(best);
        byTxnId[t.id] = payments[best].name;
        const key = payeeKey(t.payee);
        if (key) byPayee[key] = payments[best].name;
      }
    }
    return { byTxnId, byPayee };
  }

  /**
   * Turns raw SMS [{id, address, date, body}] into transactions + unreadable bank messages.
   * opts: { labels, overrides, hints (payeeKey -> name), notifications: [{time, pkg, title, text}] }.
   * Returns newHints: payee names learned from notifications, to be persisted by the caller.
   */
  function buildTransactions(smsList, labels, overrides, opts) {
    const o = opts || {};
    const parsed = [];
    const unread = [];
    const seen = new Set();
    const sorted = [...smsList].sort((a, b) => b.date - a.date);
    for (const sms of sorted) {
      const bank = bankFromSender(sms.address);
      if (!bank) continue;
      const p = parse(sms.body);
      if (!p) {
        if (looksLikeMissedTxn(sms.body)) unread.push({ id: sms.id, date: sms.date, bank, body: sms.body });
        continue;
      }
      // Banks sometimes send the same alert twice, or card + UPI alerts for one payment
      if (p.ref) {
        const k = p.ref + ':' + p.direction;
        if (seen.has(k)) continue;
        seen.add(k);
      }
      parsed.push({ id: sms.id, date: sms.date, bank, body: sms.body, ...p });
    }
    const mail = amazonEmailPayments(parsed, o.notifications);
    parsed.push(...mail.extra);
    const matched = o.notifications && o.notifications.length
      ? matchNotifications(parsed, o.notifications)
      : { byTxnId: {}, byPayee: {} };
    const hints = Object.assign({}, o.hints || {}, matched.byPayee);
    const contacts = contactIndex(o.contacts);
    const txns = parsed.map((t) => {
      const hint = matched.byTxnId[t.id] || mail.names[t.id] || hints[payeeKey(t.payee)] || null;
      const c = classify(t, labels, overrides && overrides[t.id], hint, contacts, o.aiCats);
      // Amazon email without a shop name: the payment is real, the shop is unknown
      if (t.viaEmail && !t.payee && c.name === 'Unknown payee') c.name = 'Amazon Pay payment';
      return { ...t, upiName: hint, ...c };
    });
    // One example per payee, so a payee with many payments doesn't outweigh everything else
    const seenEx = new Set();
    const examples = txns.filter((t) => {
      if (t.direction !== 'debit' || (t.source !== 'learned' && t.source !== 'manual')) return false;
      const k = (t.payee ? payeeKey(t.payee) : 'id:' + t.id) + '|' + t.category;
      if (seenEx.has(k)) return false;
      seenEx.add(k);
      return true;
    });
    const model = trainLearner(examples);
    for (const t of txns) {
      if (t.direction !== 'debit' || t.source !== 'auto') continue;
      const guess = predict(model, t);
      if (guess) { t.category = guess.category; t.source = 'guess'; t.confidence = guess.confidence; }
    }
    return { txns, unread, newHints: matched.byPayee };
  }

  /** Latest known balance per prepaid wallet, from wallet SMS. */
  /**
   * Balance per wallet exactly as last stated: the newest balance SMS, or the balance you typed in if that's newer.
   * No arithmetic on top, since Amazon doesn't text for every top-up or payment. manual: { [wallet]: { balance, date } }
   */
  function walletBalances(txns, manual) {
    const out = {};
    const sorted = [...txns].sort((a, b) => b.date - a.date);
    const names = new Set([...txns.filter((t) => t.wallet).map((t) => t.wallet), ...Object.keys(manual || {})]);
    for (const w of names) {
      const sms = sorted.find((t) => t.wallet === w && t.balance != null);
      const m = manual && manual[w];
      if (m && (!sms || m.date >= sms.date)) out[w] = { balance: m.balance, date: m.date, source: 'manual' };
      else if (sms) out[w] = { balance: sms.balance, date: sms.date, source: 'sms' };
    }
    return out;
  }

  // ---------- Categories picked from a "you just spent" phone notification ----------
  // Same squashing as the Android side (SpendAlerts.quickKey) so payee lookups agree
  function quickKey(payee) { return String(payee || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }

  const QUICK_WINDOW = 20 * 60 * 1000;
  // pending: [{ id, time, amount, category }] -> [{ id, txnId, category }]; nearest unused debit with the same amount
  function matchQuickLabels(txns, pending) {
    const used = new Set();
    const out = [];
    for (const p of pending || []) {
      let best = null;
      for (const t of txns) {
        if (t.direction !== 'debit' || used.has(t.id) || Math.abs(t.amount - p.amount) > 0.01) continue;
        const gap = Math.abs(t.date - p.time);
        if (gap <= QUICK_WINDOW && (!best || gap < best.gap)) best = { t, gap };
      }
      if (best) { used.add(best.t.id); out.push({ id: p.id, txnId: best.t.id, category: p.category }); }
    }
    return out;
  }

  const api = {
    quickKey, matchQuickLabels, parseAmazonEmail,
    walletBalances, contactIndex, inContacts, trainLearner, predict, aiCandidates,
    CAT, CATEGORIES, CATEGORY_BY_NAME, NOT_SPENDING,
    parse, looksLikeMissedTxn, bankFromSender, matchMerchant, isOpaque, looksLikePerson,
    payeeKey, classify, buildTransactions, parseUpiNotification, matchNotifications,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KharchaCore = api;
})(typeof window !== 'undefined' ? window : globalThis);

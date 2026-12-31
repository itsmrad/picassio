import type { GraphicSpec } from "../src/index.ts";

type Hard = Partial<GraphicSpec> & Pick<GraphicSpec, "content">;

/**
 * What people really write that is hard to lay out: a short text, the longest texts allowed, the most
 * entries allowed, and a word that cannot be broken.
 */
export const HARD: Record<string, Record<"short" | "long" | "many" | "word", Hard["content"]>> = {
  hook: {
    short: { phrases: [{ text: "Stop." }, { text: "Look up" }] },
    long: {
      phrases: [
        { text: "Your kitchen sponge is dirty" },
        { text: "and it has more bacteria" },
        { text: "than the seat of your toilet" },
      ],
    },
    many: {
      phrases: [
        { text: "One bakery" },
        { text: "in a small town" },
        { text: "sold a loaf" },
        { text: "that never" },
        { text: "goes stale" },
        { text: "for forty days" },
      ],
    },
    word: { phrases: [{ text: "The Donaudampfschifffahrt" }, { text: "internationalisation" }] },
  },
  title: {
    short: { title: "Salt" },
    long: {
      kicker: "What nobody tells you at 20",
      title: "The first ten thousand is the *hardest money* you ever save",
      subtitle:
        "Three rules from people who began with nothing and still sleep well at night, every night",
    },
    many: {
      kicker: "Part three",
      title: "Why every river *bends*",
      subtitle: "A pebble, a fallen tree, and ten thousand years",
    },
    word: { title: "Unconstitutionally yours", subtitle: "Geschwindigkeitsbegrenzungen explained" },
  },
  chapter: {
    short: { number: 1, title: "Roots", of: 3 },
    long: {
      number: 12,
      of: 12,
      title: "The winter that nobody on the coast planned for",
      note: "How one frozen harbour changed the price of bread in every town along the river",
    },
    many: { number: 7, of: 12, title: "The bill arrives", note: "And nobody wants to pay it" },
    word: {
      number: 4,
      of: 6,
      title: "Telecommunications infrastructure",
      note: "Lebensmittelversorgung",
    },
  },
  number: {
    short: { value: 7, from: 3, label: "days" },
    long: {
      value: 1284500,
      from: 940000,
      prefix: "$",
      suffix: " per month",
      label: "is what the city pays for water that never reaches a tap",
      context:
        "The pipes are eighty years old, and one litre in three is lost on its way to a house",
      source: "Audit of the city water works, published in March 2026",
    },
    many: {
      value: 87.5,
      from: 62.5,
      suffix: "%",
      label: "of people skip breakfast on a workday",
      context: "Ten years ago it was not even two in three",
      source: "Food diary, 4,000 adults",
    },
    word: { value: 42, from: 12, suffix: " kWh", label: "Haushaltsstromverbrauch per week" },
  },
  bars: {
    short: {
      title: "Tea wins",
      bars: [
        { label: "Tea", value: 8 },
        { label: "Coffee", value: 5 },
      ],
    },
    long: {
      title: "A streaming habit costs *more per year* than most people think",
      bars: [
        { label: "Film and television", value: 1280, highlight: true },
        { label: "Music and podcasts", value: 540 },
        { label: "Cloud storage plan", value: 360 },
        { label: "Games subscription", value: 720 },
      ],
      prefix: "$",
      source: "Average of 2,000 households, prices of January 2026",
    },
    many: {
      title: "Where people spend *two hours* a day",
      bars: [
        { label: "India", value: 284 },
        { label: "Brazil", value: 552 },
        { label: "Germany", value: 231 },
        { label: "Japan", value: 226 },
        { label: "Nigeria", value: 413, highlight: true },
        { label: "Mexico", value: 479 },
        { label: "France", value: 298 },
        { label: "Indonesia", value: 341 },
      ],
      suffix: " min",
      source: "Phone use per day",
    },
    word: {
      title: "Ministries by staff",
      bars: [
        { label: "Telecommunications", value: 14200 },
        { label: "Landwirtschaftsamt", value: 9100 },
        { label: "Transport", value: 21800 },
      ],
    },
  },
  trend: {
    short: {
      title: "Rent went up",
      points: [
        { x: "2015", y: 9 },
        { x: "2025", y: 17 },
      ],
      prefix: "$",
    },
    long: {
      title: "The price of a small flat grew *twice as fast* as what we earn",
      points: [
        { x: "Jan 2016", y: 100, y2: 100 },
        { x: "Jan 2018", y: 118, y2: 104 },
        { x: "Jan 2020", y: 139, y2: 109, note: "Interest falls close to zero" },
        { x: "Jan 2022", y: 178, y2: 114 },
        { x: "Jan 2024", y: 191, y2: 123, note: "The first fall in thirteen yrs" },
        { x: "Jan 2026", y: 206, y2: 131 },
      ],
      name: "Price of a flat",
      name2: "What people earn",
      source: "Office for statistics, both lines start at 100 in 2016",
    },
    many: {
      title: "A year of *running* shows up slowly",
      points: Array.from({ length: 24 }, (_, i) => ({
        x: `Wk ${i * 2 + 1}`,
        y: Math.round(100 + i * 9 + Math.sin(i * 1.7) * 26),
        ...(i === 5 && { note: "Sprained ankle" }),
        ...(i === 14 && { note: "New shoes" }),
        ...(i === 20 && { note: "First half marathon" }),
      })),
      name: "Minutes a week",
    },
    word: {
      title: "Industrialisation in one line",
      points: [
        { x: "1850", y: 4 },
        { x: "1880", y: 22, note: "Elektrizitätsgesellschaft" },
        { x: "1910", y: 61 },
      ],
      suffix: "%",
    },
  },
  travel: {
    short: {
      thing: "ball",
      stops: [
        { label: "Start", value: 1 },
        { label: "End", value: 9 },
      ],
    },
    long: {
      thing: "coin",
      title: "What one dollar a day turns into when you wait",
      stops: [
        { label: "After the 1st year", value: 372 },
        { label: "After ten years", value: 5310 },
        { label: "After twenty years", value: 16120 },
        { label: "After forty years", value: 76800 },
      ],
      prefix: "$",
    },
    many: {
      thing: "train",
      title: "Five stops to the sea",
      stops: [
        { label: "Vienna" },
        { label: "Budapest" },
        { label: "Belgrade" },
        { label: "Sofia" },
        { label: "Istanbul" },
      ],
    },
    word: {
      thing: "ship",
      place: "sea",
      stops: [
        { label: "Thiruvananthapuram" },
        { label: "Llanfairpwllgwyn" },
        { label: "Reykjavik" },
      ],
    },
  },
  dialogue: {
    short: { people: [{ look: "maya" }], lines: [{ text: "No." }] },
    long: {
      people: [
        { look: "june", name: "Grandmother Rosalind" },
        { look: "omar", name: "Omar from the bank" },
      ],
      place: "city",
      lines: [
        {
          by: 0,
          text: "I have paid for this house *for thirty years*. Why does the letter say I owe you more?",
        },
        {
          by: 1,
          text: "Because the rate changed in March, and nobody called you. I am sorry. *Let me fix that*.",
        },
      ],
    },
    many: {
      people: [{ look: "sam" }, { look: "amara" }],
      lines: [
        { by: 0, text: "Did you water the plants?" },
        { by: 1, text: "Which plants?" },
        { by: 0, text: "The ones on the balcony." },
        { by: 1, text: "We have a balcony?" },
        { by: 0, text: "We had plants.", mood: "sad" },
      ],
    },
    word: {
      people: [{ look: "kenji", name: "Kenji" }],
      lines: [{ text: "Donaudampfschifffahrtsgesellschaft!" }],
    },
  },
  crowd: {
    short: { headline: "1 in 2 agree", count: 1, of: 2 },
    long: {
      headline: "*3 in 10* adults could not pay a surprise bill of four hundred",
      count: 3,
      of: 10,
      note: "Most of them have a full-time job and pay their rent on time",
      mood: "worried",
      place: "city",
    },
    many: {
      headline: "*9 in 10* new shops close within a decade",
      count: 9,
      of: 10,
      note: "Most in year two",
    },
    word: {
      headline: "*2 in 5* have Arachibutyrophobia",
      count: 2,
      of: 5,
      note: "Erdnussbutterunverträglichkeit",
    },
  },
  fill: {
    short: {
      of: "water",
      levels: [
        { label: "Full", value: 10 },
        { label: "Now", value: 3 },
      ],
    },
    long: {
      of: "coins",
      title: "Where all of the holiday money went in one week",
      levels: [
        { label: "Before the trip", value: 4200 },
        { label: "After the hotel", value: 2150 },
        { label: "After the food", value: 890 },
        { label: "At the airport", value: 35 },
      ],
      prefix: "$",
    },
    many: {
      of: "water",
      title: "Lake Mead since 2000",
      levels: [
        { label: "2000", value: 95 },
        { label: "2006", value: 57 },
        { label: "2012", value: 52 },
        { label: "2018", value: 38 },
        { label: "2022", value: 27 },
      ],
      full: 100,
      suffix: "%",
    },
    word: {
      of: "water",
      title: "Trinkwasserversorgung",
      levels: [
        { label: "Wasserspeicher", value: 81 },
        { label: "Verdunstung", value: 24 },
      ],
      suffix: "%",
    },
  },
  share: {
    short: {
      title: "Half is rent",
      parts: [
        { label: "Rent", value: 50 },
        { label: "Rest", value: 50 },
      ],
      suffix: "%",
    },
    long: {
      title: "Most of what you pay for a coffee *never reaches the farmer*",
      parts: [
        { label: "Rent, wages and shop", value: 62 },
        { label: "Milk, cup, lid and sugar", value: 17 },
        { label: "Roasting and transport", value: 13 },
        { label: "The farmer who grew it", value: 8 },
      ],
      suffix: "%",
      source: "Estimate for a cup of 3.50 in a large city, 2025",
    },
    many: {
      title: "Where a day goes",
      parts: [
        { label: "Sleep", value: 34 },
        { label: "Work", value: 31 },
        { label: "Phone", value: 17 },
        { label: "Food", value: 11 },
        { label: "Everything else", value: 7 },
      ],
      suffix: "%",
    },
    word: {
      title: "Spending by department",
      parts: [
        { label: "Sozialversicherung", value: 54 },
        { label: "Telecommunications", value: 28 },
        { label: "Defence", value: 18 },
      ],
      suffix: "%",
    },
  },
  rank: {
    short: { heading: "Best tea", items: [{ name: "Mint" }, { name: "Rose" }, { name: "Assam" }] },
    long: {
      heading: "Small towns where a house costs *less* today",
      items: [
        {
          name: "Sambuca di Sicilia, Italy",
          detail: "Old stone houses, sold at auction by the town",
        },
        { name: "Tochikubo Village, Japan", detail: "Farm houses with land that nobody inherited" },
        { name: "Albinen, Switzerland", detail: "The village pays families who stay for ten yrs" },
      ],
    },
    many: {
      heading: "Cities with the *best* street food",
      items: [
        { name: "Lima", detail: "Ceviche before noon", icon: "fish" },
        { name: "Istanbul", detail: "Simit on every corner" },
        { name: "Lagos", detail: "Suya after dark", icon: "flame" },
        { name: "Mumbai", detail: "Vada pav for a coin" },
        { name: "Taipei", detail: "Night markets till three" },
        { name: "Mexico City", detail: "Tacos al pastor" },
        { name: "Bangkok", detail: "Everything, everywhere" },
      ],
    },
    word: {
      heading: "Longest place names",
      items: [
        { name: "Mamungkukumpurangkuntjunya" },
        { name: "Llanfairpwllgwyngyll" },
        { name: "Chargoggagogg" },
      ],
    },
  },
  map: {
    short: { places: [{ label: "Oslo", at: { lat: 59.9, lon: 10.7 } }] },
    long: {
      heading: "The road that carried paper and silk to Rome",
      places: [
        { label: "Xi'an, where it began", at: { lat: 34.3, lon: 108.9 } },
        { label: "Kashgar and its markets", at: { lat: 39.5, lon: 76 } },
        { label: "Baghdad, city of paper", at: { lat: 33.3, lon: 44.4 } },
        { label: "Rome, at the other end", at: { lat: 41.9, lon: 12.5 } },
      ],
      route: true,
    },
    many: {
      heading: "One band, six nights",
      places: [
        { label: "Lisbon", at: { lat: 38.7, lon: -9.1 } },
        { label: "Madrid", at: { lat: 40.4, lon: -3.7 } },
        { label: "Paris", at: { lat: 48.9, lon: 2.4 } },
        { label: "Brussels", at: { lat: 50.8, lon: 4.4 } },
        { label: "Berlin", at: { lat: 52.5, lon: 13.4 } },
        { label: "Prague", at: { lat: 50.1, lon: 14.4 } },
      ],
      route: true,
    },
    word: {
      heading: "A long name",
      places: [{ label: "Thiruvananthapuram", at: { lat: 8.5, lon: 76.9 } }],
    },
  },
  list: {
    short: { heading: "Two rules", items: [{ text: "Save first" }, { text: "Spend later" }] },
    long: {
      heading: "What to check before you sign for a rented flat",
      items: [
        { text: "Turn on every tap and look under the sink for old water" },
        { text: "Ask who pays when the heating breaks in the middle of winter" },
        { text: "Photograph every scratch while the owner is in the room" },
      ],
    },
    many: {
      heading: "Five signs of a *bad* boss",
      items: [
        { text: "Calls you on a Sunday" },
        { text: "Takes the credit for your work" },
        { text: "Never says what is wrong" },
        { text: "Has favourites, and shows it" },
        { text: "Tells you that you are lucky" },
      ],
    },
    word: {
      heading: "Zusammengehörigkeitsgefühl",
      items: [
        { text: "Verantwortungsbewusstsein" },
        { text: "Hilfsbereitschaft" },
        { text: "Mut" },
      ],
    },
  },
  process: {
    short: { steps: [{ text: "Mix" }, { text: "Bake" }] },
    long: {
      heading: "How a plastic bottle becomes a warm jacket",
      steps: [
        { text: "You drop the bottle in the right bin", icon: "recycle" },
        { text: "A machine cuts it into small flakes", icon: "scissors" },
        { text: "The flakes melt and turn into thread", icon: "flame" },
        { text: "The thread is woven into soft fleece", icon: "shirt" },
      ],
    },
    many: {
      heading: "Bread without a machine",
      steps: [
        { text: "Mix flour and water", icon: "wheat" },
        { text: "Wait one hour", icon: "clock" },
        { text: "Fold it four times", icon: "hand" },
        { text: "Leave it overnight", icon: "moon" },
        { text: "Heat the iron pot", icon: "flame" },
        { text: "Bake forty minutes", icon: "check" },
      ],
    },
    word: {
      heading: "How laws are made",
      steps: [{ text: "Gesetzgebungsverfahren" }, { text: "Bekanntmachung" }, { text: "Law" }],
    },
  },
  causes: {
    short: { center: { text: "Rust" }, parts: [{ text: "Water" }, { text: "Air" }] },
    long: {
      center: { text: "The whole street loses its power at *nine*", icon: "zap" },
      parts: [
        { text: "Every oven is on at the same time", icon: "flame" },
        { text: "The cable is from nineteen seventy", icon: "plug" },
        { text: "Six new cars charge overnight here", icon: "car" },
      ],
    },
    many: {
      center: { text: "You sleep *badly*", icon: "moon" },
      parts: [
        { text: "Coffee after four", icon: "coffee" },
        { text: "A phone in bed", icon: "smartphone" },
        { text: "A warm room", icon: "thermometer" },
        { text: "Late dinners", icon: "utensils" },
        { text: "Worry", icon: "cloud" },
      ],
      flow: "in",
    },
    word: {
      center: { text: "Deindustrialisation" },
      parts: [
        { text: "Arbeitslosigkeit" },
        { text: "Bevölkerungsrückgang" },
        { text: "Haushaltsdefizit" },
      ],
      flow: "out",
    },
  },
  compare: {
    short: {
      left: { name: "Cats" },
      right: { name: "Dogs" },
      rows: [{ label: "Walks", left: "0", right: "3 a day" }],
    },
    long: {
      left: { name: "Renting a small flat", icon: "key" },
      right: { name: "Buying on a mortgage", icon: "house" },
      rows: [
        {
          label: "Money you need at once",
          left: "Two months of the rent",
          right: "A fifth of the price",
        },
        {
          label: "If the heating breaks",
          left: "The owner has to pay",
          right: "You pay for all of it",
        },
        {
          label: "If you want to move",
          left: "Three months of notice",
          right: "Half a year of selling",
        },
      ],
      winner: "left",
    },
    many: {
      left: { name: "Phone", icon: "smartphone" },
      right: { name: "Camera", icon: "camera" },
      rows: [
        { label: "Weight", left: "190 g", right: "1.2 kg" },
        { label: "Price", left: "$900", right: "$2,400" },
        { label: "In the dark", left: "Fair", right: "Superb" },
        { label: "Always with you", left: "Yes", right: "No" },
      ],
      winner: "right",
    },
    word: {
      left: { name: "Selbstständigkeit" },
      right: { name: "Festanstellung" },
      rows: [
        {
          label: "Krankenversicherung",
          left: "Eigenverantwortung",
          right: "Arbeitgeberbeteiligung",
        },
        { label: "Freiheit", left: "Viel", right: "Wenig" },
      ],
    },
  },
  timeline: {
    short: {
      events: [
        { when: "1969", text: "Moon" },
        { when: "2026", text: "Back again" },
      ],
    },
    long: {
      heading: "How one small bakery became the largest in town",
      events: [
        { when: "Spring 1998", text: "Two sisters rent a garage and bake sixty loaves each night" },
        { when: "Summer 2006", text: "A newspaper calls their rye bread the best in the country" },
        { when: "Winter 2019", text: "They buy the old mill and hire everybody who worked there" },
      ],
    },
    many: {
      heading: "The phone in your pocket",
      events: [
        { when: "1973", text: "The first call from a street" },
        { when: "1992", text: "The first text message" },
        { when: "2000", text: "A camera moves in" },
        { when: "2007", text: "The keys disappear" },
        { when: "2016", text: "So does the headphone jack" },
        { when: "2026", text: "It answers for you" },
      ],
    },
    word: {
      heading: "Rechtsschutzversicherungen",
      events: [
        { when: "1917", text: "Versicherungsgesellschaft founded" },
        { when: "1949", text: "Wiederaufbauprogramm" },
        { when: "2020", text: "Digitalisierungsoffensive" },
      ],
    },
  },
  quote: {
    short: { quote: "Keep going.", who: "Mum", image: "desert" },
    long: {
      quote:
        "I have not failed at anything in my life. I have only found out, slowly and at great cost, which of my many ideas were *not worth* the paper that I wrote them on at last.",
      who: "Professor Konstantin Oyelaran-Whitfield",
      role: "Inventor of the folding umbrella, in a late letter",
      image: "street",
    },
    many: {
      quote: "Nobody asks the river if it is tired. It simply *arrives*, and then it begins again.",
      who: "Ines Okafor",
      role: "Boat builder",
      image: "forest",
    },
    word: {
      quote: "Rindfleischetikettierungsüberwachung is one word.",
      who: "Wolfeschlegelsteinhausen",
      role: "Civil servant",
      image: "street",
    },
  },
  photo: {
    short: { image: "street", title: "Home" },
    long: {
      image: "forest",
      title: "The harbour before the wall was ever built",
      note: "Summer of 1931, taken from the roof of the fish market by a girl of eleven years",
    },
    many: {
      image: "desert",
      title: "Nobody lives here",
      note: "Forty degrees at nine in the morning",
    },
    word: { image: "street", title: "Hauptbahnhofsvorplatz", note: "Straßenbahnhaltestelle" },
  },
  album: {
    short: { photos: [{ image: "street" }, { image: "forest", caption: "Dusk" }] },
    long: {
      heading: "What the diver found under the old bridge",
      photos: [
        { image: "street", caption: "A bronze bell from the ship of the governor" },
        { image: "forest", caption: "Plates that were still stacked for a dinner" },
        { image: "desert", caption: "One leather shoe, size forty, never worn" },
      ],
    },
    many: {
      heading: "Six days on foot",
      photos: ["street", "forest", "desert", "street", "forest", "desert"].map((image, i) => ({
        image,
        caption: `Day ${i + 1}`,
      })),
    },
    word: {
      heading: "Sehenswürdigkeiten",
      photos: [{ image: "street", caption: "Kaiserwilhelmgedächtniskirche" }, { image: "desert" }],
    },
  },
  beforeAfter: {
    short: { before: { image: "street", label: "Then" }, after: { image: "forest", label: "Now" } },
    long: {
      before: { image: "desert", label: "The summer before rain" },
      after: { image: "forest", label: "Two years of planting" },
    },
    many: {
      before: { image: "street", label: "March 1987" },
      after: { image: "desert", label: "June 2026" },
    },
    word: {
      before: { image: "street", label: "Vorkriegsarchitektur" },
      after: { image: "forest", label: "Wiederaufbauprojekt" },
    },
  },
  callouts: {
    short: { image: "street", marks: [{ x: 0.5, y: 0.5, text: "Here" }] },
    long: {
      image: "forest",
      marks: [
        { x: 0.05, y: 0.1, text: "Salt always eats the paint in here first" },
        { x: 0.95, y: 0.5, text: "The hull was patched twice after a storm" },
        { x: 0.5, y: 0.95, text: "Nobody knows what this small door is for" },
      ],
    },
    many: {
      image: "street",
      marks: [
        { x: 0.12, y: 0.2, text: "Mirror" },
        { x: 0.4, y: 0.3, text: "Old lamp" },
        { x: 0.52, y: 0.42, text: "Cracked tile" },
        { x: 0.8, y: 0.6, text: "Hidden switch" },
        { x: 0.3, y: 0.85, text: "New floor" },
      ],
    },
    word: { image: "desert", marks: [{ x: 0.85, y: 0.3, text: "Geschwindigkeitsbegrenzung" }] },
  },
  chat: {
    short: {
      name: "Mo",
      messages: [
        { from: "them", text: "Up?" },
        { from: "me", text: "No" },
      ],
    },
    long: {
      name: "Landlord, second floor",
      messages: [
        {
          from: "me",
          text: "Hello, the water in the kitchen has been cold since Monday. Could you please have a look?",
        },
        {
          from: "them",
          text: "It is a very old house and it needs some time to warm up. Have you tried to be *patient*?",
        },
        {
          from: "me",
          text: "I have been patient for nine days now. My plants are wearing jumpers. Please send someone.",
        },
      ],
    },
    many: {
      name: "Grandma",
      messages: [
        { from: "me", text: "How long do I boil the eggs?" },
        { from: "them", text: "Until they are done." },
        { from: "me", text: "And how do I know when?" },
        { from: "them", text: "Your grandfather will complain." },
        { from: "me", text: "He is in Spain." },
        { from: "them", text: "Then boil them longer." },
        { from: "me", text: "Thank you, I think" },
      ],
    },
    word: {
      name: "Wolfeschlegelsteinhausen",
      messages: [
        { from: "them", text: "Donaudampfschifffahrtsgesellschaft!" },
        { from: "me", text: "What?" },
      ],
    },
  },
  post: {
    short: { name: "Ana", text: "Rain again." },
    long: {
      name: "Konstantin Oyelaran-White",
      handle: "@konstantin_oyelaran_whit",
      text: "I sold my car last March and bought a bicycle with the money. I have saved four thousand, lost nine kilos, and met every dog in my street. The only thing I miss is the *radio*. Ask me anything you like.",
      image: "street",
      likes: 1284500,
      comments: 48210,
      date: "Tuesday, 3 March 2026",
    },
    many: {
      name: "Tomas Vik",
      handle: "@tomasbakes",
      text: "It has a name now. It has *opinions*.",
      image: "desert",
      likes: 18400,
      comments: 962,
      date: "3 March",
    },
    word: {
      name: "Wolfeschlegelsteinhausen",
      text: "Donaudampfschifffahrtsgesellschaftskapitän is my job title.",
    },
  },
  code: {
    short: { lines: ["$ npm start"] },
    long: {
      title: "find-old-photos-and-move-them.sh",
      lines: [
        "$ find ~/Pictures -name '*.jpg' -mtime +365 -exec mv {} /old \\;",
        "$ ls /old | wc --lines && du --summarize --human-readable /old",
        "48210",
      ],
      notes: [{ from: 1, text: "Looks for photos that nobody has touched for a whole year" }],
    },
    many: {
      title: "greet.js",
      lines: [
        "import { friends } from './friends.js';",
        "",
        "// say hello once a day",
        "export function greet(hour) {",
        "  const word = hour < 12 ? 'Morning' : 'Hello';",
        "  for (const friend of friends) {",
        "    if (friend.asleep) continue;",
        "    console.log(`$" + "{word}, $" + "{friend.name}`);",
        "  }",
        "}",
        "",
        "greet(new Date().getHours());",
      ],
      notes: [
        { from: 1, text: "Names live in a file of their own" },
        { from: 5, text: "Before noon it says morning" },
        { from: 6, to: 9, text: "Whoever sleeps is left alone" },
        { from: 12, text: "This line starts it" },
      ],
    },
    word: {
      title: "one word",
      lines: ["averyveryveryveryveryveryveryveryverylongnamethatneverends()"],
    },
  },
  lowerThird: {
    short: { name: "Mo" },
    long: {
      name: "Dr. Konstantin Oyelaran-Whitfield",
      role: "Head of the institute for rivers, lakes and seas",
    },
    many: { name: "Mira Halvorsen", role: "Bridge engineer, North Harbour" },
    word: {
      name: "Wolfeschlegelsteinhausenbergerdorf",
      role: "Rechtsschutzversicherungsgesellschaften",
    },
  },
  end: {
    short: { title: "Bye" },
    long: {
      title: "Next week we open the door that nobody opens",
      action: "Follow so you do not miss it",
      icon: "bell",
      handle: "New episode every Friday at 8 o'clock",
    },
    many: {
      title: "Now it is *your* turn",
      action: "Try it tonight",
      icon: "flower",
      handle: "@smallkitchen",
    },
    word: { title: "Auf Wiederschauensveranstaltung", action: "Benachrichtigungen an" },
  },
};

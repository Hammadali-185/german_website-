/** Local product photos matched from name + description + category. */

const BASE = "/images/products";

const FILES = {
  hamburger: `${BASE}/hamburger.jpg`,
  cheeseburger: `${BASE}/cheeseburger.jpg`,
  doubleBurger: `${BASE}/double-burger.jpg`,
  bbqBurger: `${BASE}/bbq-burger.jpg`,
  chickenBurger: `${BASE}/chicken-burger.jpg`,
  veggieBurger: `${BASE}/veggie-burger.jpg`,
  specialBurger: `${BASE}/special-burger.jpg`,
  fries: `${BASE}/fries.jpg`,
  nuggets: `${BASE}/nuggets.jpg`,
  wings: `${BASE}/wings.jpg`,
  onionRings: `${BASE}/onion-rings.jpg`,
  calamari: `${BASE}/calamari.jpg`,
  fingerfood: `${BASE}/fingerfood.jpg`,
  pizzaMargherita: `${BASE}/pizza-margherita.jpg`,
  pizzaSalami: `${BASE}/pizza-salami.jpg`,
  pizzaHawaii: `${BASE}/pizza-hawaii.jpg`,
  pizzaTuna: `${BASE}/pizza-tuna.jpg`,
  pizzaVeggie: `${BASE}/pizza-veggie.jpg`,
  pizzaMeat: `${BASE}/pizza-meat.jpg`,
  pizzaSeafood: `${BASE}/pizza-seafood.jpg`,
  pizzaCheese: `${BASE}/pizza-cheese.jpg`,
  pizzaSpicy: `${BASE}/pizza-spicy.jpg`,
  pizzaChicken: `${BASE}/pizza-chicken.jpg`,
  pizzaDoener: `${BASE}/pizza-doener.jpg`,
  pizzaGeneric: `${BASE}/pizza-generic.jpg`,
  americanPizza: `${BASE}/american-pizza.jpg`,
  flammkuchen: `${BASE}/flammkuchen.jpg`,
  calzone: `${BASE}/calzone.jpg`,
  pizzabroetchen: `${BASE}/pizzabroetchen.jpg`,
  saladGreen: `${BASE}/salad-green.jpg`,
  saladChicken: `${BASE}/salad-chicken.jpg`,
  saladTuna: `${BASE}/salad-tuna.jpg`,
  saladGreek: `${BASE}/salad-greek.jpg`,
  saladGeneric: `${BASE}/salad-generic.jpg`,
  schnitzel: `${BASE}/schnitzel.jpg`,
  cordonBleu: `${BASE}/cordon-bleu.jpg`,
  springRolls: `${BASE}/spring-rolls.jpg`,
  samosa: `${BASE}/samosa.jpg`,
  mozzarellaSticks: `${BASE}/mozzarella-sticks.jpg`,
  chickenFingers: `${BASE}/chicken-fingers.jpg`,
  pastaBolo: `${BASE}/pasta-bolognese.jpg`,
  pastaCarbonara: `${BASE}/pasta-carbonara.jpg`,
  pastaSeafood: `${BASE}/pasta-seafood.jpg`,
  pastaCheese: `${BASE}/pasta-cheese.jpg`,
  pastaVeggie: `${BASE}/pasta-veggie.jpg`,
  pastaGeneric: `${BASE}/pasta-generic.jpg`,
  lasagne: `${BASE}/lasagne.jpg`,
  bakedPasta: `${BASE}/baked-pasta.jpg`,
  spaetzle: `${BASE}/spaetzle.jpg`,
  sauce: `${BASE}/sauce.jpg`,
  rice: `${BASE}/rice.jpg`,
  croquettes: `${BASE}/croquettes.jpg`,
  tacos: `${BASE}/tacos.jpg`,
  quesadilla: `${BASE}/quesadilla.jpg`,
  enchilada: `${BASE}/enchilada.jpg`,
  tiramisu: `${BASE}/tiramisu.jpg`,
  iceCream: `${BASE}/ice-cream.jpg`,
  muffin: `${BASE}/muffin.jpg`,
  casserole: `${BASE}/casserole.jpg`,
  risotto: `${BASE}/risotto.jpg`,
  curry: `${BASE}/curry.jpg`,
  biryani: `${BASE}/biryani.jpg`,
  gyros: `${BASE}/gyros.jpg`,
  doener: `${BASE}/doener.jpg`,
  doenerBox: `${BASE}/doener-box.jpg`,
  cola: `${BASE}/cola.jpg`,
  fanta: `${BASE}/fanta.jpg`,
  sprite: `${BASE}/sprite.jpg`,
  icedTea: `${BASE}/iced-tea.jpg`,
  energyDrink: `${BASE}/energy-drink.jpg`,
  water: `${BASE}/water.jpg`,
  schorle: `${BASE}/schorle.jpg`,
  drinkGeneric: `${BASE}/drink-generic.jpg`,
  offer: `/images/original/angebot.jpg`,
} as const;

const offerBySku: Record<string, string> = {
  "220": "/images/offers/220.jpg",
  "221": "/images/offers/221.jpg",
  "222": "/images/offers/222.jpg",
  "223": "/images/offers/223.jpg",
  "224": "/images/offers/224.jpg",
  "225": "/images/offers/225.jpg",
  "226": "/images/offers/226.jpg",
  "227": "/images/offers/227.jpg",
  "228": "/images/offers/228.jpg",
};

function textOf(name: string, description: string) {
  return `${name} ${description}`.toLowerCase();
}

function includesAny(haystack: string, needles: string[]) {
  return needles.some((needle) => haystack.includes(needle));
}

function burgerImage(name: string, description: string) {
  const title = name.toLowerCase();
  const text = `${name} ${description}`.toLowerCase();
  // Match the product title first so mixed boxes are not forced to one side item.
  if (includesAny(title, ["fingerfood", "finger food"])) return FILES.fingerfood;
  if (includesAny(title, ["kalamar", "calamar"])) return FILES.calamari;
  if (includesAny(title, ["onion ring"])) return FILES.onionRings;
  if (includesAny(title, ["nugget"])) return FILES.nuggets;
  if (includesAny(title, ["wing"])) return FILES.wings;
  if (includesAny(title, ["pommes", "frites"])) return FILES.fries;
  if (includesAny(title, ["vegetar", "veggie"])) return FILES.veggieBurger;
  if (includesAny(title, ["chicken finger", "crispy chicken"])) return FILES.chickenFingers;
  if (includesAny(title, ["chicken burger"])) return FILES.chickenBurger;
  if (includesAny(title, ["bbq"])) return FILES.bbqBurger;
  if (includesAny(title, ["spezial", "blitz"])) return FILES.specialBurger;
  if (includesAny(title, ["royal"])) return FILES.doubleBurger;
  if (includesAny(title, ["cheese", "käse"])) return FILES.cheeseburger;
  if (includesAny(title, ["hamburger"])) return FILES.hamburger;
  if (includesAny(title, ["burger"])) return FILES.hamburger;
  if (includesAny(text, ["kalamar", "calamar"])) return FILES.calamari;
  if (includesAny(text, ["nugget"])) return FILES.nuggets;
  if (includesAny(text, ["wing"])) return FILES.wings;
  if (includesAny(text, ["onion ring"])) return FILES.onionRings;
  if (includesAny(text, ["fingerfood", "finger food"])) return FILES.fingerfood;
  if (includesAny(text, ["pommes", "frites", "fries"])) return FILES.fries;
  if (includesAny(text, ["vegetar", "veggie"])) return FILES.veggieBurger;
  if (includesAny(text, ["chicken finger"])) return FILES.chickenFingers;
  if (includesAny(text, ["chicken burger", "hähnchen"])) return FILES.chickenBurger;
  if (includesAny(text, ["bbq"])) return FILES.bbqBurger;
  if (includesAny(text, ["spezial", "blitz", "jalapeno"])) return FILES.specialBurger;
  if (includesAny(text, ["royal", "doppelt", "2x", "double"])) return FILES.doubleBurger;
  if (includesAny(text, ["cheese", "käse"])) return FILES.cheeseburger;
  if (includesAny(text, ["burger", "hamburger"])) return FILES.hamburger;
  return FILES.hamburger;
}

function pizzaImage(name: string, description: string) {
  const title = name.toLowerCase();
  const text = `${name} ${description}`.toLowerCase();
  if (includesAny(title, ["pizzabrot", "pizzabrötchen", "broetchen", "brötchen"])) return FILES.pizzabroetchen;
  if (includesAny(title, ["diavolo", "peproni", "peperoni", "sucuk", "zingara", "bombe"])) return FILES.pizzaSpicy;
  if (includesAny(title, ["margherita"])) return FILES.pizzaMargherita;
  if (includesAny(title, ["marinara"]) && !includesAny(title, ["pasta"])) return FILES.pizzaMargherita;
  if (includesAny(title, ["hawaii"])) return FILES.pizzaHawaii;
  if (includesAny(title, ["thunfisch", "sardellen"])) return FILES.pizzaTuna;
  if (includesAny(title, ["shrimp", "lachs", "pescatore"])) return FILES.pizzaSeafood;
  if (includesAny(title, ["döner", "doener", "doner"])) return FILES.pizzaDoener;
  if (includesAny(title, ["hähnchen", "haehnchen"]) || (includesAny(title, ["hollandaise"]) && includesAny(text, ["hähnchen", "haehnchen", "chicken"]))) {
    return FILES.pizzaChicken;
  }
  if (includesAny(title, ["hollandaise"])) return FILES.pizzaChicken;
  if (includesAny(title, ["4 formaggi", "formaggi", "giovanni"])) return FILES.pizzaCheese;
  if (includesAny(title, ["vegetar", "funghi", "primavera", "rucola", "spinat", "kartoffel"])) return FILES.pizzaVeggie;
  if (includesAny(title, ["salami"])) return FILES.pizzaSalami;
  if (includesAny(title, ["schinken", "hackfleisch", "bolognese", "bacon", "bbq", "milano", "balkan", "roma", "chef", "capricciosa", "spezial", "fahne", "toni's", "toni"])) {
    return FILES.pizzaMeat;
  }
  if (includesAny(text, ["diavolo", "scharf", "peperoni", "peproni", "sucuk"])) return FILES.pizzaSpicy;
  if (includesAny(text, ["hawaii", "ananas"])) return FILES.pizzaHawaii;
  if (includesAny(text, ["thunfisch", "tuna", "sardellen"])) return FILES.pizzaTuna;
  if (includesAny(text, ["shrimp", "lachs", "pescatore", "meeres"])) return FILES.pizzaSeafood;
  if (includesAny(text, ["döner", "doener", "doner"])) return FILES.pizzaDoener;
  if (includesAny(text, ["hähnchen", "haehnchen", "chicken"])) return FILES.pizzaChicken;
  if (includesAny(text, ["4 formaggi", "formaggi"])) return FILES.pizzaCheese;
  if (includesAny(text, ["vegetar", "funghi", "primavera", "rucola", "spinat", "kartoffel"])) return FILES.pizzaVeggie;
  if (includesAny(text, ["salami"])) return FILES.pizzaSalami;
  if (includesAny(text, ["schinken", "hackfleisch", "bolognese", "bacon", "bbq", "milano", "balkan", "roma", "chef", "capricciosa", "spezial", "fahne"])) {
    return FILES.pizzaMeat;
  }
  return FILES.pizzaGeneric;
}

function saladImage(text: string) {
  if (includesAny(text, ["hähnchen", "pute", "chicken"])) return FILES.saladChicken;
  if (includesAny(text, ["thunfisch", "nizza"])) return FILES.saladTuna;
  if (includesAny(text, ["athen", "griech", "feta", "bauer", "mozzarella"])) return FILES.saladGreek;
  if (includesAny(text, ["grün", "gurke", "tomaten"])) return FILES.saladGreen;
  return FILES.saladGeneric;
}

function pastaImage(text: string) {
  if (includesAny(text, ["bolognese"])) return FILES.pastaBolo;
  if (includesAny(text, ["carbonara", "alla panna"])) return FILES.pastaCarbonara;
  if (includesAny(text, ["marinara", "lachs", "meeres"])) return FILES.pastaSeafood;
  if (includesAny(text, ["gorgonzola", "formaggi", "käse"])) return FILES.pastaCheese;
  if (includesAny(text, ["funghi", "broccoli", "primavera", "napoli"])) return FILES.pastaVeggie;
  return FILES.pastaGeneric;
}

function drinkImage(text: string) {
  if (includesAny(text, ["cola", "mezzo"])) return FILES.cola;
  if (includesAny(text, ["fanta"])) return FILES.fanta;
  if (includesAny(text, ["sprite"])) return FILES.sprite;
  if (includesAny(text, ["ice tea", "lipton", "fuze"])) return FILES.icedTea;
  if (includesAny(text, ["red bull", "energy"])) return FILES.energyDrink;
  if (includesAny(text, ["wasser", "mineral"])) return FILES.water;
  if (includesAny(text, ["schorle", "apfel"])) return FILES.schorle;
  return FILES.drinkGeneric;
}

/**
 * Pick a product photo that fits the item. Category image is only a last resort for callers.
 */
export function resolveProductImage(input: {
  sku?: string | null;
  name: string;
  description?: string | null;
  categorySlug?: string | null;
  isOffer?: boolean;
  storedImage?: string | null;
}): string | null {
  if (input.storedImage?.trim()) return input.storedImage.trim();
  if (input.isOffer && input.sku && offerBySku[input.sku]) return offerBySku[input.sku];

  const slug = (input.categorySlug ?? "").toLowerCase();
  const text = textOf(input.name, input.description ?? "");

  if (slug === "angebot" || input.isOffer) return offerBySku[input.sku ?? ""] ?? FILES.offer;
  if (slug.includes("burger") || slug.includes("fast-food")) return burgerImage(input.name, input.description ?? "");
  if (slug === "pizzen") return pizzaImage(input.name, input.description ?? "");
  if (slug === "american-pizza") return FILES.americanPizza;
  if (slug === "flammkuchen") return FILES.flammkuchen;
  if (slug === "calzone") return FILES.calzone;
  if (slug === "pizzabroetchen") return FILES.pizzabroetchen;
  if (slug === "salate") return saladImage(text);
  if (slug === "putenschnitzel") {
    return includesAny(text, ["cordon"]) ? FILES.cordonBleu : FILES.schnitzel;
  }
  if (slug === "vorspeisen") {
    if (includesAny(text, ["samosa"])) return FILES.samosa;
    if (includesAny(text, ["frühlingsrolle", "fruehlingsrolle", "spring"])) return FILES.springRolls;
    if (includesAny(text, ["mozzarella stick"])) return FILES.mozzarellaSticks;
    if (includesAny(text, ["nugget", "chilichesse"])) return FILES.nuggets;
    if (includesAny(text, ["finger", "chicken"])) return FILES.chickenFingers;
    return FILES.fingerfood;
  }
  if (slug === "pasta") return pastaImage(text);
  if (slug === "al-forno") {
    if (includesAny(text, ["lasagne"])) return FILES.lasagne;
    if (includesAny(text, ["spätzle", "spaetzle", "käsespätzle"])) return FILES.spaetzle;
    return FILES.bakedPasta;
  }
  if (slug === "beilagen-und-sauce") {
    if (includesAny(text, ["pommes", "frites"])) return FILES.fries;
    if (includesAny(text, ["reis"])) return FILES.rice;
    if (includesAny(text, ["kroket"])) return FILES.croquettes;
    return FILES.sauce;
  }
  if (slug === "tacos") {
    if (includesAny(text, ["quesadilla"])) return FILES.quesadilla;
    if (includesAny(text, ["enchil"])) return FILES.enchilada;
    return FILES.tacos;
  }
  if (slug === "dessert") {
    if (includesAny(text, ["tiramisu"])) return FILES.tiramisu;
    if (includesAny(text, ["muffin"])) return FILES.muffin;
    return FILES.iceCream;
  }
  if (slug === "auflaeufe") return FILES.casserole;
  if (slug === "reisgerichte") return FILES.risotto;
  if (slug === "indisches") {
    return includesAny(text, ["biryani"]) ? FILES.biryani : FILES.curry;
  }
  if (slug === "gyros") return FILES.gyros;
  if (slug === "doenergerichte") {
    return includesAny(text, ["box"]) ? FILES.doenerBox : FILES.doener;
  }
  if (slug === "getraenke") return drinkImage(text);

  if (includesAny(text, ["burger"])) return burgerImage(input.name, input.description ?? "");
  if (includesAny(text, ["pizza"])) return pizzaImage(input.name, input.description ?? "");
  return null;
}

export const productImageFiles = FILES;

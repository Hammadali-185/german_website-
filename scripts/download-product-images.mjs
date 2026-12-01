/**
 * Builds frontend/public/images/products from Unsplash (when available)
 * and local category photos as reliable fallbacks.
 */
import { copyFileSync, createWriteStream, existsSync, mkdirSync, statSync } from "node:fs";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "frontend", "public", "images", "products");
const originalDir = path.join(root, "frontend", "public", "images", "original");
mkdirSync(outDir, { recursive: true });

const remote = {
  "hamburger.jpg": "1568901346375-23c9450c58cd",
  "cheeseburger.jpg": "1572802419224-296b0aeee0d9",
  "double-burger.jpg": "1553979459-d2229ba7433b",
  "bbq-burger.jpg": "1594212699903-ec8a3eca50f5",
  "chicken-burger.jpg": "1606755962773-d324e0a13086",
  "veggie-burger.jpg": "1520072959219-c595dc870360",
  "special-burger.jpg": "1565299501173-75ba9d4da8e1",
  "fries.jpg": "1573080496219-bb080dd4f877",
  "nuggets.jpg": "1562967914-608f82629710",
  "wings.jpg": "1527477396000-e27173b57500",
  "onion-rings.jpg": "1639024471280-224c4a0f0a0d",
  "calamari.jpg": "1599487488170-d11ec9c172f0",
  "fingerfood.jpg": "1626645738196-c2a7c87a8f58",
  "pizza-margherita.jpg": "1574071318508-1cdbab80d002",
  "pizza-salami.jpg": "1513104890138-7c749659a591",
  "pizza-hawaii.jpg": "1565299624946-b28f40a0ae38",
  "pizza-tuna.jpg": "1604382354936-07c5d9983bd8",
  "pizza-veggie.jpg": "1571407970349-486db7bf78fe",
  "pizza-meat.jpg": "1593560708920-61dd98c46a4e",
  "pizza-seafood.jpg": "1565299585323-38174c4aab6d",
  "pizza-cheese.jpg": "1548365328-8c6dbfab0c1f",
  "pizza-spicy.jpg": "1601924582970-9238bcb495d6",
  "pizza-chicken.jpg": "1571997478779-2adcbbe9ab2f",
  "pizza-doener.jpg": "1590947132387-155cc02f3212",
  "pizza-generic.jpg": "1506354666786-959d6d497370",
  "american-pizza.jpg": "1594007654729-407eedc4be65",
  "flammkuchen.jpg": "1628840042765-356cda07504e",
  "calzone.jpg": "1536964549204-cce9eab227bd",
  "pizzabroetchen.jpg": "1506280754576-f6fa8a873550",
  "salad-green.jpg": "1512621776951-a57141f2eefd",
  "salad-chicken.jpg": "1546069901-ba9599a7e63c",
  "salad-tuna.jpg": "1546793665-c74683fff632",
  "salad-greek.jpg": "1540180760-4f0a0c0c0c0c",
  "salad-generic.jpg": "1512621776951-a57141f2eefd",
  "schnitzel.jpg": "1604908176997-125f25cc6f3d",
  "cordon-bleu.jpg": "1604908176997-125f25cc6f3d",
  "spring-rolls.jpg": "1534422298391-e4f8c172dddb",
  "samosa.jpg": "1601050690597-df0568f70950",
  "mozzarella-sticks.jpg": "1531749668029-2db88e4276c7",
  "chicken-fingers.jpg": "1626645738196-c2a7c87a8f58",
  "pasta-bolognese.jpg": "1621996346565-e3dbc646d9a9",
  "pasta-carbonara.jpg": "1612874740290-aadfe9b5ae4a",
  "pasta-seafood.jpg": "1563379926898-05f4575a45d8",
  "pasta-cheese.jpg": "1473093295043-cdd812d0e601",
  "pasta-veggie.jpg": "1551183053-bf91a1d81141",
  "pasta-generic.jpg": "1551183053-bf91a1d81141",
  "lasagne.jpg": "1574894709920-11b28e7367e3",
  "baked-pasta.jpg": "1588013273468-315fd88ea43a",
  "spaetzle.jpg": "1608039829572-78524f79c4c7",
  "sauce.jpg": "1472476443507-c7b0e30595f3",
  "rice.jpg": "1536304993881-ff6e9eefa2a6",
  "croquettes.jpg": "1573080496219-bb080dd4f877",
  "tacos.jpg": "1551506634-1c0c0c0c0c0c",
  "quesadilla.jpg": "1618040996337-56904b7850b9",
  "enchilada.jpg": "1626700051175-6818013e1d4f",
  "tiramisu.jpg": "1571877226300-2a8f0c0c0c0c",
  "ice-cream.jpg": "1497034825429-c336f4a0f0a0",
  "muffin.jpg": "1607958996333-41aef7caefaa",
  "casserole.jpg": "1547592166-23ac45744acd",
  "risotto.jpg": "1476124369491-e7addf5db371",
  "curry.jpg": "1585937421612-70a008356fbe",
  "biryani.jpg": "1585937421612-70a008356fbe",
  "gyros.jpg": "1529006557810-274b9b2fc783",
  "doener.jpg": "1529006557810-274b9b2fc783",
  "doener-box.jpg": "1626082927389-6cd097cdc6ec",
  "cola.jpg": "1629203851122-3726ecdf080e",
  "fanta.jpg": "1629203851122-3726ecdf080e",
  "sprite.jpg": "1629203851122-3726ecdf080e",
  "iced-tea.jpg": "1556679343-c7306c1976bc",
  "energy-drink.jpg": "1629203851122-3726ecdf080e",
  "water.jpg": "1548839140-29a749e1cf4d",
  "schorle.jpg": "1556679343-c7306c1976bc",
  "drink-generic.jpg": "1629203851122-3726ecdf080e",
};

const local = {
  "american-pizza.jpg": "american-pizza.jpg",
  "flammkuchen.jpg": "flammkuchen.jpg",
  "calzone.jpg": "calzone.jpg",
  "pizzabroetchen.jpg": "pizzabroetchen.jpg",
  "salad-green.jpg": "Salate.jpg",
  "salad-chicken.jpg": "Salate.jpg",
  "salad-tuna.jpg": "Salate.jpg",
  "salad-greek.jpg": "Salate.jpg",
  "salad-generic.jpg": "Salate.jpg",
  "schnitzel.jpg": "putenschnitzel.jpg",
  "cordon-bleu.jpg": "putenschnitzel.jpg",
  "spring-rolls.jpg": "vorspeisen.jpg",
  "samosa.jpg": "indisches.jpg",
  "mozzarella-sticks.jpg": "vorspeisen.jpg",
  "chicken-fingers.jpg": "burger-und-fast-food.jpg",
  "pasta-bolognese.jpg": "pasta.jpg",
  "pasta-carbonara.jpg": "pasta.jpg",
  "pasta-seafood.jpg": "pasta.jpg",
  "pasta-cheese.jpg": "pasta.jpg",
  "pasta-veggie.jpg": "pasta.jpg",
  "pasta-generic.jpg": "pasta.jpg",
  "lasagne.jpg": "al-forno.jpg",
  "baked-pasta.jpg": "al-forno.jpg",
  "spaetzle.jpg": "al-forno.jpg",
  "sauce.jpg": "beilagen-und-sauce.jpg",
  "rice.jpg": "reisgerichte.jpg",
  "croquettes.jpg": "beilagen-und-sauce.jpg",
  "tacos.jpg": "tacos.jpg",
  "quesadilla.jpg": "tacos.jpg",
  "enchilada.jpg": "tacos.jpg",
  "tiramisu.jpg": "dessert.jpg",
  "ice-cream.jpg": "dessert.jpg",
  "muffin.jpg": "dessert.jpg",
  "casserole.jpg": "auflaeufe.jpg",
  "risotto.jpg": "reisgerichte.jpg",
  "curry.jpg": "indisches.jpg",
  "biryani.jpg": "indisches.jpg",
  "gyros.jpg": "gyros.jpg",
  "doener.jpg": "doenergerichte.jpg",
  "doener-box.jpg": "doenergerichte.jpg",
  "cola.jpg": "getraenke.jpg",
  "fanta.jpg": "getraenke.jpg",
  "sprite.jpg": "getraenke.jpg",
  "iced-tea.jpg": "getraenke.jpg",
  "energy-drink.jpg": "getraenke.jpg",
  "water.jpg": "getraenke.jpg",
  "schorle.jpg": "getraenke.jpg",
  "drink-generic.jpg": "getraenke.jpg",
  "pizza-generic.jpg": "pizzen.jpg",
  "fingerfood.jpg": "burger-und-fast-food.jpg",
};

function hasFile(file) {
  const target = path.join(outDir, file);
  return existsSync(target) && statSync(target).size > 4000;
}

function copyLocal(file) {
  const sourceName = local[file];
  if (!sourceName) return false;
  const source = path.join(originalDir, sourceName);
  if (!existsSync(source)) return false;
  copyFileSync(source, path.join(outDir, file));
  console.log("local", file, "<-", sourceName);
  return true;
}

async function download(file, id) {
  if (hasFile(file)) {
    console.log("skip", file);
    return true;
  }
  const url = `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=900&q=80`;
  try {
    const response = await fetch(url, { redirect: "follow" });
    if (!response.ok || !response.body) return false;
    await pipeline(Readable.fromWeb(response.body), createWriteStream(path.join(outDir, file)));
    if (!hasFile(file)) return false;
    console.log("remote", file);
    return true;
  } catch {
    return false;
  }
}

const files = new Set([...Object.keys(remote), ...Object.keys(local)]);
let missing = 0;
for (const file of files) {
  if (hasFile(file)) {
    console.log("skip", file);
    continue;
  }
  const id = remote[file];
  const ok = id ? await download(file, id) : false;
  if (!ok && !copyLocal(file)) {
    const source = path.join(originalDir, "pizzen.jpg");
    if (existsSync(source)) {
      copyFileSync(source, path.join(outDir, file));
      console.log("last-resort", file);
    } else {
      missing += 1;
      console.error("missing", file);
    }
  }
}
console.log("complete, missing", missing);
if (missing) process.exitCode = 1;

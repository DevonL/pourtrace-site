/* Brew Kit viewer — decodes the URL fragment (base64url →
 * raw-DEFLATE → JSON) and renders it. DOM is built with
 * createElement/textContent only: kit strings never touch
 * innerHTML. */

// The App Store button stays hidden while this is empty.
const APP_STORE_ID = "";

const CUP_AXES = [
  ["sweetness", "Sweetness"], ["acidity", "Acidity"],
  ["clarity", "Clarity"], ["separation", "Separation"],
  ["finish", "Finish"], ["body", "Body"],
];
const BALANCE_WORDS = ["Sour", "Slightly sour", "Balanced",
                       "Slightly bitter", "Bitter"];

let fahrenheit = false;

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined && text !== null) n.textContent = text;
  return n;
}

function fail(text) {
  const card = el("div", "card");
  card.appendChild(el("h2", null, "Brew Kit"));
  card.appendChild(el("p", "muted", text));
  document.getElementById("body").appendChild(card);
}

function fromB64url(s) {
  let b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  while (b64.length % 4) b64 += "=";
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function decode(payload) {
  const ds = new DecompressionStream("deflate-raw");
  const stream = new Blob([fromB64url(payload)]).stream()
    .pipeThrough(ds);
  const text = await new Response(stream).text();
  return JSON.parse(text);
}

// "1,900" and "39.4", as the app writes amounts.
const GRAMS = new Intl.NumberFormat("en-US",
  { maximumFractionDigits: 1, roundingMode: "halfEven" });

function fmtG(v) {
  if (v === undefined || v === null) return null;
  return GRAMS.format(v) + " g";
}

function fmtTemp(c) {
  if (c === undefined || c === null) return null;
  const v = fahrenheit ? c * 9 / 5 + 32 : c;
  const n = Math.round(v * 10) / 10;
  return String(n).replace(/\.0$/, "") + (fahrenheit ? " °F" : " °C");
}

function fmtDur(s) {
  if (s === undefined || s === null) return null;
  return s < 60 ? s + " s" : fmtClock(s);
}

/* "0:45", and "14 h" from two hours on: 840:00 says little. */
function fmtClock(s) {
  if (s === undefined || s === null) return null;
  if (s >= 7200) return fmtHours(s);
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}

/* "45 min", "14 h", "12 h 30 min" */
function fmtHours(s) {
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60);
  if (!h) return m + " min";
  return h + " h" + (m ? " " + m + " min" : "");
}

/* "2:00", "1:00–1:30". From an hour on, "14 h" or "8–12 h". */
function fmtSteep(from, to) {
  if (from < 3600) {
    return fmtDur(from) + (to ? "–" + fmtDur(to) : "");
  }
  if (!(to > from)) return fmtHours(from);
  return from % 3600 === 0 && to % 3600 === 0
    ? from / 3600 + "–" + to / 3600 + " h"
    : fmtHours(from) + "–" + fmtHours(to);
}

/* TimeTarget encodes as {"about":{"_0":180}} or
 * {"range":{"_0":a,"_1":b}} from Swift's enum Codable. */
function timeTarget(t) {
  if (!t) return null;
  if (t.about) return "About " + fmtDur(t.about._0);
  if (t.by) return "By " + fmtDur(t.by._0);
  if (t.range) {
    const a = Math.min(t.range._0, t.range._1);
    const b = Math.max(t.range._0, t.range._1);
    return fmtDur(a) + "–" + fmtDur(b);
  }
  return null;
}

/* ---- Step names ---- */

// What each step is called, in the app's words. `bloom` is the first
// of several pours.
const STEP_NAMES = {
  bloom: "Bloom to", pour: "Pour to",
  swirl: "Swirl", stir: "Stir", steep: "Steep",
  closeValve: "Close switch", openValve: "Open switch",
  press: "Press", pull: "Pull", remove: "Remove dripper",
};
// Brewers with names of their own. Methods are free text, so a brewer
// counts when `is` finds it in the lowercased name.
const BREWER_STEP_NAMES = [
  { is: m => m.includes("pulsar"), names: {
    closeValve: "Close valve", openValve: "Open valve",
  } },
  { is: m => m.includes("clever"), names: {
    closeValve: "Lift off the mug", openValve: "Set on the mug",
  } },
  // A cold drip tower drips instead of steeping, so it isn't one.
  { is: m => /cold[ -]?brew/.test(m) && !m.includes("drip"), names: {
    bloom: "Pour to",
    pull: "Pull the stopper", remove: "Remove the grounds",
  } },
];

function stepNames(method) {
  const m = typeof method === "string" ? method.toLowerCase() : "";
  return Object.assign({}, STEP_NAMES,
    ...BREWER_STEP_NAMES.filter(b => b.is(m)).map(b => b.names));
}

function stepTitle(s, plan) {
  const names = stepNames(plan.method);
  switch (s.kind) {
    case "pour": {
      const g = s.to * plan.yieldG;
      if (typeof s.to !== "number" || !plan.yieldG
          || !Number.isFinite(g)) return "Pour";
      const pours = plan.steps.filter(x => x.kind === "pour");
      const isBloom = pours.length >= 2 && pours[0] === s;
      return (isBloom ? names.bloom : names.pour) + " " + fmtG(g);
    }
    case "steep":
      return names.steep
        + (Number.isFinite(s.dur) ? " " + fmtSteep(s.dur, s.durMax) : "");
    default:
      // A step this page doesn't know goes by its note.
      return Object.hasOwn(names, s.kind) ? names[s.kind]
        : s.note || "Step";
  }
}

/* The step's note, unless its title already says it. */
function stepNote(s, title) {
  const note = s.note;
  if (!note || note === title) return null;
  return s.kind === "openValve" && typeof note === "string"
    && note.toLowerCase() === title.toLowerCase() + " to drain"
    ? null : note;
}

/* ---- SVG ---- */

function svgEl(tag, attrs) {
  const n = document.createElementNS(
    "http://www.w3.org/2000/svg", tag);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  return n;
}

function radarSVG(cup) {
  const size = 240, c = size / 2, r = c - 34;
  const svg = svgEl("svg", { viewBox: `0 0 ${size} ${size}`,
    class: "radar", role: "img" });
  svg.appendChild(svgEl("title", {}))
    .textContent = "Cup profile";
  const v = (i, val) => {
    const a = -Math.PI / 2 + i * Math.PI / 3;
    return [c + r * val * Math.cos(a), c + r * val * Math.sin(a)];
  };
  for (let ring = 1; ring <= 5; ring++) {
    const pts = CUP_AXES.map((_, i) =>
      v(i, ring / 5).join(",")).join(" ");
    svg.appendChild(svgEl("polygon", { points: pts, fill: "none",
      stroke: "var(--rule)", "stroke-width": 1 }));
  }
  for (let i = 0; i < 6; i++) {
    const [x, y] = v(i, 1);
    svg.appendChild(svgEl("line", { x1: c, y1: c, x2: x, y2: y,
      stroke: "var(--rule)", "stroke-width": 1 }));
  }
  const vals = CUP_AXES.map(([k]) => cup[k] || 0);
  if (vals.some(x => x > 0)) {
    const pts = vals.map((x, i) => v(i, x / 5).join(",")).join(" ");
    svg.appendChild(svgEl("polygon", { points: pts,
      fill: "var(--accent)", "fill-opacity": 0.18,
      stroke: "var(--accent)", "stroke-width": 2 }));
    vals.forEach((x, i) => {
      if (x <= 0) return;
      const [px, py] = v(i, x / 5);
      svg.appendChild(svgEl("circle", { cx: px, cy: py, r: 3.4,
        fill: "var(--accent)" }));
    });
  }
  CUP_AXES.forEach(([_, title], i) => {
    const [x, y] = v(i, 1.16);
    const t = svgEl("text", { x, y,
      "text-anchor": i === 0 || i === 3 ? "middle"
        : (i < 3 ? "start" : "end"),
      "dominant-baseline": i === 0 ? "auto" : "middle",
      class: "axis" });
    t.textContent = title;
    svg.appendChild(t);
  });
  return svg;
}

function curveSVG(curve) {
  const w = 320, h = 90, pad = 4;
  const svg = svgEl("svg", { viewBox: `0 0 ${w} ${h}`,
    class: "curve", role: "img" });
  svg.appendChild(svgEl("title", {})).textContent = "Pour curve";
  const maxT = Math.max(1, curve[curve.length - 1][0]);
  const maxG = Math.max(1, ...curve.map(p => p[1]));
  const pts = curve.map(p =>
    [pad + p[0] / maxT * (w - 2 * pad),
     h - pad - Math.max(0, p[1]) / maxG * (h - 2 * pad)]);
  svg.appendChild(svgEl("polyline", {
    points: pts.map(p => p.join(",")).join(" "),
    fill: "none", stroke: "var(--accent)", "stroke-width": 2,
    "stroke-linejoin": "round", "stroke-linecap": "round" }));
  return svg;
}

/* ---- Sections ---- */

/* `rating` is whole stars. `ratingHalves` counts half stars (3.5 is
   7) and only counts when it agrees with the whole rating. */
function starValue(result) {
  const whole = result.rating;
  if (!Number.isInteger(whole) || whole < 1 || whole > 5) return 0;
  const halves = result.ratingHalves;
  return Number.isInteger(halves) && halves <= 10
    && Math.floor(halves / 2) === whole ? halves / 2 : whole;
}

function stars(rating) {
  const row = el("p", "stars");
  row.setAttribute("role", "img");
  row.setAttribute("aria-label", rating + " of 5 stars");
  for (let i = 1; i <= 5; i++) {
    const cls = i <= rating ? "on" : i - 0.5 === rating ? "half" : "off";
    row.appendChild(el("span", cls, cls === "off" ? "☆" : "★"));
  }
  return row;
}

function section(title) {
  const card = el("div", "card");
  card.appendChild(el("h2", null, title));
  return card;
}

function row(card, label, value) {
  if (value === undefined || value === null || value === "")
    return;
  const p = el("p", "kv");
  p.appendChild(el("span", "k", label));
  p.appendChild(el("span", "v", value));
  card.appendChild(p);
}

function renderRecipe(k) {
  const r = k.recipe;
  if (!r) return;
  const card = section("Recipe");
  row(card, "Name", r.name);
  if (r.method !== r.name) row(card, "Method", r.method);
  row(card, "Author", r.author);
  const espresso = r.method === "Espresso";
  if (r.doseG > 0 && r.yieldG > 0) {
    row(card, espresso ? "Shot" : "Brew",
        fmtG(r.doseG) + " → " + fmtG(r.yieldG)
          + " · 1:" + (r.yieldG / r.doseG).toFixed(1));
  } else {
    // A link can leave either one out.
    row(card, "Coffee", r.doseG > 0 ? fmtG(r.doseG) : null);
    row(card, espresso ? "Yield" : "Water",
        r.yieldG > 0 ? fmtG(r.yieldG) : null);
  }
  row(card, "Ice in server", r.iceG > 0 ? fmtG(r.iceG) : null);
  row(card, "Temp", fmtTemp(r.tempC));
  row(card, "Grind", r.grind);
  row(card, "Time", timeTarget(r.time));
  const steps = r.steps || [];
  if (steps.length) {
    const ol = el("ol", "steps");
    steps.forEach((s) => {
      const li = el("li");
      li.appendChild(el("span", "when", fmtClock(s.at) || "–"));
      const title = stepTitle(s, r);
      // One run of text, so a note never squeezes the step's name.
      const what = li.appendChild(el("span"));
      what.appendChild(el("span", null, title));
      const shown = s.kind === "pour" && s.tempC &&
        s.tempC !== r.tempC ? fmtTemp(s.tempC) : null;
      if (shown) what.appendChild(el("span", "muted", " " + shown));
      const note = stepNote(s, title);
      if (note) what.appendChild(el("span", "muted", " — " + note));
      ol.appendChild(li);
    });
    card.appendChild(ol);
  }
  if (r.tempC || steps.length) {
    const b = el("button", "linklike",
                 fahrenheit ? "Show °C" : "Show °F");
    b.id = "temp-toggle";
    card.appendChild(b);
  }
  document.getElementById("body").appendChild(card);
}

function renderGrind(k) {
  const g = k.grind;
  if (!g) return;
  const card = section("Grind");
  const parts = [g.setting,
                 g.grinder ? "on " + g.grinder : null,
                 g.microns ? "≈ " + Math.round(g.microns) + " µm"
                           : null].filter(Boolean);
  row(card, "Their grind", parts.join(" "));
  document.getElementById("body").appendChild(card);
}

const MINERAL_LABELS = {
  calcium: "Calcium (Ca)", magnesium: "Magnesium (Mg)",
  sodium: "Sodium (Na)", potassium: "Potassium (K)",
  tonik: "Tonik", jamm: "Jamm", lylac: "Lylac",
  konflux: "Konflux", sticks: "Sticks", pumps: "Pumps",
};
const MINERAL_UNITS = {
  lotus: "drops", apax: "g", thirdWave: "sticks",
  baristaTears: "pumps",
};
// Same display names as the app's MineralProduct.title.
const PRODUCT_NAMES = {
  none: "None", lotus: "Lotus Drops", apax: "APAX Lab",
  thirdWave: "Third Wave Water", baristaTears: "Barista Tears",
  other: "Other",
};
// ThirdWaveProfile titles, as the app prints them.
const TWW_NAMES = {
  classicLight: "Classic Light Roast", medium: "Medium Roast",
  dark: "Dark Roast", espresso: "Espresso Machine",
  coldBrew: "Cold Brew", lowAcid: "Low Acid",
};

function renderWater(k) {
  const w = k.water;
  if (!w) return;
  const card = section("Water");
  row(card, "Name", w.name);
  row(card, "Base water", w.baseWater);
  if (w.minerals) {
    const m = w.minerals;
    const bits = Object.keys(m.amounts || {})
      .filter(k2 => m.amounts[k2] > 0)
      .map(k2 => (MINERAL_LABELS[k2] || k2)
           + " " + m.amounts[k2]
           + " " + (MINERAL_UNITS[m.product] || ""));
    let s = PRODUCT_NAMES[m.product] || m.product;
    if (m.thirdWave) s += " — " + (TWW_NAMES[m.thirdWave] || m.thirdWave);
    if (bits.length) s += " — " + bits.join(", ");
    row(card, "Minerals", s);
  }
  if (w.batchML) row(card, "Batch", Math.round(w.batchML) + " ml");
  if (w.gh && w.kh) {
    row(card, "Hardness", "GH " + Math.round(w.gh)
        + " · KH " + Math.round(w.kh) + " ppm");
  } else if (w.kh) {
    row(card, "Alkalinity", "KH " + Math.round(w.kh) + " ppm");
  }
  if (w.tdsPPM) row(card, "TDS", Math.round(w.tdsPPM) + " ppm");
  document.getElementById("body").appendChild(card);
}

function renderCoffee(k) {
  const c = k.coffee;
  if (!c) return;
  const card = section("Coffee");
  row(card, "", [c.roaster, c.name].filter(Boolean).join(" — "));
  row(card, "Origin", c.origin);
  row(card, "Process", c.process);
  row(card, "Variety", c.variety);
  row(card, "Roast", c.roastLevel);
  if (c.daysOffRoast !== undefined && c.daysOffRoast !== null) {
    row(card, "Rest", "Day " + c.daysOffRoast + " when brewed");
  }
  row(card, "Notes", c.roasterNotes);
  document.getElementById("body").appendChild(card);
}

function renderResult(k) {
  const r = k.result;
  if (!r) return;
  const card = section("Result");
  if (r.cup) card.appendChild(radarSVG(r.cup));
  if (r.curve && r.curve.length > 1) {
    card.appendChild(curveSVG(r.curve));
  }
  if (r.balance !== undefined && r.balance !== null) {
    const b = Math.max(-2, Math.min(2, r.balance));
    row(card, "Balance", BALANCE_WORDS[b + 2]);
  }
  if (r.drying) {
    const d = el("p");
    d.appendChild(el("span", "drying", "Drying"));
    card.appendChild(d);
  }
  if (r.doseG || r.yieldG) {
    row(card, "Brewed",
        [fmtG(r.doseG), fmtG(r.yieldG), fmtDur(r.seconds)]
          .filter(Boolean).join(" · "));
  }
  if (r.flavors && r.flavors.length) {
    const p = el("p", "flavors");
    r.flavors.forEach(f => p.appendChild(el("span", "chip", f)));
    card.appendChild(p);
  }
  document.getElementById("body").appendChild(card);
}

async function main() {
  const hash = location.hash.replace(/^#/, "");
  document.querySelectorAll("#body .card").forEach(n => n.remove());
  const open = document.getElementById("open-in-app");
  if (hash) open.href = "pourtrace://kit#" + hash;
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent);
  if (ios && hash) {
    document.getElementById("app-links").hidden = false;
    if (APP_STORE_ID) {
      const a = document.getElementById("app-store");
      a.href = "https://apps.apple.com/app/id" + APP_STORE_ID;
      a.hidden = false;
    }
  }
  if (!hash) { fail("This Brew Kit link is incomplete."); return; }
  let k;
  try { k = await decode(hash); }
  catch { fail("This Brew Kit link couldn't be read."); return; }
  if (k.v > 1) {
    fail("Made with a newer PourTrace — update the app to view it.");
    return;
  }
  document.title = (k.title || "Brew Kit") + " · PourTrace";
  const head = section(k.title || "Brew Kit");
  if (k.result && starValue(k.result)) {
    head.appendChild(stars(starValue(k.result)));
  }
  if (k.result && k.result.date) {
    head.appendChild(el("p", "muted", k.result.date));
  }
  document.getElementById("body").appendChild(head);
  renderRecipe(k);
  renderGrind(k);
  renderWater(k);
  renderCoffee(k);
  renderResult(k);
  if (k.notes) {
    const card = section("Notes");
    card.appendChild(el("p", null, k.notes));
    document.getElementById("body").appendChild(card);
  }
}

document.addEventListener("click", (e) => {
  if (e.target.id === "temp-toggle") {
    fahrenheit = !fahrenheit;
    document.querySelectorAll("#body .card")
      .forEach(n => n.remove());
    main();
  }
});

window.addEventListener("hashchange", main);
main();

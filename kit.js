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

function fmtG(v) {
  if (v === undefined || v === null) return null;
  const n = Math.round(v * 10) / 10;
  return String(n).replace(/\.0$/, "") + " g";
}

function fmtTemp(c) {
  if (c === undefined || c === null) return null;
  const v = fahrenheit ? c * 9 / 5 + 32 : c;
  const n = Math.round(v * 10) / 10;
  return String(n).replace(/\.0$/, "") + (fahrenheit ? " °F" : " °C");
}

function fmtDur(s) {
  if (s === undefined || s === null) return null;
  if (s < 60) return s + " s";
  const m = Math.floor(s / 60), r = s % 60;
  return m + ":" + String(r).padStart(2, "0");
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

function stepTitle(s, plan) {
  const kind = s.kind;
  switch (kind) {
    case "pour": {
      if (s.to === undefined || !plan || !plan.yieldG) return "Pour";
      const g = fmtG(s.to * plan.yieldG);
      const pours = (plan.steps || []).filter(x => x.kind === "pour");
      const first = pours[0] === s;
      return (pours.length >= 2 && first ? "Bloom to " : "Pour to ")
        + g;
    }
    case "swirl": return "Swirl";
    case "stir": return "Stir";
    case "steep": {
      const d = s.dur, dm = s.durMax;
      if (d && dm) return "Steep " + fmtDur(d) + "–" + fmtDur(dm);
      if (d) return "Steep " + fmtDur(d);
      return "Steep";
    }
    case "closeValve": return "Close switch";
    case "openValve": return "Open switch";
    case "press": return "Press";
    case "pull": return "Pull";
    case "remove": return "Remove dripper";
    default: return s.note || kind;
  }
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
  if (r.doseG || r.yieldG) {
    const parts = [fmtG(r.doseG) + " → " + fmtG(r.yieldG)];
    if (r.doseG > 0 && r.yieldG > 0) {
      parts.push("1:" + (r.yieldG / r.doseG).toFixed(1));
    }
    row(card, r.method === "Espresso" ? "Shot" : "Brew",
        parts.join(" · "));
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
      li.appendChild(el("span", "when", fmtDur(s.at) || "–"));
      const t = el("span", null, stepTitle(s, r));
      li.appendChild(t);
      const temp = s.tempC || r.tempC;
      const shown = s.kind === "pour" && s.tempC &&
        s.tempC !== r.tempC ? fmtTemp(s.tempC) : null;
      if (shown) li.appendChild(el("span", "muted", " " + shown));
      if (s.note) li.appendChild(el("span", "muted", " — " + s.note));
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

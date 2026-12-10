/* ==========================================================================
   SETTINGS — change these values to quickly adjust the map
   ========================================================================== */

// Number of people (or pins) needed to reach each color step
const THRESHOLD_ONE    = 1;   // light green
const THRESHOLD_YELLOW = 5;   // yellow
const THRESHOLD_ORANGE = 10;  // orange
const THRESHOLD_RED    = 20;  // red (and above)

// Colors (0 is gray). Colors blend progressively between two steps.
const COLOR_GRAY        = "#8a94a6";
const COLOR_LIGHT_GREEN = "#9be37d";
const COLOR_YELLOW      = "#ffe14a";
const COLOR_ORANGE      = "#ff9a2e";
const COLOR_RED         = "#e63946";

// Hover preview on the main map
const HOVER_DELAY_MS = 500;               // how long the mouse must stay on a country
const HOVER_LIST_SIZE = 5;                // how many people are shown (first ones of the list)
const SHOW_EMPTY_COUNTRY_PREVIEW = true;  // also show the preview when nobody is registered

// Pins
const PIN_COLOR = "#ff4d6d";
const PIN_SIZE = 0.8;          // 1 = default size
const SHOW_PIN_LABELS = true;  // show the person's name next to each pin

// Pin map: color of the countries while choosing a place
const PIN_MAP_COUNTRY_COLOR = "#cfd9ea";

// Pictures (stored compressed in your account)
const MAX_PHOTOS_PER_PERSON = 8;
const PHOTO_MAX_SIZE = 900;    // longest side, in pixels
const PHOTO_QUALITY = 0.72;    // JPEG quality, from 0 to 1

// Search
const SEARCH_RESULTS_LIMIT = 20;

// Other
const MAX_ZOOM = 60;
const LEGACY_STORAGE_KEY = "worldFriendsMap.people.v1"; // data saved on this device before accounts existed
const SAVE_DELAY_MS = 800; // short wait after an edit before saving to the cloud
// Natural Earth 1:50m data: detailed enough to include almost every country, including small ones
const WORLD_URL = "https://cdn.jsdelivr.net/npm/world-atlas@2/countries-50m.json";

// ---------- FIREBASE ----------
const FIREBASE_CONFIG = {
    apiKey: "AIzaSyCrP5wcQa-YCDiZw8P7kInibJIAwS06HOk",
    authDomain: "world-friends-map.firebaseapp.com",
    projectId: "world-friends-map",
    storageBucket: "world-friends-map.appspot.com",
    messagingSenderId: "892833422938",
    appId: "1:892833422938:web:c887f6580cbeb0d38b8263"
};

// Usernames are turned into emails with this domain (Firebase Authentication needs an email)
const AUTH_EMAIL_DOMAIN = "users.worldfriendsmap.app";

/* ========================================================================== */

const COLOR_STEPS = [
    { count: 0,                color: COLOR_GRAY },
    { count: THRESHOLD_ONE,    color: COLOR_LIGHT_GREEN },
    { count: THRESHOLD_YELLOW, color: COLOR_YELLOW },
    { count: THRESHOLD_ORANGE, color: COLOR_ORANGE },
    { count: THRESHOLD_RED,    color: COLOR_RED }
];

const colorScale = d3.scaleLinear()
    .domain(COLOR_STEPS.map((s) => s.count))
    .range(COLOR_STEPS.map((s) => s.color))
    .interpolate(d3.interpolateRgb)
    .clamp(true);

const PIN_PATH = "M0,0 C-5,-9 -10,-13 -10,-20 A10,10 0 1 1 10,-20 C10,-13 5,-9 0,0 Z";

// ---------- Small helpers ----------
const $ = (id) => document.getElementById(id);

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function newId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function formatCoords(pin) {
    const lat = `${Math.abs(pin.lat).toFixed(2)}°${pin.lat >= 0 ? "N" : "S"}`;
    const lon = `${Math.abs(pin.lon).toFixed(2)}°${pin.lon >= 0 ? "E" : "W"}`;
    return `${lat}, ${lon}`;
}

// Closes a window when the dark background around it is clicked
function closeOnBackdrop(modal, closeFn) {
    let pressed = false;
    modal.addEventListener("mousedown", (event) => { pressed = event.target === modal; });
    modal.addEventListener("click", (event) => {
        if (pressed && event.target === modal) closeFn();
    });
}

// ---------- Dates and ages ----------
function todayIso() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function parseIsoDate(iso) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
    return match ? { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) } : null;
}

// Number of full years between a date (YYYY-MM-DD) and today
function fullYearsSince(iso) {
    const parts = parseIsoDate(iso);
    if (!parts) return null;
    const now = new Date();
    let years = now.getFullYear() - parts.y;
    const month = now.getMonth() + 1;
    if (month < parts.m || (month === parts.m && now.getDate() < parts.d)) years--;
    return Math.max(0, years);
}

// Current age: from the birthday if known, otherwise from the age entered (it goes up every year)
function getAge(person) {
    if (person.birthDate) return fullYearsSince(person.birthDate);
    if (person.ageInfo && Number.isFinite(person.ageInfo.value)) {
        return person.ageInfo.value + (fullYearsSince(person.ageInfo.since) || 0);
    }
    return null;
}

/* ==========================================================================
   Person data format
   ========================================================================== */

// Brings any saved person (including data from older versions) to the current format
function normalizePerson(raw) {
    const person = {
        id: raw.id || newId(),
        name: String(raw.name || "").trim() || "Unnamed",
        country: raw.country || "",
        nationalities: [],
        birthDate: typeof raw.birthDate === "string" && parseIsoDate(raw.birthDate) ? raw.birthDate : "",
        ageInfo: null,
        howMet: raw.howMet || "",
        notes: raw.notes || "",
        pin: null,
        photos: Array.isArray(raw.photos) ? raw.photos.filter((id) => typeof id === "string") : []
    };

    if (raw.pin && Number.isFinite(raw.pin.lon) && Number.isFinite(raw.pin.lat)) {
        person.pin = { lon: raw.pin.lon, lat: raw.pin.lat, name: raw.pin.name || "" };
    }

    // Nationalities: the person's country first, then the others
    const addNationality = (value) => {
        const text = String(value || "").trim();
        if (text && !person.nationalities.some((n) => n.toLowerCase() === text.toLowerCase())) {
            person.nationalities.push(text);
        }
    };
    addNationality(person.country);
    (Array.isArray(raw.nationalities) ? raw.nationalities : []).forEach(addNationality);
    addNationality(raw.nationality); // field used by older versions

    // Age
    if (raw.ageInfo && Number.isFinite(Number(raw.ageInfo.value)) && parseIsoDate(raw.ageInfo.since)) {
        person.ageInfo = { value: Number(raw.ageInfo.value), since: raw.ageInfo.since };
    } else if (raw.age !== "" && raw.age !== null && raw.age !== undefined && Number.isFinite(Number(raw.age))) {
        person.ageInfo = { value: Number(raw.age), since: todayIso() }; // field used by older versions
    }
    if (person.birthDate) person.ageInfo = null;

    return person;
}

/* ==========================================================================
   Data
   ========================================================================== */

let people = [];                    // people shown on the maps (yours, or the ones of the map you are viewing)
let ownPeopleStash = null;          // your own people, kept aside while you view another map
let viewer = null;                  // { uid, username, isPublic } while viewing someone else's map
let readOnly = false;               // true while viewing someone else's map
let countsByCountry = new Map();    // people per country (main map colors)
let pinCountsByCountry = new Map(); // pins per country (meeting places map colors)
let countriesData = null;

const ownPeople = () => (viewer ? ownPeopleStash : people);

// Reads the data saved on this device before accounts existed (used for a one-time import)
function loadLegacyPeople() {
    try {
        const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch (error) {
        return [];
    }
}

function savePeople() {
    scheduleSave(); // saved to the user's account in the cloud (see the Firebase section)
}

// The order of the `people` array is the order shown in each country's list
const peopleOf = (country) => people.filter((p) => p.country === country);
const personById = (id) => people.find((p) => p.id === id);

/* ==========================================================================
   Map factory (used for the main map and for the pin map)
   ========================================================================== */

function createMap({
    svgEl, fill,
    onCountryClick, onCountryEnter, onCountryMove, onCountryLeave,
    onMapClick, onPinClick, onViewChange
}) {
    const svg = d3.select(svgEl);
    const container = svgEl.parentElement;

    let width = 0;
    let height = 0;
    let projection = null;
    let zoom = null;
    let zoomLayer = null;
    let pinLayer = null;
    let countryPaths = null;
    let currentScale = 1;
    let pins = [];
    let highlighted = null;

    function draw() {
        width = container.clientWidth;
        height = container.clientHeight;
        if (!width || !height || !countriesData) return;

        svg.attr("viewBox", `0 0 ${width} ${height}`);
        svg.selectAll("*").remove();

        projection = d3.geoNaturalEarth1().fitSize([width * 0.96, height * 0.96], { type: "Sphere" });
        const t = projection.translate();
        projection.translate([t[0] + width * 0.02, t[1] + height * 0.02]);
        const path = d3.geoPath(projection);

        zoomLayer = svg.append("g");
        zoomLayer.append("path").datum({ type: "Sphere" }).attr("class", "sphere").attr("d", path);
        zoomLayer.append("path").datum(d3.geoGraticule10()).attr("class", "graticule").attr("d", path);

        countryPaths = zoomLayer.append("g")
            .selectAll("path")
            .data(countriesData.features)
            .join("path")
            .attr("class", "country")
            .attr("d", path)
            .style("fill", fill)
            .on("click", (event, d) => {
                if (!onCountryClick) return;
                event.stopPropagation();
                onCountryClick(event, d);
            })
            .on("mouseenter", (event, d) => { if (onCountryEnter) onCountryEnter(event, d); })
            .on("mousemove", (event, d) => { if (onCountryMove) onCountryMove(event, d); })
            .on("mouseleave", (event, d) => { if (onCountryLeave) onCountryLeave(event, d); });

        pinLayer = zoomLayer.append("g").attr("class", "pins");

        // Zoom and pan (d3 ignores the click that ends a drag, so clicking still works)
        zoom = d3.zoom()
            .scaleExtent([1, MAX_ZOOM])
            .translateExtent([[0, 0], [width, height]])
            .on("start", () => { if (onViewChange) onViewChange(); })
            .on("zoom", (event) => {
                currentScale = event.transform.k;
                zoomLayer.attr("transform", event.transform);
                scalePins();
            });

        svg.call(zoom).on("dblclick.zoom", null);
        svg.call(zoom.transform, d3.zoomIdentity);
        svg.on("click", (event) => { if (onMapClick) onMapClick(event); });

        renderPins();
        applyHighlight();
    }

    function recolor() {
        if (countryPaths) countryPaths.style("fill", fill);
    }

    function highlight(name) {
        highlighted = name;
        applyHighlight();
    }

    function applyHighlight() {
        if (!countryPaths) return;
        countryPaths.classed("selected", (d) => d.properties.name === highlighted);
        countryPaths.filter(".selected").raise();
    }

    function setPins(list) {
        pins = list;
        renderPins();
    }

    function renderPins() {
        if (!pinLayer || !projection) return;
        pinLayer.selectAll("*").remove();

        const data = pins
            .map((p) => {
                const xy = projection([p.lon, p.lat]);
                return xy ? { ...p, x: xy[0], y: xy[1] } : null;
            })
            .filter(Boolean);

        const groups = pinLayer.selectAll("g.pin")
            .data(data)
            .join("g")
            .attr("class", onPinClick ? "pin" : "pin static");

        groups.append("path")
            .attr("class", "pin-shape")
            .attr("d", PIN_PATH)
            .style("fill", PIN_COLOR);
        groups.append("circle")
            .attr("class", "pin-dot")
            .attr("cy", -20)
            .attr("r", 4);

        // Name next to the pin
        if (SHOW_PIN_LABELS) {
            groups.filter((d) => d.label)
                .append("text")
                .attr("class", "pin-label")
                .attr("x", 14)
                .attr("y", -16)
                .attr("dy", "0.35em")
                .text((d) => d.label);
        }

        groups.on("click", (event, d) => {
            if (!onPinClick) return;
            event.stopPropagation();
            onPinClick(event, d);
        });

        scalePins();
    }

    // Keeps pins the same size on screen whatever the zoom level
    function scalePins() {
        if (!pinLayer) return;
        pinLayer.selectAll("g.pin").attr(
            "transform",
            (d) => `translate(${d.x},${d.y}) scale(${PIN_SIZE / currentScale})`
        );
    }

    // Converts a click event into [longitude, latitude] (null if the click is outside the map)
    function eventToLonLat(event) {
        if (!zoomLayer || !projection) return null;
        const [x, y] = d3.pointer(event, zoomLayer.node());
        const lonLat = projection.invert([x, y]);
        if (!lonLat || !Number.isFinite(lonLat[0]) || !Number.isFinite(lonLat[1])) return null;
        const back = projection(lonLat);
        if (!back || Math.hypot(back[0] - x, back[1] - y) > 1.5) return null;
        return lonLat;
    }

    function zoomBy(factor) {
        if (zoom) svg.transition().duration(300).call(zoom.scaleBy, factor);
    }

    function reset() {
        if (zoom) svg.transition().duration(500).call(zoom.transform, d3.zoomIdentity);
    }

    return { draw, recolor, highlight, setPins, eventToLonLat, zoomBy, reset };
}

/* ==========================================================================
   Legend
   ========================================================================== */

function buildLegend(container, title) {
    container.textContent = "";
    container.append(el("div", "legend-title", title));

    const row = el("div", "legend-row");
    COLOR_STEPS.forEach((step, i) => {
        const item = el("div", "legend-item");
        const swatch = el("span", "legend-swatch");
        swatch.style.background = step.color;
        const isLast = i === COLOR_STEPS.length - 1;
        item.append(swatch, el("span", "legend-label", isLast ? `${step.count}+` : `${step.count}`));
        row.append(item);
    });
    container.append(row);
}

/* ==========================================================================
   Main map + hover preview
   ========================================================================== */

let hoverTimer = null;
let hoverCountry = null;
let lastPointer = { clientX: 0, clientY: 0 };
const previewEl = $("country-tooltip");

// A private profile only shares names and pins: country details stay hidden
const countryDetailsHidden = () => Boolean(viewer && !viewer.isPublic);

function hideCountryPreview() {
    clearTimeout(hoverTimer);
    hoverTimer = null;
    hoverCountry = null;
    previewEl.classList.add("hidden");
}

function positionPreview(pointer) {
    const rect = $("map").getBoundingClientRect();
    const margin = 16;
    const w = previewEl.offsetWidth;
    const h = previewEl.offsetHeight;

    let x = pointer.clientX - rect.left + margin;
    let y = pointer.clientY - rect.top + margin;
    if (x + w > rect.width - 8) x = pointer.clientX - rect.left - w - margin;
    if (y + h > rect.height - 8) y = pointer.clientY - rect.top - h - margin;

    previewEl.style.left = `${Math.max(8, x)}px`;
    previewEl.style.top = `${Math.max(8, y)}px`;
}

function showCountryPreview(name) {
    // Private profile: only the number of people is shared, not who they are
    const hidden = countryDetailsHidden();
    const list = hidden ? [] : peopleOf(name);
    const count = hidden ? (countsByCountry.get(name) || 0) : list.length;
    if (!count && !SHOW_EMPTY_COUNTRY_PREVIEW) return;

    previewEl.textContent = "";

    const title = el("div", "country-tooltip-title");
    title.append(
        el("strong", null, name),
        el("span", "country-tooltip-count", count === 1 ? "1 person" : `${count} people`)
    );
    previewEl.append(title);

    if (hidden && count) {
        previewEl.append(el("div", "country-tooltip-empty", "Names and details are private"));
    } else if (list.length) {
        const ul = el("ul");
        list.slice(0, HOVER_LIST_SIZE).forEach((p) => ul.append(el("li", null, p.name)));
        previewEl.append(ul);
        if (list.length > HOVER_LIST_SIZE) {
            previewEl.append(el("div", "country-tooltip-more", `+ ${list.length - HOVER_LIST_SIZE} more`));
        }
    } else {
        previewEl.append(el("div", "country-tooltip-empty", "Nobody registered yet"));
    }

    previewEl.classList.remove("hidden");
    positionPreview(lastPointer);
}

const mainMap = createMap({
    svgEl: $("svg"),
    fill: (d) => colorScale(countsByCountry.get(d.properties.name) || 0),
    onCountryClick: (event, d) => openCountryModal(d.properties.name),
    onViewChange: hideCountryPreview,
    onCountryEnter: (event, d) => {
        hideCountryPreview();
        const name = d.properties.name;
        hoverCountry = name;
        lastPointer = { clientX: event.clientX, clientY: event.clientY };
        hoverTimer = setTimeout(() => {
            if (hoverCountry === name) showCountryPreview(name);
        }, HOVER_DELAY_MS);
    },
    onCountryMove: (event) => {
        lastPointer = { clientX: event.clientX, clientY: event.clientY };
        if (!previewEl.classList.contains("hidden")) positionPreview(lastPointer);
    },
    onCountryLeave: hideCountryPreview
});

function refreshAll() {
    if (countryDetailsHidden()) {
        // Private profile: only the number of people per country is shared, not who they are
        countsByCountry = new Map(viewer.countryCounts || []);
    } else {
        countsByCountry = new Map();
        people.forEach((p) => {
            if (!p.country) return;
            countsByCountry.set(p.country, (countsByCountry.get(p.country) || 0) + 1);
        });
    }

    mainMap.recolor();
    updateStats();
    if (currentCountry) updateCountryHeader();
}

function updateStats() {
    const total = people.length;
    const noun = total === 1 ? "person" : "people";

    const countries = [...countsByCountry.values()].filter((n) => n > 0).length;
    $("stats").textContent = total
        ? `${total} ${noun} met · ${countries} ${countries === 1 ? "country" : "countries"}`
        : "Nobody registered yet";
}

/* ==========================================================================
   Country window
   ========================================================================== */

const countryModal = $("country-modal");
let currentCountry = null;
let currentPersonId = null;
let pendingPin = null; // pin chosen while registering a new person
let dragId = null;     // person being dragged in the list

function openCountryModal(name) {
    if (countryDetailsHidden()) return;

    hideCountryPreview();
    currentCountry = name;
    currentPersonId = null;
    pendingPin = null;
    $("add-name").value = "";
    updateAddPinButton();

    countryModal.classList.toggle("readonly", readOnly);
    mainMap.highlight(name);
    updateCountryHeader();
    showList();
    countryModal.classList.remove("hidden");
    if (!readOnly) $("add-name").focus();
}

function closeCountryModal() {
    countryModal.classList.add("hidden");
    currentCountry = null;
    currentPersonId = null;
    mainMap.highlight(null);
}

function updateCountryHeader() {
    const count = peopleOf(currentCountry).length;
    $("country-title").textContent = currentCountry;
    $("country-count").textContent = count === 1 ? "1 person" : `${count} people`;
}

function showList() {
    currentPersonId = null;
    $("list-view").classList.remove("hidden");
    $("person-view").classList.add("hidden");
    $("back-btn").classList.add("hidden");
    renderList();
}

// Moves a person before/after another one (the order is saved)
function movePerson(id, targetId, placeAfter) {
    if (readOnly || id === targetId) return;
    const from = people.findIndex((p) => p.id === id);
    if (from < 0) return;

    const [moved] = people.splice(from, 1);
    const to = people.findIndex((p) => p.id === targetId);
    if (to < 0) {
        people.splice(from, 0, moved);
        return;
    }
    people.splice(placeAfter ? to + 1 : to, 0, moved);

    savePeople();
    renderList();
}

function clearDropMarks() {
    document.querySelectorAll(".person-item.drop-before, .person-item.drop-after")
        .forEach((node) => node.classList.remove("drop-before", "drop-after"));
}

function personMeta(person) {
    const others = person.nationalities.filter((n) => n.toLowerCase() !== (person.country || "").toLowerCase());
    const age = getAge(person);
    return [
        others.length ? `also ${others.join(", ")}` : "",
        age !== null ? `${age} yrs` : ""
    ].filter(Boolean).join(" · ");
}

function renderList() {
    const list = peopleOf(currentCountry);
    const ul = $("people-list");
    ul.textContent = "";

    $("empty-msg").classList.toggle("hidden", list.length > 0);

    const hint = $("order-hint");
    hint.classList.toggle("hidden", readOnly || list.length < 2);
    hint.textContent = `Drag a row (or use the arrows) to reorder. The first ${HOVER_LIST_SIZE} (yellow edge) appear when you hover the country on the map.`;

    list.forEach((person, index) => {
        const li = el("li");
        const row = el("div", "person-item");
        row.tabIndex = 0;
        row.setAttribute("role", "button");
        if (index < HOVER_LIST_SIZE && !readOnly) row.classList.add("in-preview");

        if (!readOnly) {
            row.draggable = true;
            row.append(el("span", "drag-handle", "⋮⋮"));
        }
        row.append(el("span", "person-name", person.name));
        row.append(el("span", "person-meta", personMeta(person)));

        if (person.pin) {
            const pinIcon = el("span", "person-pin", "📍");
            if (person.pin.name) pinIcon.title = person.pin.name;
            row.append(pinIcon);
        }

        if (!readOnly) {
            // Up / down arrows
            const buttons = el("span", "move-btns");
            const up = el("button", "move-btn", "▲");
            const down = el("button", "move-btn", "▼");
            up.type = "button";
            down.type = "button";
            up.title = "Move up";
            down.title = "Move down";
            up.disabled = index === 0;
            down.disabled = index === list.length - 1;
            up.addEventListener("click", (event) => {
                event.stopPropagation();
                movePerson(person.id, list[index - 1].id, false);
            });
            down.addEventListener("click", (event) => {
                event.stopPropagation();
                movePerson(person.id, list[index + 1].id, true);
            });
            buttons.append(up, down);
            row.append(buttons);

            // Drag and drop
            row.addEventListener("dragstart", (event) => {
                dragId = person.id;
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("text/plain", person.id);
                row.classList.add("dragging");
            });
            row.addEventListener("dragend", () => {
                dragId = null;
                row.classList.remove("dragging");
                clearDropMarks();
            });
            row.addEventListener("dragover", (event) => {
                if (!dragId || dragId === person.id) return;
                event.preventDefault();
                const rect = row.getBoundingClientRect();
                const after = event.clientY > rect.top + rect.height / 2;
                clearDropMarks();
                row.classList.add(after ? "drop-after" : "drop-before");
            });
            row.addEventListener("dragleave", () => {
                row.classList.remove("drop-before", "drop-after");
            });
            row.addEventListener("drop", (event) => {
                if (!dragId) return;
                event.preventDefault();
                const rect = row.getBoundingClientRect();
                const after = event.clientY > rect.top + rect.height / 2;
                const movedId = dragId;
                dragId = null;
                clearDropMarks();
                movePerson(movedId, person.id, after);
            });
        }

        // Open the person's details
        row.addEventListener("click", () => showPerson(person.id));
        row.addEventListener("keydown", (event) => {
            if (event.key === "Enter" && event.target === row) showPerson(person.id);
        });

        li.append(row);
        ul.append(li);
    });
}

// ---------- Person details ----------
function fillCountryDatalist() {
    const list = $("country-names");
    if (list.childElementCount || !countriesData) return;

    countriesData.features
        .map((feature) => feature.properties.name)
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b))
        .forEach((name) => {
            const option = document.createElement("option");
            option.value = name;
            list.append(option);
        });
}

function showPerson(id) {
    const person = personById(id);
    if (!person) return;

    currentPersonId = id;
    $("list-view").classList.add("hidden");
    $("person-view").classList.remove("hidden");
    $("back-btn").classList.remove("hidden");

    fillCountryDatalist();
    $("p-name").value = person.name;
    $("p-howmet").value = person.howMet || "";
    $("p-notes").value = person.notes || "";
    $("p-photo-status").textContent = "";
    $("p-nat-input").value = "";

    renderAgeFields(person);
    renderNationalities(person);
    updatePersonPinStatus(person);
    renderPhotos(person);
    applyPersonReadOnly(person);
}

function applyPersonReadOnly(person) {
    ["p-name", "p-howmet", "p-notes"].forEach((id) => { $(id).readOnly = readOnly; });
    $("p-birthday").disabled = readOnly;
    $("p-birthday").max = todayIso();
    $("p-age").disabled = readOnly || Boolean(person.birthDate);

    // When viewing, empty optional sections are hidden
    $("p-age-row").classList.toggle("hidden", readOnly && getAge(person) === null);
    $("p-met-field").classList.toggle("hidden", readOnly && !person.howMet);
    $("p-notes-field").classList.toggle("hidden", readOnly && !person.notes);
    $("p-photos-field").classList.toggle("hidden", readOnly && !person.photos.length);
    $("p-pin-row").classList.toggle("hidden", readOnly && !person.pin);
}

function renderAgeFields(person) {
    const age = getAge(person);
    $("p-birthday").value = person.birthDate || "";
    $("p-age").value = age === null ? "" : age;
    $("p-age").disabled = readOnly || Boolean(person.birthDate);
}

function renderNationalities(person) {
    const box = $("p-nationalities");
    box.textContent = "";

    person.nationalities.forEach((nationality) => {
        const chip = el("span", "chip", nationality);
        const isCountry = nationality.toLowerCase() === (person.country || "").toLowerCase();

        if (!readOnly && !isCountry) {
            const remove = el("button", "chip-remove", "×");
            remove.type = "button";
            remove.title = `Remove ${nationality}`;
            remove.addEventListener("click", () => {
                person.nationalities = person.nationalities.filter((n) => n !== nationality);
                savePeople();
                renderNationalities(person);
            });
            chip.append(remove);
        }
        box.append(chip);
    });
}

function addNationality() {
    if (readOnly) return;
    const person = personById(currentPersonId);
    if (!person) return;

    const input = $("p-nat-input");
    const value = input.value.trim();
    if (!value) return;

    if (!person.nationalities.some((n) => n.toLowerCase() === value.toLowerCase())) {
        person.nationalities.push(value);
        savePeople();
        renderNationalities(person);
    }
    input.value = "";
}

function updatePersonPinStatus(person) {
    $("p-pin-status").textContent = person.pin
        ? `📍 ${person.pin.name ? person.pin.name + " · " : ""}${formatCoords(person.pin)}`
        : "No pin yet";
    $("p-pin-btn").textContent = person.pin ? "📍 Edit pin" : "📍 Set pin";
}

function updateAddPinButton() {
    const button = $("add-pin");
    button.classList.toggle("active", Boolean(pendingPin));
    button.textContent = pendingPin
        ? (pendingPin.name ? `📍 ${pendingPin.name}` : "📍 Pin set")
        : "📍 Pin";
}

// Add a person (at the end of the country's list)
$("add-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (readOnly) return;

    const input = $("add-name");
    const name = input.value.trim();
    if (!name || !currentCountry) return;

    people.push({
        id: newId(),
        name,
        country: currentCountry,
        nationalities: [currentCountry],
        birthDate: "",
        ageInfo: null,
        howMet: "",
        notes: "",
        pin: pendingPin,
        photos: []
    });

    pendingPin = null;
    input.value = "";
    updateAddPinButton();
    savePeople();
    refreshAll();
    renderList();
    input.focus();
});

// Pin while registering a new person
$("add-pin").addEventListener("click", () => {
    if (readOnly) return;
    const typed = $("add-name").value.trim();
    openPinPicker({
        title: `Where did you first meet ${typed || "this person"}?`,
        personName: typed,
        initial: pendingPin,
        onConfirm: (pin) => {
            pendingPin = pin;
            updateAddPinButton();
        }
    });
});

// Edit person details (saved automatically)
function bindPersonField(id, apply) {
    $(id).addEventListener("input", (event) => {
        if (readOnly) return;
        const person = personById(currentPersonId);
        if (!person) return;
        apply(person, event.target.value);
        savePeople();
    });
}

bindPersonField("p-name", (person, value) => {
    if (value.trim()) person.name = value.trim();
});
bindPersonField("p-howmet", (person, value) => { person.howMet = value; });
bindPersonField("p-notes", (person, value) => { person.notes = value; });

// Birthday: the age is then calculated and stays up to date by itself
$("p-birthday").addEventListener("input", (event) => {
    if (readOnly) return;
    const person = personById(currentPersonId);
    if (!person) return;

    const value = event.target.value;
    if (value) {
        const parts = parseIsoDate(value);
        if (!parts || value > todayIso()) return; // ignore invalid or future dates
        person.birthDate = value;
        person.ageInfo = null;
    } else {
        // Birthday removed: keep the current age as the starting point
        const age = getAge(person);
        person.birthDate = "";
        person.ageInfo = age === null ? null : { value: age, since: todayIso() };
    }

    savePeople();
    renderAgeFields(person);
});

// Age typed by hand (when the birthday is unknown)
$("p-age").addEventListener("input", (event) => {
    if (readOnly) return;
    const person = personById(currentPersonId);
    if (!person || person.birthDate) return;

    const value = event.target.value;
    const number = Number(value);
    person.ageInfo = value === "" || !Number.isFinite(number) || number < 0
        ? null
        : { value: Math.floor(number), since: todayIso() };
    savePeople();
});

$("p-nat-add").addEventListener("click", addNationality);
$("p-nat-input").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
        event.preventDefault();
        addNationality();
    }
});

$("p-pin-btn").addEventListener("click", () => {
    if (readOnly) return;
    const person = personById(currentPersonId);
    if (!person) return;

    openPinPicker({
        title: `Where did you first meet ${person.name}?`,
        personName: person.name,
        initial: person.pin,
        onConfirm: (pin) => {
            person.pin = pin;
            savePeople();
            updatePersonPinStatus(person);
        }
    });
});

$("p-delete").addEventListener("click", () => {
    if (readOnly) return;
    const person = personById(currentPersonId);
    if (!person) return;
    if (!confirm(`Delete ${person.name}?`)) return;

    // Remove the person's pictures from the account too
    person.photos.forEach((photoId) => deletePhotoDoc(photoId));

    people = people.filter((p) => p.id !== person.id);
    savePeople();
    refreshAll();
    showList();
});

$("p-done").addEventListener("click", showList);
$("back-btn").addEventListener("click", showList);
$("country-close").addEventListener("click", closeCountryModal);
closeOnBackdrop(countryModal, closeCountryModal);

/* ==========================================================================
   Pictures (stored compressed in the account, in Firestore)
   ========================================================================== */

const photoCache = new Map(); // "ownerUid/photoId" -> picture (data URL)

const photosCollection = (ownerId) => db.collection("users").doc(ownerId).collection("photos");
const currentOwnerUid = () => (viewer ? viewer.uid : (currentUser ? currentUser.uid : null));

async function getPhotoData(ownerId, photoId) {
    const key = `${ownerId}/${photoId}`;
    if (photoCache.has(key)) return photoCache.get(key);

    const snap = await photosCollection(ownerId).doc(photoId).get();
    const data = snap.exists ? snap.data().data : null;
    if (data) photoCache.set(key, data);
    return data;
}

// Resizes and compresses a picture so it stays small
function compressImage(file) {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const image = new Image();

        image.onload = () => {
            const scale = Math.min(1, PHOTO_MAX_SIZE / Math.max(image.width, image.height));
            const canvas = document.createElement("canvas");
            canvas.width = Math.max(1, Math.round(image.width * scale));
            canvas.height = Math.max(1, Math.round(image.height * scale));
            canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
            URL.revokeObjectURL(url);

            const dataUrl = canvas.toDataURL("image/jpeg", PHOTO_QUALITY);
            if (dataUrl.length > 900000) reject(new Error("This picture is too large."));
            else resolve(dataUrl);
        };
        image.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error("This picture could not be read."));
        };
        image.src = url;
    });
}

function deletePhotoDoc(photoId) {
    if (!currentUser) return;
    photoCache.delete(`${currentUser.uid}/${photoId}`);
    photosCollection(currentUser.uid).doc(photoId).delete().catch((error) => console.warn(error));
}

function renderPhotos(person) {
    const grid = $("p-photos");
    grid.textContent = "";
    const ownerId = currentOwnerUid();

    person.photos.forEach((photoId) => {
        const item = el("div", "photo-item");
        const image = el("img", "photo-img");
        image.alt = `Picture of ${person.name}`;
        item.append(image);

        if (!readOnly) {
            const remove = el("button", "photo-remove", "×");
            remove.type = "button";
            remove.title = "Remove this picture";
            remove.addEventListener("click", (event) => {
                event.stopPropagation();
                removePhoto(person, photoId);
            });
            item.append(remove);
        }

        item.addEventListener("click", () => {
            if (image.src) openLightbox(image.src);
        });
        grid.append(item);

        getPhotoData(ownerId, photoId)
            .then((data) => {
                if (data) image.src = data;
                else item.classList.add("photo-missing");
            })
            .catch(() => item.classList.add("photo-missing"));
    });

    $("p-photo-btn").disabled = person.photos.length >= MAX_PHOTOS_PER_PERSON;
}

function removePhoto(person, photoId) {
    if (readOnly) return;
    person.photos = person.photos.filter((id) => id !== photoId);
    deletePhotoDoc(photoId);
    savePeople();
    renderPhotos(person);
}

async function addPhotos(fileList) {
    if (readOnly || !currentUser) return;
    const person = personById(currentPersonId);
    if (!person) return;

    const status = $("p-photo-status");
    const room = MAX_PHOTOS_PER_PERSON - person.photos.length;
    const files = [...fileList].slice(0, Math.max(0, room));
    if (!files.length) {
        status.textContent = `Maximum ${MAX_PHOTOS_PER_PERSON} pictures per person.`;
        return;
    }

    let added = 0;
    let failed = 0;
    for (const file of files) {
        status.textContent = `Adding picture ${added + failed + 1} of ${files.length}…`;
        try {
            const dataUrl = await compressImage(file);
            const photoId = newId();
            await photosCollection(currentUser.uid).doc(photoId).set({
                data: dataUrl,
                createdAt: firebase.firestore.FieldValue.serverTimestamp()
            });
            photoCache.set(`${currentUser.uid}/${photoId}`, dataUrl);
            person.photos.push(photoId);
            added++;
            if (currentPersonId === person.id) renderPhotos(person);
        } catch (error) {
            console.error(error);
            failed++;
        }
    }

    if (added) savePeople();
    status.textContent = failed ? `${failed} picture${failed === 1 ? "" : "s"} could not be added.` : "";
}

$("p-photo-btn").addEventListener("click", () => $("p-photo-input").click());
$("p-photo-input").addEventListener("change", (event) => {
    addPhotos(event.target.files);
    event.target.value = ""; // allows choosing the same file again
});

function openLightbox(src) {
    $("lightbox-img").src = src;
    $("lightbox").classList.remove("hidden");
}

function closeLightbox() {
    $("lightbox").classList.add("hidden");
    $("lightbox-img").removeAttribute("src");
}

$("lightbox").addEventListener("click", closeLightbox);

/* ==========================================================================
   Pin map window
   ========================================================================== */

const pinModal = $("pin-modal");
let pinMode = null;        // "pick" (choose a place) or "view" (see every meeting place)
let draftPin = null;       // pin currently placed on the map
let draftPlace = "";       // place name typed for the pin
let draftPersonName = "";  // name of the person, shown next to the pin
let pinCallback = null;    // called with the chosen pin (or null if removed)

const pinMap = createMap({
    svgEl: $("pin-svg"),
    // In "view" mode, countries are colored by the number of pins they contain
    fill: (d) => pinMode === "view"
        ? colorScale(pinCountsByCountry.get(d.properties.name) || 0)
        : PIN_MAP_COUNTRY_COLOR,
    onViewChange: hidePinTooltip,
    onMapClick: (event) => {
        hidePinTooltip();
        if (pinMode !== "pick") return;

        const lonLat = pinMap.eventToLonLat(event);
        if (!lonLat) return;

        draftPin = { lon: lonLat[0], lat: lonLat[1] };
        pinMap.setPins(draftPinList());
        updatePinFooter();
    },
    onPinClick: (event, pin) => {
        if (pinMode !== "view") return;
        const person = personById(pin.personId);
        if (!person) return;

        const rect = $("pin-map").getBoundingClientRect();
        const tooltip = $("pin-tooltip");
        tooltip.textContent = "";

        tooltip.append(el("strong", null, person.name));
        if (person.country) tooltip.append(el("div", null, `From: ${person.country}`));
        tooltip.append(el("div", null, `📍 Met at: ${person.pin.name || formatCoords(person.pin)}`));

        tooltip.style.left = `${event.clientX - rect.left}px`;
        tooltip.style.top = `${event.clientY - rect.top}px`;
        tooltip.classList.remove("hidden");
    }
});

function draftPinList() {
    return draftPin ? [{ id: "draft", ...draftPin, label: draftPersonName.trim() }] : [];
}

function hidePinTooltip() {
    $("pin-tooltip").classList.add("hidden");
}

function updatePinFooter() {
    const picking = pinMode === "pick";
    $("pin-footer").classList.toggle("hidden", !picking);
    $("pin-legend").classList.toggle("hidden", pinMode !== "view");
    $("pin-confirm").disabled = !draftPin;
    $("pin-remove").classList.toggle("hidden", !draftPin);
}

function showPinModal() {
    pinModal.classList.remove("hidden");
    hidePinTooltip();
    pinMap.draw();
}

function closePinModal() {
    pinModal.classList.add("hidden");
    pinMode = null;
    draftPin = null;
    draftPlace = "";
    draftPersonName = "";
    pinCallback = null;
    hidePinTooltip();
}

// Choose where a person was first met
function openPinPicker({ title, personName, initial, onConfirm }) {
    pinMode = "pick";
    pinCallback = onConfirm;
    draftPin = initial ? { lon: initial.lon, lat: initial.lat } : null;
    draftPlace = initial && initial.name ? initial.name : "";
    draftPersonName = personName || "";

    $("pin-title").textContent = title;
    $("pin-hint").textContent = "Click anywhere on the map to place the pin, then name the place. Scroll to zoom for more precision.";
    $("pin-place").value = draftPlace;
    pinMap.setPins(draftPinList());
    updatePinFooter();
    showPinModal();
}

// Counts the pins located inside each country
function computePinCounts(pinned) {
    const counts = new Map();
    pinned.forEach((person) => {
        const point = [person.pin.lon, person.pin.lat];
        const country = countriesData.features.find((feature) => d3.geoContains(feature, point));
        if (!country) return; // pin in the ocean
        const name = country.properties.name;
        counts.set(name, (counts.get(name) || 0) + 1);
    });
    return counts;
}

// See every place where people were met
function openPinOverview() {
    if (!countriesData) return;

    pinMode = "view";
    pinCallback = null;
    draftPin = null;

    const pinned = people.filter((p) => p.pin);
    pinCountsByCountry = computePinCounts(pinned);

    $("pin-title").textContent = viewer ? `${viewer.username}'s meeting places` : "Meeting places";
    $("pin-hint").textContent = pinned.length
        ? `${pinned.length} ${pinned.length === 1 ? "pin" : "pins"} on the map. Countries are colored by their number of pins. Click a pin to see who it is.`
        : "No pins yet. Pins added when registering someone show up here.";

    pinMap.setPins(pinned.map((p) => ({
        id: p.id,
        personId: p.id,
        lon: p.pin.lon,
        lat: p.pin.lat,
        label: p.name
    })));
    updatePinFooter();
    showPinModal();
}

function confirmPin() {
    if (!draftPin) return;
    const callback = pinCallback;
    const pin = {
        lon: Number(draftPin.lon.toFixed(4)),
        lat: Number(draftPin.lat.toFixed(4)),
        name: draftPlace.trim()
    };
    closePinModal();
    if (callback) callback(pin);
}

$("pin-confirm").addEventListener("click", confirmPin);

$("pin-remove").addEventListener("click", () => {
    const callback = pinCallback;
    closePinModal();
    if (callback) callback(null);
});

$("pin-place").addEventListener("input", (event) => {
    draftPlace = event.target.value;
});

$("pin-place").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
        event.preventDefault();
        confirmPin();
    }
});

$("pin-cancel").addEventListener("click", closePinModal);
$("pin-close").addEventListener("click", closePinModal);

/* ==========================================================================
   Settings (profile visibility)
   ========================================================================== */

const settingsModal = $("settings-modal");
let profileRef = null;
let publicMapRef = null;
let profileIsPublic = false;

function syncSettingsUI() {
    const value = profileIsPublic ? "public" : "private";
    document.querySelector(`input[name="visibility"][value="${value}"]`).checked = true;
}

function openSettings() {
    if (!currentUser) return;
    $("settings-status").textContent = "";
    syncSettingsUI();
    settingsModal.classList.remove("hidden");
}

function closeSettings() {
    settingsModal.classList.add("hidden");
}

async function setProfileVisibility(isPublic) {
    if (!profileRef) return;
    const status = $("settings-status");
    status.textContent = "Saving…";

    try {
        await profileRef.set({
            isPublic,
            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
        profileIsPublic = isPublic;
        status.textContent = isPublic
            ? "Your profile is now public."
            : "Your profile is now private.";
    } catch (error) {
        console.error(error);
        status.textContent = "Could not save this setting. Please try again.";
        syncSettingsUI();
    }
}

document.querySelectorAll('input[name="visibility"]').forEach((radio) => {
    radio.addEventListener("change", () => setProfileVisibility(radio.value === "public"));
});

$("settings-close").addEventListener("click", closeSettings);
closeOnBackdrop(settingsModal, closeSettings);

/* ==========================================================================
   Search and viewing other people's maps (read-only)
   ========================================================================== */

const searchModal = $("search-modal");
const peopleModal = $("people-modal");

function openSearch() {
    searchModal.classList.remove("hidden");
    $("search-input").focus();
}

function closeSearch() {
    searchModal.classList.add("hidden");
}

function setSearchMessage(text) {
    const node = $("search-msg");
    node.textContent = text;
    node.classList.toggle("hidden", !text);
}

async function runSearch(text) {
    const query = text.trim().toLowerCase();
    const results = $("search-results");
    results.textContent = "";

    if (!query) {
        setSearchMessage("Type a username, or the beginning of one.");
        return;
    }
    if (!db) {
        setSearchMessage("Search is not available right now.");
        return;
    }

    setSearchMessage("Searching…");
    try {
        const snap = await db.collection("profiles")
            .orderBy("usernameLower")
            .startAt(query)
            .endAt(query + "\uf8ff")
            .limit(SEARCH_RESULTS_LIMIT)
            .get();

        if (snap.empty) {
            setSearchMessage("No map found with this username.");
            return;
        }
        setSearchMessage("");

        snap.forEach((doc) => {
            const data = doc.data();
            const isMe = Boolean(currentUser && currentUser.uid === doc.id);

            const li = el("li");
            const row = el("div", "person-item");
            row.tabIndex = 0;
            row.setAttribute("role", "button");
            row.append(el("span", "person-name", data.username || doc.id));
            row.append(el("span", "person-meta", isMe ? "this is you" : ""));
            row.append(el("span", `badge ${data.isPublic ? "public" : "private"}`, data.isPublic ? "Public" : "Private"));

            const open = async () => {
                if (isMe) {
                    closeSearch();
                    closeViewer();
                    return;
                }
                try {
                    await openViewer({ uid: doc.id, username: data.username || doc.id });
                    closeSearch();
                } catch (error) {
                    console.error(error);
                    setSearchMessage("Could not open this map. Please try again.");
                }
            };
            row.addEventListener("click", open);
            row.addEventListener("keydown", (event) => {
                if (event.key === "Enter") open();
            });

            li.append(row);
            results.append(li);
        });
    } catch (error) {
        console.error(error);
        setSearchMessage(error.code === "permission-denied"
            ? "Search is not allowed. Check your Firestore rules."
            : "Search failed. Please check your connection and try again.");
    }
}

$("search-form").addEventListener("submit", (event) => {
    event.preventDefault();
    runSearch($("search-input").value);
});
$("search-close").addEventListener("click", closeSearch);
closeOnBackdrop(searchModal, closeSearch);

// Loads another user's map. Public profile: everything. Private profile: only names and pins.
async function openViewer({ uid, username }) {
    const profileSnap = await db.collection("profiles").doc(uid).get();
    if (!profileSnap.exists) throw new Error("This profile does not exist anymore.");

    const profile = profileSnap.data();
    const isPublic = profile.isPublic === true;
    let list = [];
    let countryCounts = [];

    if (isPublic) {
        const snap = await db.collection("users").doc(uid).get();
        if (snap.exists && Array.isArray(snap.data().people)) list = snap.data().people;
    } else {
        const snap = await db.collection("publicMaps").doc(uid).get();
        if (snap.exists) {
            const data = snap.data();
            if (Array.isArray(data.people)) {
                list = data.people.map((p) => ({ id: p.id, name: p.name, pin: p.pin, country: "" }));
            }
            if (Array.isArray(data.countryCounts)) {
                countryCounts = data.countryCounts
                    .filter((entry) => entry && entry.country)
                    .map((entry) => [entry.country, Number(entry.count) || 0]);
            }
        }
    }

    enterViewer({ uid, username: profile.username || username, isPublic, countryCounts }, list.map(normalizePerson));
}

function closeAllWindows() {
    closeCountryModal();
    closePinModal();
    closeSettings();
    closePeopleModal();
    closeLightbox();
    hideCountryPreview();
}

function enterViewer(info, list) {
    // Save your own pending edits before switching
    if (!viewer && saveTimer) {
        clearTimeout(saveTimer);
        pushPeople();
    }
    if (!viewer) ownPeopleStash = people;

    viewer = info;
    readOnly = true;
    people = list;

    closeAllWindows();
    $("auth-screen").classList.add("hidden");
    updateViewerBanner();
    updateMenu();
    refreshAll();
}

function closeViewer() {
    if (!viewer) return;

    closeAllWindows();
    viewer = null;
    readOnly = false;
    people = ownPeopleStash || [];
    ownPeopleStash = null;

    updateViewerBanner();
    updateMenu();
    refreshAll();
    if (!currentUser) showAuthForm();
}

function updateViewerBanner() {
    const banner = $("viewer-banner");
    banner.classList.toggle("hidden", !viewer);
    document.body.classList.toggle("private-view", countryDetailsHidden());

    if (viewer) {
        const text = $("viewer-text");
        text.textContent = "";
        text.append(
            "👁 Viewing ",
            el("strong", null, `${viewer.username}'s map`),
            viewer.isPublic
                ? " · Public profile · read-only"
                : " · Private profile: names, pins and country colors only · read-only"
        );
        $("viewer-close").textContent = currentUser ? "Back to my map" : "Close";
    }

    // The banner changes the height of the map
    requestAnimationFrame(() => mainMap.draw());
}

// List of the people of the map being viewed
function openPeopleModal() {
    if (!viewer) return;

    $("people-title").textContent = `People met by ${viewer.username}`;
    $("people-count").textContent = people.length === 1 ? "1 person" : `${people.length} people`;
    $("people-empty").classList.toggle("hidden", people.length > 0);

    const ul = $("people-modal-list");
    ul.textContent = "";

    [...people].sort((a, b) => a.name.localeCompare(b.name)).forEach((person) => {
        const li = el("li");
        const row = el("div", "person-item");
        row.append(el("span", "person-name", person.name));
        row.append(el("span", "person-meta", person.pin && person.pin.name ? `📍 ${person.pin.name}` : ""));

        // With a public profile, a click opens the person's details
        if (viewer.isPublic && person.country) {
            row.tabIndex = 0;
            row.setAttribute("role", "button");
            row.addEventListener("click", () => {
                closePeopleModal();
                openCountryModal(person.country);
                showPerson(person.id);
            });
        } else {
            row.style.cursor = "default";
        }

        li.append(row);
        ul.append(li);
    });

    peopleModal.classList.remove("hidden");
}

function closePeopleModal() {
    peopleModal.classList.add("hidden");
}

$("viewer-people").addEventListener("click", openPeopleModal);
$("viewer-close").addEventListener("click", closeViewer);
$("people-close").addEventListener("click", closePeopleModal);
closeOnBackdrop(peopleModal, closePeopleModal);

/* ==========================================================================
   Menu
   ========================================================================== */

function usernameOf(user) {
    return (user.email || "").split("@")[0];
}

function updateMenu() {
    const signedIn = Boolean(currentUser);
    $("menu-user-label").textContent = signedIn ? "Signed in as" : "Not signed in";
    $("menu-username").textContent = signedIn ? usernameOf(currentUser) : "Guest";
    $("menu-home").classList.toggle("hidden", !(signedIn && viewer));
    $("menu-settings").classList.toggle("hidden", !(signedIn && !viewer));
    $("menu-logout").classList.toggle("hidden", !signedIn);
    $("menu-login").classList.toggle("hidden", signedIn);
}

function openMenu() {
    $("menu-panel").classList.remove("hidden");
    $("menu-btn").setAttribute("aria-expanded", "true");
}

function closeMenu() {
    $("menu-panel").classList.add("hidden");
    $("menu-btn").setAttribute("aria-expanded", "false");
}

$("menu-btn").addEventListener("click", (event) => {
    event.stopPropagation();
    if ($("menu-panel").classList.contains("hidden")) openMenu();
    else closeMenu();
});

document.addEventListener("click", (event) => {
    if (!event.target.closest(".menu")) closeMenu();
});

$("menu-home").addEventListener("click", () => { closeMenu(); closeViewer(); });
$("menu-search").addEventListener("click", () => { closeMenu(); openSearch(); });
$("menu-pins").addEventListener("click", () => { closeMenu(); openPinOverview(); });
$("menu-settings").addEventListener("click", () => { closeMenu(); openSettings(); });
$("menu-logout").addEventListener("click", () => { closeMenu(); logout(); });
$("menu-login").addEventListener("click", () => { closeMenu(); closeViewer(); });
$("auth-search").addEventListener("click", openSearch);

/* ==========================================================================
   Accounts (Firebase Authentication) and cloud data (Firestore)
   ========================================================================== */

let auth = null;
let db = null;
let currentUser = null;
let userDocRef = null;
let unsubscribeData = null;
let saveTimer = null;
let dataReady = false;
let lastSyncedJson = "";
let authMode = "login";

const FIREBASE_READY = Boolean(FIREBASE_CONFIG.apiKey) && !FIREBASE_CONFIG.apiKey.startsWith("YOUR_");

// JSON with sorted keys, so two identical objects always give the same text
function stableJson(value) {
    return JSON.stringify(value, (key, val) =>
        val && typeof val === "object" && !Array.isArray(val)
            ? Object.keys(val).sort().reduce((acc, k) => { acc[k] = val[k]; return acc; }, {})
            : val
    );
}

function setSyncStatus(state) {
    const labels = {
        loading: "☁️ Loading…",
        saving: "☁️ Saving…",
        saved: "☁️ Saved",
        error: "⚠️ Sync problem",
        profile: "⚠️ Profile not saved: others can't find you"
    };
    const node = $("sync-status");
    node.textContent = labels[state] || "";
    node.classList.toggle("error", state === "error" || state === "profile");
}

// Stores your people in your account, plus a copy with only names and pins that anyone can see
function scheduleSave() {
    if (readOnly || !userDocRef || !dataReady) return;
    setSyncStatus("saving");
    clearTimeout(saveTimer);
    saveTimer = setTimeout(pushPeople, SAVE_DELAY_MS);
}

function pushPeople() {
    saveTimer = null;
    if (!userDocRef || !publicMapRef || !dataReady) return Promise.resolve();

    const clean = JSON.parse(JSON.stringify(ownPeople())); // removes anything Firestore can't store
    lastSyncedJson = stableJson(clean);
    const stamp = firebase.firestore.FieldValue.serverTimestamp();

    const batch = db.batch();
    batch.set(userDocRef, { people: clean, updatedAt: stamp });
    // Number of people per country (lets visitors see the map colors without knowing who is from where)
    const counts = new Map();
    clean.forEach((p) => {
        if (p.country) counts.set(p.country, (counts.get(p.country) || 0) + 1);
    });

    batch.set(publicMapRef, {
        people: clean.map((p) => ({ id: p.id, name: p.name, pin: p.pin || null })),
        countryCounts: [...counts].map(([country, count]) => ({ country, count })),
        updatedAt: stamp
    });

    return batch.commit()
        .then(() => { if (!saveTimer) setSyncStatus("saved"); })
        .catch((error) => {
            console.error(error);
            setSyncStatus("error");
        });
}

// Save right away when the tab is hidden or closed
document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && saveTimer) {
        clearTimeout(saveTimer);
        pushPeople();
    }
});

// Keeps your own list up to date (kept aside while you view another map)
function setOwnPeople(list) {
    const normalized = list.map(normalizePerson);
    if (viewer) ownPeopleStash = normalized;
    else people = normalized;
}

function offerLegacyImport() {
    const legacy = loadLegacyPeople();
    if (!legacy.length) return;

    const label = legacy.length === 1 ? "person" : "people";
    if (!confirm(`Import the ${legacy.length} ${label} saved on this device into your account?`)) return;

    setOwnPeople(legacy);
    try { localStorage.removeItem(LEGACY_STORAGE_KEY); } catch (error) { /* ignore */ }
    pushPeople();
}

function refreshOpenCountryWindow() {
    if (!currentCountry) return;
    if (currentPersonId && !personById(currentPersonId)) showList();
    else if (!currentPersonId) renderList();
}

function onDataSnapshot(snap) {
    if (snap.metadata.hasPendingWrites) return;          // echo of our own write
    if (snap.metadata.fromCache && !snap.exists) return; // not confirmed by the server yet
    if (saveTimer) return;                               // local edits waiting to be saved win

    const data = snap.exists ? snap.data() : null;
    const remote = data && Array.isArray(data.people) ? data.people : null;

    // First load after login
    if (!dataReady) {
        dataReady = true;
        if (remote) {
            setOwnPeople(remote);
        } else {
            setOwnPeople([]);
            offerLegacyImport(); // new account: offer to import data from this device
        }
        lastSyncedJson = stableJson(ownPeople());
        setSyncStatus("saved");
        refreshAll();
        if (remote) pushPeople(); // updates the data format and the public copy (names + pins)
        return;
    }

    // Change made from another device
    if (remote) {
        const normalized = remote.map(normalizePerson);
        const json = stableJson(normalized);
        if (json === lastSyncedJson) return;

        lastSyncedJson = json;
        setOwnPeople(remote);
        if (!viewer) {
            refreshAll();
            refreshOpenCountryWindow();
        }
        setSyncStatus("saved");
    }
}

// ---------- Profile (username + public/private) ----------
// Makes sure the profile used by the search exists: created at the first login,
// repaired if incomplete, and retried if the first attempt fails.
async function ensureProfile(user, attempt = 1) {
    const username = usernameOf(user);
    const ref = db.collection("profiles").doc(user.uid);
    profileRef = ref;

    try {
        const snap = await ref.get();
        const data = snap.exists ? snap.data() : null;
        profileIsPublic = Boolean(data && data.isPublic === true);

        if (!data) {
            // New profile: private by default
            await ref.set({
                username,
                usernameLower: username,
                isPublic: false,
                createdAt: firebase.firestore.FieldValue.serverTimestamp()
            });
        } else if (data.username !== username || data.usernameLower !== username) {
            await ref.set({ username, usernameLower: username }, { merge: true });
        }
    } catch (error) {
        console.error(`Could not save the profile (attempt ${attempt}):`, error);
        if (!currentUser || currentUser.uid !== user.uid) return; // logged out in the meantime

        if (attempt < 3) setTimeout(() => ensureProfile(user, attempt + 1), 1500 * attempt);
        else setSyncStatus("profile");
    }
}

// ---------- Session ----------
function startSession(user) {
    currentUser = user;
    userDocRef = db.collection("users").doc(user.uid);
    publicMapRef = db.collection("publicMaps").doc(user.uid);
    dataReady = false;

    $("auth-password").value = "";
    $("auth-confirm").value = "";
    $("auth-screen").classList.add("hidden");
    updateMenu();
    setSyncStatus("loading");
    ensureProfile(user);

    unsubscribeData = userDocRef.onSnapshot(onDataSnapshot, (error) => {
        console.error(error);
        setSyncStatus("error");
    });
}

function endSession() {
    if (unsubscribeData) unsubscribeData();
    unsubscribeData = null;
    userDocRef = null;
    publicMapRef = null;
    profileRef = null;
    profileIsPublic = false;
    currentUser = null;
    dataReady = false;
    clearTimeout(saveTimer);
    saveTimer = null;
    lastSyncedJson = "";

    closeMenu();
    closeAllWindows();
    closeSearch();

    viewer = null;
    readOnly = false;
    ownPeopleStash = null;
    people = [];
    photoCache.clear();

    updateViewerBanner();
    updateMenu();
    refreshAll();
    setSyncStatus("");
    showAuthForm();
}

async function logout() {
    if (saveTimer) {
        clearTimeout(saveTimer);
        // Don't wait forever if the device is offline
        await Promise.race([pushPeople(), new Promise((resolve) => setTimeout(resolve, 3000))]);
    }
    await auth.signOut();
}

function onAuthChanged(user) {
    $("auth-checking").classList.add("hidden");
    try {
        if (user) startSession(user);
        else endSession();
    } catch (error) {
        console.error(error);
        showAuthForm();
        showAuthError(`Something went wrong while opening the account (${error.message}). Please reload the page.`);
    }
}

// ---------- Login screen ----------
function showAuthForm() {
    $("auth-screen").classList.remove("hidden");
    $("auth-checking").classList.add("hidden");
    $("auth-card").classList.remove("hidden");
    $("auth-username").value = "";
    $("auth-password").value = "";
    $("auth-confirm").value = "";
    setAuthMode("login");
    $("auth-username").focus();
}

function showAuthFatal(message) {
    $("auth-card").classList.add("hidden");
    $("auth-checking").textContent = message;
    $("auth-checking").classList.remove("hidden");
}

function setAuthMode(mode) {
    authMode = mode;
    const registering = mode === "register";
    $("tab-login").classList.toggle("active", !registering);
    $("tab-register").classList.toggle("active", registering);
    $("auth-confirm-field").classList.toggle("hidden", !registering);
    $("auth-password-hint").classList.toggle("hidden", !registering);
    $("auth-submit").textContent = registering ? "Create account" : "Log in";
    $("auth-password").autocomplete = registering ? "new-password" : "current-password";
    hideAuthError();
}

function showAuthError(message) {
    const node = $("auth-error");
    node.textContent = message;
    node.classList.remove("hidden");
}

function hideAuthError() {
    $("auth-error").classList.add("hidden");
}

function friendlyAuthError(error) {
    const messages = {
        "auth/invalid-credential": "Wrong username or password.",
        "auth/invalid-login-credentials": "Wrong username or password.",
        "auth/user-not-found": "Wrong username or password.",
        "auth/wrong-password": "Wrong username or password.",
        "auth/email-already-in-use": "This username is already taken.",
        "auth/weak-password": "The password must have at least 6 characters.",
        "auth/too-many-requests": "Too many attempts. Please wait a moment and try again.",
        "auth/network-request-failed": "Network error. Check your internet connection.",
        "auth/operation-not-allowed": "Email/password sign-in is not enabled in your Firebase project (Authentication > Sign-in method).",
        "auth/invalid-api-key": "The Firebase API key is invalid. Check FIREBASE_CONFIG in script.js.",
        "auth/invalid-email": "This username can't be used. Please try another one.",
        "auth/password-does-not-meet-requirements": "The password does not meet the requirements set in your Firebase project.",
        "auth/quota-exceeded": "Firebase's limit for new accounts was reached. Please try again later.",
        "auth/admin-restricted-operation": "Creating accounts is disabled in your Firebase project (Authentication > Settings > User actions).",
        "auth/operation-not-supported-in-this-environment": "Firebase sign-in does not work when the page is opened as a file. Open it through a web server (for example http://localhost:8000).",
        "auth/unauthorized-domain": "This website address is not authorized in Firebase (Authentication > Settings > Authorized domains).",
        "auth/web-storage-unsupported": "Your browser blocks the storage needed to stay signed in. Allow cookies and site data for this page.",
        "auth/internal-error": "Firebase reported an internal error. Please try again in a moment."
    };
    return messages[error.code] || `Something went wrong (${error.code || error.message}).`;
}

function setAuthBusy(busy) {
    const button = $("auth-submit");
    button.disabled = busy;
    // Only the button changes here: an error message that was just shown must stay visible
    button.textContent = busy
        ? "Please wait…"
        : (authMode === "register" ? "Create account" : "Log in");
}

$("tab-login").addEventListener("click", () => setAuthMode("login"));
$("tab-register").addEventListener("click", () => setAuthMode("register"));

$("auth-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    hideAuthError();

    const username = $("auth-username").value.trim().toLowerCase();
    const password = $("auth-password").value;

    const validUsername = /^[a-z0-9][a-z0-9._-]{1,28}[a-z0-9]$/.test(username) && !username.includes("..");
    if (!validUsername) {
        showAuthError("Username: 3 to 30 characters (letters, numbers, . _ -), starting and ending with a letter or number.");
        return;
    }
    if (!password) {
        showAuthError("Please enter your password.");
        return;
    }
    if (authMode === "register" && password.length < 6) {
        showAuthError("The password must have at least 6 characters.");
        $("auth-password").focus();
        return;
    }
    if (authMode === "register" && password !== $("auth-confirm").value) {
        showAuthError("The two passwords are different.");
        return;
    }

    const email = `${username}@${AUTH_EMAIL_DOMAIN}`;
    setAuthBusy(true);
    try {
        if (authMode === "register") await auth.createUserWithEmailAndPassword(email, password);
        else await auth.signInWithEmailAndPassword(email, password);
        // onAuthStateChanged takes it from here
    } catch (error) {
        console.error(error);
        showAuthError(friendlyAuthError(error));
        $("auth-password").focus();
        $("auth-password").select();
    } finally {
        setAuthBusy(false);
    }
});

function initFirebase() {
    if (typeof firebase === "undefined") {
        showAuthFatal("Could not load Firebase. Please check your internet connection.");
        return false;
    }
    if (!FIREBASE_READY) {
        showAuthFatal("Firebase is not configured yet. Paste your Firebase config in FIREBASE_CONFIG at the top of script.js.");
        return false;
    }

    firebase.initializeApp(FIREBASE_CONFIG);
    auth = firebase.auth();
    db = firebase.firestore();
    return true;
}

/* ==========================================================================
   Controls, keyboard, resize
   ========================================================================== */

function wireControls(map, ids) {
    $(ids.zoomIn).addEventListener("click", () => map.zoomBy(1.6));
    $(ids.zoomOut).addEventListener("click", () => map.zoomBy(1 / 1.6));
    $(ids.reset).addEventListener("click", () => map.reset());
}

wireControls(mainMap, { zoomIn: "zoom-in", zoomOut: "zoom-out", reset: "zoom-reset" });
wireControls(pinMap, { zoomIn: "pin-zoom-in", zoomOut: "pin-zoom-out", reset: "pin-zoom-reset" });

// Escape closes the window on top
function closeTopmostWindow() {
    const isOpen = (node) => !node.classList.contains("hidden");

    if (isOpen($("lightbox"))) closeLightbox();
    else if (isOpen(searchModal)) closeSearch();
    else if (isOpen(pinModal)) closePinModal();
    else if (isOpen(peopleModal)) closePeopleModal();
    else if (isOpen(settingsModal)) closeSettings();
    else if (isOpen(countryModal)) closeCountryModal();
}

document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!$("menu-panel").classList.contains("hidden")) closeMenu();
    else closeTopmostWindow();
});

let resizeTimer;
window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
        mainMap.draw();
        if (!pinModal.classList.contains("hidden")) pinMap.draw();
    }, 200);
});

/* ==========================================================================
   Data loading
   ========================================================================== */

// Some polygons can have an inverted winding order, which makes d3 fill the whole
// sphere except the country itself. A real country never covers more than a hemisphere,
// so any polygon larger than that gets its rings reversed.
function fixWinding(featureCollection) {
    const HEMISPHERE = 2 * Math.PI;

    const fixPolygon = (rings) =>
        d3.geoArea({ type: "Polygon", coordinates: rings }) > HEMISPHERE
            ? rings.map((ring) => ring.slice().reverse())
            : rings;

    featureCollection.features.forEach((feature) => {
        const geometry = feature.geometry;
        if (!geometry) return;

        if (geometry.type === "Polygon") {
            geometry.coordinates = fixPolygon(geometry.coordinates);
        } else if (geometry.type === "MultiPolygon") {
            geometry.coordinates = geometry.coordinates.map(fixPolygon);
        }
    });

    return featureCollection;
}

buildLegend($("legend"), "People met");
buildLegend($("pin-legend"), "Pins per country");
updateMenu();
refreshAll();

// Keep the user signed in on this device (stored in the browser until they log out)
if (initFirebase()) {
    auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL).catch(console.warn);
    auth.onAuthStateChanged(onAuthChanged);
}

d3.json(WORLD_URL)
    .then((world) => {
        countriesData = fixWinding(topojson.feature(world, world.objects.countries));
        mainMap.draw();
        $("loading").classList.add("done");
    })
    .catch((error) => {
        console.error(error);
        $("loading").textContent = "Unable to load the map. Please check your internet connection.";
    });
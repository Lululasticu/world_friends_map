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
const SHOW_PIN_LABELS = true;  // show the place name next to each pin

// Pin map: color of the countries while choosing a place
const PIN_MAP_COUNTRY_COLOR = "#cfd9ea";

// Other
const MAX_ZOOM = 60;
const LEGACY_STORAGE_KEY = "worldFriendsMap.people.v1"; // data saved on this device before accounts existed
const SAVE_DELAY_MS = 800; // short wait after an edit before saving to the cloud

// ---------- FIREBASE — paste your project's config here ----------
// Firebase console > Project settings > Your apps > Web app > "Config"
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
// Natural Earth 1:50m data: detailed enough to include almost every country, including small ones
const WORLD_URL = "https://cdn.jsdelivr.net/npm/world-atlas@2/countries-50m.json";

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

function hasAge(person) {
    return person.age !== "" && person.age !== null && person.age !== undefined;
}

/* ==========================================================================
   Data (saved in the browser's localStorage)
   ========================================================================== */

let people = []; // filled from the user's cloud data after login
let countsByCountry = new Map();   // people per country (main map colors)
let pinCountsByCountry = new Map(); // pins per country (meeting places map colors)
let countriesData = null;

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
    try {
        scheduleSave(); // saved to the user's account in the cloud (see the Firebase section)
    } catch (error) {
        console.warn("Could not save the data:", error);
    }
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

        // Place name next to the pin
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
    const list = peopleOf(name);
    if (!list.length && !SHOW_EMPTY_COUNTRY_PREVIEW) return;

    previewEl.textContent = "";

    const title = el("div", "country-tooltip-title");
    title.append(
        el("strong", null, name),
        el("span", "country-tooltip-count", list.length === 1 ? "1 person" : `${list.length} people`)
    );
    previewEl.append(title);

    if (list.length) {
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
    countsByCountry = new Map();
    people.forEach((p) => {
        countsByCountry.set(p.country, (countsByCountry.get(p.country) || 0) + 1);
    });

    mainMap.recolor();
    updateStats();
    if (currentCountry) updateCountryHeader();
}

function updateStats() {
    const countries = [...countsByCountry.values()].filter((n) => n > 0).length;
    const total = people.length;
    $("stats").textContent = total
        ? `${total} ${total === 1 ? "person" : "people"} met · ${countries} ${countries === 1 ? "country" : "countries"}`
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
    hideCountryPreview();
    currentCountry = name;
    currentPersonId = null;
    pendingPin = null;
    $("add-name").value = "";
    updateAddPinButton();

    mainMap.highlight(name);
    updateCountryHeader();
    showList();
    countryModal.classList.remove("hidden");
    $("add-name").focus();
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
    if (id === targetId) return;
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

function renderList() {
    const list = peopleOf(currentCountry);
    const ul = $("people-list");
    ul.textContent = "";

    $("empty-msg").classList.toggle("hidden", list.length > 0);

    const hint = $("order-hint");
    hint.classList.toggle("hidden", list.length < 2);
    hint.textContent = `Drag a row (or use the arrows) to reorder. The first ${HOVER_LIST_SIZE} (yellow edge) appear when you hover the country on the map.`;

    list.forEach((person, index) => {
        const li = el("li");
        const row = el("div", "person-item");
        row.draggable = true;
        row.tabIndex = 0;
        row.setAttribute("role", "button");
        if (index < HOVER_LIST_SIZE) row.classList.add("in-preview");

        row.append(el("span", "drag-handle", "⋮⋮"));
        row.append(el("span", "person-name", person.name));

        const meta = [
            person.nationality && person.nationality.trim(),
            hasAge(person) ? `${person.age} yrs` : ""
        ].filter(Boolean).join(" · ");
        row.append(el("span", "person-meta", meta));

        if (person.pin) {
            const pinIcon = el("span", "person-pin", "📍");
            if (person.pin.name) pinIcon.title = person.pin.name;
            row.append(pinIcon);
        }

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

        // Open the person's details
        row.addEventListener("click", () => showPerson(person.id));
        row.addEventListener("keydown", (event) => {
            if (event.key === "Enter" && event.target === row) showPerson(person.id);
        });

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

        li.append(row);
        ul.append(li);
    });
}

function showPerson(id) {
    const person = personById(id);
    if (!person) return;

    currentPersonId = id;
    $("list-view").classList.add("hidden");
    $("person-view").classList.remove("hidden");
    $("back-btn").classList.remove("hidden");

    $("p-name").value = person.name;
    $("p-nationality").value = person.nationality || "";
    $("p-age").value = hasAge(person) ? person.age : "";
    $("p-notes").value = person.notes || "";
    updatePersonPinStatus(person);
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
    const input = $("add-name");
    const name = input.value.trim();
    if (!name || !currentCountry) return;

    people.push({
        id: newId(),
        name,
        country: currentCountry,
        nationality: "",
        age: "",
        notes: "",
        pin: pendingPin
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
        const person = personById(currentPersonId);
        if (!person) return;
        apply(person, event.target.value);
        savePeople();
    });
}

bindPersonField("p-name", (person, value) => {
    if (value.trim()) person.name = value.trim();
});
bindPersonField("p-nationality", (person, value) => { person.nationality = value; });
bindPersonField("p-age", (person, value) => { person.age = value === "" ? "" : Number(value); });
bindPersonField("p-notes", (person, value) => { person.notes = value; });

$("p-pin-btn").addEventListener("click", () => {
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
    const person = personById(currentPersonId);
    if (!person) return;
    if (!confirm(`Delete ${person.name}?`)) return;

    people = people.filter((p) => p.id !== person.id);
    savePeople();
    refreshAll();
    showList();
});

$("p-done").addEventListener("click", showList);
$("back-btn").addEventListener("click", showList);
$("country-close").addEventListener("click", closeCountryModal);

// Clicking the dark background closes the window
let backdropPressed = false;
countryModal.addEventListener("mousedown", (event) => { backdropPressed = event.target === countryModal; });
countryModal.addEventListener("click", (event) => {
    if (backdropPressed && event.target === countryModal) closeCountryModal();
});

/* ==========================================================================
   Pin map window
   ========================================================================== */

const pinModal = $("pin-modal");
let pinMode = null;      // "pick" (choose a place) or "view" (see every meeting place)
let draftPin = null;     // pin currently placed on the map
let draftPersonName = ""; // name of the person, shown next to the pin
let draftPlace = "";     // place name typed for the pin
let pinCallback = null;  // called with the chosen pin (or null if removed)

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
        tooltip.append(el("div", null, `From: ${person.country}`));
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

    $("pin-title").textContent = "Meeting places";
    $("pin-hint").textContent = pinned.length
        ? `${pinned.length} ${pinned.length === 1 ? "pin" : "pins"} on the map. Countries are colored by their number of pins. Click a pin to see who you met there.`
        : "No pins yet. Add a pin when you register someone, and it will show up here.";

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
   Controls, keyboard, resize
   ========================================================================== */

function wireControls(map, ids) {
    $(ids.zoomIn).addEventListener("click", () => map.zoomBy(1.6));
    $(ids.zoomOut).addEventListener("click", () => map.zoomBy(1 / 1.6));
    $(ids.reset).addEventListener("click", () => map.reset());
}

wireControls(mainMap, { zoomIn: "zoom-in", zoomOut: "zoom-out", reset: "zoom-reset" });
wireControls(pinMap, { zoomIn: "pin-zoom-in", zoomOut: "pin-zoom-out", reset: "pin-zoom-reset" });

document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!pinModal.classList.contains("hidden")) closePinModal();
    else if (!countryModal.classList.contains("hidden")) closeCountryModal();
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

/* ==========================================================================
   Menu
   ========================================================================== */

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

document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeMenu();
});

$("menu-pins").addEventListener("click", () => {
    closeMenu();
    openPinOverview();
});

$("menu-logout").addEventListener("click", () => {
    closeMenu();
    logout();
});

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

function usernameOf(user) {
    return (user.email || "").split("@")[0];
}

function setSyncStatus(state) {
    const labels = {
        loading: "☁️ Loading…",
        saving: "☁️ Saving…",
        saved: "☁️ Saved",
        error: "⚠️ Sync problem"
    };
    const node = $("sync-status");
    node.textContent = labels[state] || "";
    node.classList.toggle("error", state === "error");
}

// ---------- Cloud saving ----------
function scheduleSave() {
    if (!userDocRef || !dataReady) return;
    setSyncStatus("saving");
    clearTimeout(saveTimer);
    saveTimer = setTimeout(pushPeople, SAVE_DELAY_MS);
}

function pushPeople() {
    saveTimer = null;
    if (!userDocRef || !dataReady) return Promise.resolve();

    const clean = JSON.parse(JSON.stringify(people)); // removes anything Firestore can't store
    lastSyncedJson = stableJson(clean);

    return userDocRef
        .set({ people: clean, updatedAt: firebase.firestore.FieldValue.serverTimestamp() })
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

// ---------- Cloud loading (live updates from other devices too) ----------
function offerLegacyImport() {
    const legacy = loadLegacyPeople();
    if (!legacy.length) return;

    const label = legacy.length === 1 ? "person" : "people";
    if (!confirm(`Import the ${legacy.length} ${label} saved on this device into your account?`)) return;

    people = legacy;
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
            people = remote;
        } else {
            people = [];
            offerLegacyImport(); // new account: offer to import data from this device
        }
        lastSyncedJson = stableJson(people);
        setSyncStatus("saved");
        refreshAll();
        return;
    }

    // Change made from another device
    if (remote && stableJson(remote) !== lastSyncedJson) {
        people = remote;
        lastSyncedJson = stableJson(remote);
        refreshAll();
        refreshOpenCountryWindow();
        setSyncStatus("saved");
    }
}

// ---------- Session ----------
function startSession(user) {
    currentUser = user;
    userDocRef = db.collection("users").doc(user.uid);
    dataReady = false;

    $("menu-username").textContent = usernameOf(user);
    $("auth-password").value = "";
    $("auth-confirm").value = "";
    $("auth-screen").classList.add("hidden");
    setSyncStatus("loading");

    unsubscribeData = userDocRef.onSnapshot(onDataSnapshot, (error) => {
        console.error(error);
        setSyncStatus("error");
    });
}

function endSession() {
    if (unsubscribeData) unsubscribeData();
    unsubscribeData = null;
    userDocRef = null;
    currentUser = null;
    dataReady = false;
    clearTimeout(saveTimer);
    saveTimer = null;
    lastSyncedJson = "";

    closeMenu();
    closePinModal();
    closeCountryModal();
    hideCountryPreview();

    people = [];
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
    if (user) startSession(user);
    else endSession();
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
        "auth/invalid-api-key": "The Firebase API key is invalid. Check FIREBASE_CONFIG in script.js."
    };
    return messages[error.code] || `Something went wrong (${error.code || error.message}).`;
}

function setAuthBusy(busy) {
    const button = $("auth-submit");
    button.disabled = busy;
    if (busy) button.textContent = "Please wait…";
    else setAuthMode(authMode);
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
        showAuthError(friendlyAuthError(error));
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

buildLegend($("legend"), "People met");
buildLegend($("pin-legend"), "Pins per country");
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
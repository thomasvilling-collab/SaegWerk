// saegwerk-release: 7
"use strict";

const element = (id) => document.getElementById(id);
const sides = element("sides");
const form = element("plan-form");
const number = (value, digits = 0) => value.toLocaleString("de-DE", {maximumFractionDigits: digits});
const defaults = { fields: {}, sides: [{shape: "board", width: "70", height: "25"}] };
const fieldIds = ["diameter", "middle", "length", "kerf", "reserve", "main-width", "main-height", "priority", "size-mode", "shrinkage", "cut-view"];
const stemFieldIds = ["diameter", "middle", "length"];
let lastPlan = null;
let charge = null;
let chargeRead = 0;
let manualStem = null;
let activeStemName = "";
const stemMeasureLabels = {diameter: "Zopfdurchmesser", middle: "Mitteldurchmesser", length: "Stammlänge"};
let chargeMeasurements = [];
let chargeFields = [];
let chargeRun = 0;

function addSide(data = {})
{
    const row = element("side-template").content.firstElementChild.cloneNode(true);
    const shape = row.querySelector(".shape");
    shape.value = data.shape === "fixed" ? "fixed" : "board";
    row.querySelector(".width").value = data.width ?? "70";
    row.querySelector(".height").value = data.height ?? "25";
    function updateLabel()
    {
        row.querySelector(".width-label").textContent = shape.value === "board" ? "Mindestbreite" : "Breite";
    }
    shape.addEventListener("change", updateLabel);
    row.querySelector(".remove").addEventListener("click", () =>
    {
        row.remove();
        element("add").disabled = false;
        invalidate();
        invalidateCharge();
        element("add").focus();
    });
    updateLabel();
    sides.append(row);
    element("add").disabled = sides.children.length >= 12;
    return shape;
}

function readState()
{
    return {
        fields: Object.fromEntries(fieldIds.map((id) => [id, element(id).value])),
        sides: Array.from(sides.children, (row) => ({
            shape: row.querySelector(".shape").value,
            width: row.querySelector(".width").value,
            height: row.querySelector(".height").value
        }))
    };
}

function storeState()
{
    try
    {
        const state = readState();
        if (manualStem)
        {
            Object.assign(state.fields, manualStem);
        }
        localStorage.setItem("saegwerk.inputs.v1", JSON.stringify(state));
    }
    catch
    {
        // Planning remains available when local storage is disabled.
    }
}

function invalidate()
{
    element("result").hidden = true;
    element("form-status").hidden = true;
    lastPlan = null;
    storeState();
}

function parseCharge(text)
{
    let charge;
    try
    {
        charge = JSON.parse(text);
    }
    catch
    {
        throw new Error("Die Datei enthält kein gültiges JSON.");
    }
    if (charge?.format !== "BelegWerk-Schnittcharge" || charge.version !== 1 ||
        !Array.isArray(charge.stems) || charge.stems.length === 0 ||
        charge.stems.some((stem) => typeof stem?.id !== "string" || !stem.id.trim()))
    {
        throw new Error("Erwartet wird eine BelegWerk-Schnittcharge mit mindestens einem Stamm.");
    }
    return charge;
}

function stemName(stem, index)
{
    const id = Number.isSafeInteger(stem.number) && stem.number > 0 ? "Stamm " + stem.number : "Eintrag " + (index + 1);
    const suffix = typeof stem.species === "string" && stem.species.trim() ? " · " + stem.species.trim() : "";
    return id + suffix;
}

function supportedMeasure(value, min, max, scale)
{
    if (!Number.isFinite(value) || value < min || value > max ||
        Math.abs(value * scale - Math.round(value * scale)) > 1e-7)
    {
        return "";
    }
    return String(Math.round(value * scale) / scale).replace(".", ",");
}

function restoreManualStem()
{
    if (!manualStem)
    {
        return;
    }
    for (const [id, value] of Object.entries(manualStem))
    {
        element(id).value = value;
    }
    manualStem = null;
    activeStemName = "";
}

const chargeFile = element("charge-file");
const chargeStems = element("charge-stem");
const chargeStatus = element("charge-status");
const stemHint = element("charge-stem-hint");
element("load-charge").addEventListener("click", () =>
{
    chargeFile.click();
});
function activateCharge(loaded, measurements = [])
{
    restoreManualStem();
    charge = loaded;
    loadChargeMeasurements(measurements);
    chargeStems.replaceChildren(new Option("Manuelle Eingabe", ""));
    for (const [index, stem] of charge.stems.entries())
    {
        const length = supportedMeasure(stem.lengthM, 0.1, 30, 1000);
        const middle = supportedMeasure(stem.diameterUnderBarkCm, 2, 150, 10);
        const details = [length && length + " m", middle && "MD " + middle + " cm"].filter(Boolean);
        chargeStems.add(new Option([stemName(stem, index), ...details].join(" · "), String(index)));
    }
    element("charge-selection").hidden = false;
    stemHint.hidden = true;
    const name = typeof charge.name === "string" && charge.name.trim() ? charge.name.trim() + " · " : "";
    chargeStatus.textContent = name + charge.stems.length +
        (charge.stems.length === 1 ? " Stamm geladen." : " Stämme geladen.");
    chargeStatus.classList.remove("error");
    invalidate();
}
chargeFile.addEventListener("change", async () =>
{
    const file = chargeFile.files[0];
    chargeFile.value = "";
    if (!file)
    {
        return;
    }
    const request = ++chargeRead;
    try
    {
        if (file.size > 10 * 1024 * 1024)
        {
            throw new Error("Die Schnittcharge darf bis zu 10 MB groß sein.");
        }
        const loaded = parseCharge(await file.text());
        if (request !== chargeRead)
        {
            return;
        }
        activateCharge(loaded);
        chargeStems.focus();
    }
    catch (error)
    {
        if (request === chargeRead)
        {
            chargeStatus.textContent = error.message;
            chargeStatus.classList.add("error");
        }
    }
});
chargeStems.addEventListener("change", () =>
{
    if (chargeStems.value === "")
    {
        restoreManualStem();
        stemHint.hidden = true;
        invalidate();
        return;
    }
    if (!manualStem)
    {
        manualStem = Object.fromEntries(stemFieldIds.map((id) => [id, element(id).value]));
    }
    const index = Number(chargeStems.value);
    const stem = charge.stems[index];
    activeStemName = stemName(stem, index);
    for (const id of stemFieldIds)
    {
        element(id).value = chargeMeasurements[index][id];
    }
    updateStemHint();
    invalidate();
});

function invalidateCharge()
{
    chargeRun++;
    element("charge-output").hidden = true;
    element("charge-plan-status").textContent = "";
    element("optimize-charge").disabled = false;
}

function updateStemHint()
{
    if (chargeStems.value === "")
    {
        stemHint.hidden = true;
        return;
    }
    const fields = chargeMeasurements[Number(chargeStems.value)];
    const missing = stemFieldIds.filter((id) => !fields[id].trim()).map((id) => stemMeasureLabels[id]);
    stemHint.hidden = missing.length === 0;
    stemHint.textContent = missing.length ? "Fehlende Maße: " + missing.join(", ") + "." : "";
}

function loadChargeMeasurements(restored = [])
{
    const body = element("charge-measurements");
    body.replaceChildren();
    chargeMeasurements = charge.stems.map((stem, index) => ({
        diameter: restored[index]?.diameter ?? "",
        middle: restored[index]?.middle ?? supportedMeasure(stem.diameterUnderBarkCm, 2, 150, 10),
        length: restored[index]?.length ?? supportedMeasure(stem.lengthM, 0.1, 30, 1000)
    }));
    chargeFields = chargeMeasurements.map((measurements, index) =>
    {
        const row = body.insertRow();
        const name = stemName(charge.stems[index], index);
        row.insertCell().textContent = name;
        return Object.fromEntries(stemFieldIds.map((id) =>
        {
            const input = document.createElement("input");
            input.inputMode = "decimal";
            input.value = measurements[id];
            input.setAttribute("aria-label", name + " · " + stemMeasureLabels[id]);
            input.addEventListener("input", () =>
            {
                measurements[id] = input.value;
                if (chargeStems.value === String(index))
                {
                    element(id).value = input.value;
                    updateStemHint();
                    invalidate();
                }
            });
            row.insertCell().append(input);
            return [id, input];
        }));
    });
    element("charge-planning").hidden = false;
    element("charge-measurements-panel").open = true;
    invalidateCharge();
}

function showChargePlan(data, requested, options)
{
    const status = element("charge-plan-status");
    const dimensions = options[0].finishedProducts.slice(0, requested.length)
        .map(({width, height}) => width + " × " + height + " mm");
    status.textContent = number(data.boardVolume, 4) + " m³ frische Bretter für die gesamte Charge";
    const counts = element("charge-demand-status");
    counts.replaceChildren();
    for (const [index, target] of requested.entries())
    {
        const actual = data.mainCounts[index];
        const item = document.createElement("li");
        item.textContent = dimensions[index] + " · " + number(actual) + " von " + number(target) +
            " Stück" + (target > actual ? " · Fehlmenge " + number(target - actual) : "");
        counts.append(item);
    }

    const body = element("charge-results");
    body.replaceChildren();
    for (const [index, plan] of data.plans.entries())
    {
        const row = body.insertRow();
        const assignments = plan.mainCounts.flatMap((count, index) =>
            count ? [number(count) + " × " + dimensions[index]] : []);
        const use = assignments.join("\n") || (plan.boardVolume ? "Nur Bretter" : "Kein Zuschnitt");
        for (const value of [stemName(charge.stems[index], index), use,
            number(plan.boardVolume, 4) + " m³"])
        {
            row.insertCell().textContent = value;
        }
        const button = document.createElement("button");
        button.type = "button";
        button.className = "secondary";
        button.textContent = "Plan";
        button.setAttribute("aria-label", "Schnittplan für " + stemName(charge.stems[index], index));
        button.addEventListener("click", () =>
        {
            chargeStems.value = String(index);
            chargeStems.dispatchEvent(new Event("change"));
            display(plan, options[index]);
            element("result-title").focus();
        });
        row.insertCell().append(button);
    }
    element("charge-output").hidden = false;
}

async function optimizeCharge()
{
    invalidateCharge();
    const request = chargeRun;
    const status = element("charge-plan-status");
    const button = element("optimize-charge");
    button.disabled = true;
    status.textContent = "Schnittcharge wird berechnet …";
    try
    {
        const requested = [];
        const extraProducts = [];
        const kinds = Number(element("charge-kinds").value);
        for (let index = 1; index <= kinds; index++)
        {
            const raw = element("charge-target-" + index).value.trim();
            if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)))
            {
                throw new Error("Kantholz " + index + ": Bitte eine ganze Sollmenge ab 0 eingeben.");
            }
            requested.push(Number(raw));
            if (index > 1)
            {
                const width = measure(element("charge-width-" + index).value, "Breite für Kantholz " + index, 10, 1500);
                const height = measure(element("charge-height-" + index).value, "Stärke für Kantholz " + index, 10, 1500);
                extraProducts.push({width, height, flexible: false});
            }
        }
        const options = chargeMeasurements.map((measurements, index) =>
        {
            try
            {
                return settings(measurements, extraProducts);
            }
            catch (error)
            {
                element("charge-measurements-panel").open = true;
                throw new Error(stemName(charge.stems[index], index) + " · " + error.message);
            }
        });
        const plan = solveCharge(options, requested);
        let next;
        let lastPause = performance.now();
        do
        {
            next = plan.next();
            if (performance.now() - lastPause >= 20)
            {
                await new Promise((resolve) => setTimeout(resolve, 0));
                lastPause = performance.now();
            }
            if (request !== chargeRun)
            {
                plan.return();
                return;
            }
        }
        while (!next.done);
        showChargePlan(next.value, requested, options);
    }
    catch (error)
    {
        status.textContent = error.message;
    }
    finally
    {
        if (request === chargeRun)
        {
            button.disabled = false;
        }
    }
}

element("optimize-charge").addEventListener("click", optimizeCharge);
element("charge-kinds").addEventListener("change", () =>
{
    const count = Number(element("charge-kinds").value);
    for (const index of [2, 3])
    {
        element("charge-product-" + index).hidden = index > count;
    }
    invalidateCharge();
});
element("charge-planning").addEventListener("keydown", (event) =>
{
    if (event.key === "Enter" && event.target.matches("input"))
    {
        event.preventDefault();
        optimizeCharge();
    }
});

function measure(raw, label, min, max, scale = 1)
{
    const normalized = raw.trim().replace(",", ".");
    const value = Number(normalized);
    const converted = Math.round(value * scale);
    if (!/^\d+(?:\.\d+)?$/.test(normalized) || value < min || value > max ||
        Math.abs(value * scale - converted) > 1e-7)
    {
        throw new Error(label + " muss zwischen " + number(min, 3) + " und " + number(max, 3) +
            " liegen. " + (scale === 1 ? "Bitte ganze Millimeter eingeben." :
                scale === 10 ? "Bitte höchstens eine Nachkommastelle eingeben." : "Bitte höchstens drei Nachkommastellen eingeben."));
    }
    return converted;
}

function settings(stemFields = null, extraProducts = null)
{
    const {fields, sides: sideInputs} = readState();
    if (stemFields)
    {
        Object.assign(fields, stemFields);
    }
    const diameter = measure(fields.diameter, "Der Zopfdurchmesser", 2, 150, 10);
    const middle = measure(fields.middle, "Der Mitteldurchmesser", 2, 150, 10);
    const length = measure(fields.length, "Die Stammlänge", 0.1, 30, 1000) / 1000;
    const kerf = measure(fields.kerf, "Die Schnittfuge", 0, 20);
    const reserve = measure(fields.reserve, "Die Randzugabe", 0, 100);
    const dryMode = fields["size-mode"] === "dry";
    if (dryMode)
    {
        element("shrinkage").closest("details").open = true;
    }
    const shrinkage = dryMode ? measure(fields.shrinkage, "Der Trocknungsschwund", 0, 30, 10) : 0;
    const remaining = 1000 - shrinkage;
    if (middle < diameter)
    {
        throw new Error("Der Mitteldurchmesser muss mindestens so groß wie der Zopfdurchmesser sein.");
    }
    if (diameter - 2 * reserve < 10)
    {
        element("reserve").closest("details").open = true;
        throw new Error("Die Randzugabe lässt weniger als 10 mm nutzbaren Zopfdurchmesser übrig.");
    }
    const dimension = (raw, label) => measure(raw, label, 10, 1500);
    const products = [{
        width: dimension(fields["main-width"], "Die Breite des Hauptprodukts"),
        height: dimension(fields["main-height"], "Die Stärke des Hauptprodukts"),
        flexible: false
    }];
    if (extraProducts)
    {
        products.push(...extraProducts);
    }
    for (const [index, product] of sideInputs.entries())
    {
        if (extraProducts && product.shape !== "board")
        {
            continue;
        }
        products.push({
            width: dimension(product.width, "Die Breite von Nebenprodukt " + (index + 1)),
            height: dimension(product.height, "Die Stärke von Nebenprodukt " + (index + 1)),
            flexible: product.shape === "board"
        });
    }
    const cutProducts = products.map((product) => ({
        ...product,
        width: Math.ceil(product.width * 1000 / remaining),
        height: Math.ceil(product.height * 1000 / remaining)
    }));
    return {diameter, middle, length, kerf, reserve, products: cutProducts,
        finishedProducts: products, dryMode, remaining, priority: fields.priority,
        mainProducts: (extraProducts?.length ?? 0) + 1, chargePlan: extraProducts !== null};
}

function drawPlan(plan, options)
{
    const canvas = element("diagram");
    const size = Math.round(canvas.clientWidth * Math.min(window.devicePixelRatio || 1, 3));
    if (!size)
    {
        return;
    }
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    const scale = (size * 0.93) / options.diameter;
    ctx.translate(size / 2, size / 2);
    ctx.scale(scale, scale);

    function circle(radius, color, stroke)
    {
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, 2 * Math.PI);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1.4 / scale;
        ctx.stroke();
    }
    circle(options.diameter / 2, "#f0dec0", "#9a7750");
    if (options.reserve)
    {
        circle(options.diameter / 2 - options.reserve, "#f7ead1", "#bf9a6b");
    }
    for (const row of plan.rows)
    {
        for (const piece of row)
        {
            const {x, y, width, height, index} = piece;
            const secondary = index >= options.mainProducts;
            ctx.fillStyle = secondary ? "#dba967" : "#286349";
            ctx.fillRect(x, y, width, height);
            ctx.lineWidth = 0.9 / scale;
            ctx.strokeStyle = secondary ? "#65451e" : "#153e30";
            ctx.strokeRect(x, y, width, height);
            const label = width + " × " + height;
            ctx.font = "600 " + 13 / scale + "px system-ui";
            if (height * scale >= 20 && ctx.measureText(label).width < width - 8 / scale)
            {
                ctx.fillStyle = secondary ? "#342514" : "#ffffff";
                ctx.textBaseline = "middle";
                ctx.textAlign = "center";
                ctx.fillText(label, x + width / 2, y + height / 2);
            }
        }
    }
}

function display(plan, options)
{
    element("result").hidden = false;
    const diameter = "Zopf Ø " + number(options.diameter / 10, 1) + " cm";
    element("result-diameter").textContent = [activeStemName, diameter].filter(Boolean).join(" · ");
    element("pieces").textContent = number(plan.count);
    element("volume").textContent = number(plan.timberVolume, 4) + " m³";
    element("yield").textContent = number(plan.yieldPercent, 1) + " %";
    element("log-volume").textContent = "Stammvolumen " + number(plan.logVolume, 4) +
        " fm · Länge je Stück " + number(options.length, 3) + " m";
    element("dimension-heading").textContent = options.dryMode ? "Sollmaß trocken in mm" : "Maße in mm";
    element("cut-dimensions").hidden = !options.dryMode;
    const grouped = new Map();
    const rowList = element("row-list");
    const woodMizer = element("cut-view").value === "wood-mizer";
    element("row-reference").textContent = woodMizer
        ? "Von oben nach unten. Die Höhen beziehen sich auf die Zopfunterkante. Waagerechte Schnitte trennen die Reihen. Stücke nebeneinander werden anschließend längs getrennt. Links und rechts gelten ab Stammmitte."
        : "Von oben nach unten. Alle Abstände gelten ab Stammmitte. Negative Werte liegen links bzw. oberhalb der Mitte.";
    rowList.replaceChildren();
    for (const row of plan.rows)
    {
        const descriptions = [];
        for (const piece of row)
        {
            const product = options.products[piece.index];
            const isMain = piece.index < options.mainProducts;
            const label = isMain
                ? (options.chargePlan ? "Kantholz " + (piece.index + 1) : "Hauptprodukt")
                : (product.flexible ? "Brett" : "Nebenprodukt") + " " + (piece.index - options.mainProducts + 1);
            const finished = options.finishedProducts[piece.index];
            const width = product.flexible ? Math.floor(piece.width * options.remaining / 1000) : finished.width;
            const dimensions = width + " × " + finished.height;
            const cutDimensions = (product.flexible ? piece.width : product.width) + " × " + product.height;
            const key = label + " " + dimensions + " " + cutDimensions;
            const group = grouped.get(key) || {label, dimensions, cutDimensions, count: 0, index: piece.index, width};
            group.count++;
            grouped.set(key, group);
            descriptions.push(label + ", " + piece.width + " × " + piece.height + " mm ab " + number(piece.x, 1) + " mm");
        }
        const {y, height} = row[0];
        const top = woodMizer ? options.diameter / 2 - y : y;
        const bottom = woodMizer ? top - height : y + height;
        const item = document.createElement("li");
        item.textContent = number(top, 1) + " bis " + number(bottom, 1) + " mm Höhe · " + descriptions.join(" · ");
        rowList.append(item);
    }
    const body = element("piece-list");
    body.replaceChildren();
    for (const row of Array.from(grouped.values()).sort((a, b) => a.index - b.index || b.width - a.width))
    {
        const tr = document.createElement("tr");
        const cells = [row.label, row.dimensions];
        if (options.dryMode)
        {
            cells.push(row.cutDimensions);
        }
        cells.push(number(row.count));
        for (const value of cells)
        {
            const td = document.createElement("td");
            td.textContent = value;
            tr.append(td);
        }
        body.append(tr);
    }
    lastPlan = {plan, options};
    drawPlan(plan, options);
}

function calculate(focus)
{
    try
    {
        const options = settings();
        const plan = solveCuts(options);
        if (!plan)
        {
            throw new Error("Das Hauptprodukt passt mit diesen Maßen nicht in den nutzbaren Zopf.");
        }
        element("form-status").hidden = true;
        display(plan, options);
        if (focus)
        {
            element("result-title").focus();
        }
    }
    catch (error)
    {
        element("result").hidden = true;
        lastPlan = null;
        const status = element("form-status");
        status.textContent = error.message;
        status.hidden = false;
    }
}

element("add").addEventListener("click", () =>
{
    addSide().focus();
    invalidate();
    invalidateCharge();
});
function updateShrinkageControl()
{
    element("shrinkage").disabled = element("size-mode").value !== "dry";
}

function updatePriorityHint()
{
    element("priority-hint").textContent = element("priority").value === "wood-mizer"
        ? "Vorrang für Hauptprodukte. Jede Schnittreihe enthält ein Brett oder gleichartige Kanthölzer für einheitliche Längsschnitte."
        : "Der Schnittplan enthält mindestens ein Hauptprodukt.";
}

element("size-mode").addEventListener("input", updateShrinkageControl);
element("priority").addEventListener("input", updatePriorityHint);
element("cut-view").addEventListener("change", () =>
{
    storeState();
    if (lastPlan)
    {
        display(lastPlan.plan, lastPlan.options);
    }
});
form.addEventListener("input", (event) =>
{
    if (event.target === chargeFile || event.target === chargeStems)
    {
        return;
    }
    invalidateCharge();
    const id = event.target.id;
    if (id === "charge-width-1" || id === "charge-height-1")
    {
        element(id === "charge-width-1" ? "main-width" : "main-height").value = event.target.value;
        invalidate();
        return;
    }
    if (event.target.closest("#charge-planning"))
    {
        return;
    }
    if (id === "main-width" || id === "main-height")
    {
        element(id === "main-width" ? "charge-width-1" : "charge-height-1").value = event.target.value;
    }
    if (chargeStems.value !== "" && manualStem && stemFieldIds.includes(id))
    {
        const index = Number(chargeStems.value);
        chargeMeasurements[index][id] = event.target.value;
        chargeFields[index][id].value = event.target.value;
        updateStemHint();
    }
    invalidate();
});
form.addEventListener("submit", (event) =>
{
    event.preventDefault();
    storeState();
    calculate(true);
});
window.addEventListener("resize", () =>
{
    if (lastPlan)
    {
        drawPlan(lastPlan.plan, lastPlan.options);
    }
});
let restored = defaults;
try
{
    const saved = JSON.parse(localStorage.getItem("saegwerk.inputs.v1"));
    if (saved?.fields && Array.isArray(saved.sides))
    {
        restored = saved;
        if (!saved.fields["size-mode"] && saved.fields.kerf === "3")
        {
            saved.fields.kerf = "2";
        }
    }
}
catch
{
    // Use the initial example if saved inputs cannot be loaded.
}
for (const id of fieldIds)
{
    if (typeof restored.fields[id] === "string")
    {
        element(id).value = restored.fields[id];
    }
}
if (!element("cut-view").value)
{
    element("cut-view").value = "wood-mizer";
}
for (const side of restored.sides.slice(0, 12))
{
    if (side && typeof side === "object")
    {
        addSide(side);
    }
}
updateShrinkageControl();
updatePriorityHint();
element("charge-width-1").value = element("main-width").value;
element("charge-height-1").value = element("main-height").value;
form.noValidate = true;
calculate(false);
const updateDraftKey = "saegwerk.update-draft.v1";

function readUpdateDraft()
{
    try
    {
        const draft = JSON.parse(sessionStorage.getItem(updateDraftKey));
        sessionStorage.removeItem(updateDraftKey);
        if (!draft)
        {
            return;
        }
        for (const [id, value] of Object.entries(draft.fields))
        {
            element(id).value = value;
        }
        element("charge-kinds").dispatchEvent(new Event("change"));
        if (draft.charge)
        {
            activateCharge(draft.charge, draft.measurements);
            chargeStems.value = draft.stem;
            chargeStems.dispatchEvent(new Event("change"));
        }
    }
    catch
    {
        // Local planning remains available with the saved defaults.
    }
}

function saveUpdateDraft()
{
    storeState();
    const fields = [...element("charge-planning").querySelectorAll("input[id], select[id]")];
    sessionStorage.setItem(updateDraftKey, JSON.stringify({
        fields: Object.fromEntries(fields.map(({id, value}) => [id, value])),
        charge,
        measurements: chargeMeasurements,
        stem: chargeStems.value
    }));
}

function workerMessage(worker, message)
{
    return new Promise((resolve, reject) =>
    {
        const channel = new MessageChannel();
        const timer = setTimeout(() =>
        {
            channel.port1.close();
            reject(new Error("Das Update meldet keine SägWerk-Version."));
        }, 2000);
        channel.port1.onmessage = (event) =>
        {
            clearTimeout(timer);
            channel.port1.close();
            resolve(event.data);
        };
        worker.postMessage(message, [channel.port2]);
    });
}

function installed(worker)
{
    return new Promise((resolve, reject) =>
    {
        const timer = setTimeout(() => finish(new Error("Zeitlimit beim Laden des Updates erreicht.")), 30000);
        function finish(error)
        {
            clearTimeout(timer);
            worker.removeEventListener("statechange", check);
            if (error)
            {
                reject(error);
            }
            else
            {
                resolve();
            }
        }
        function check()
        {
            if (["installed", "activating", "activated"].includes(worker.state))
            {
                finish();
            }
            else if (worker.state === "redundant")
            {
                finish(new Error("Der Server liefert noch keine vollständige neue Version. SägWerk bleibt beim aktuellen Stand."));
            }
        }
        worker.addEventListener("statechange", check);
        check();
    });
}

function initUpdates()
{
    if (!("serviceWorker" in navigator) || !["http:", "https:"].includes(location.protocol))
    {
        return;
    }

    const browserWorker = navigator.serviceWorker;
    let applyUpdate = false;
    browserWorker.addEventListener("controllerchange", () =>
    {
        if (applyUpdate)
        {
            location.reload();
        }
    });
    const registration = browserWorker.register("./service-worker.js", {updateViaCache: "none"});
    registration.catch(console.error);
    const button = element("check-update");
    const status = element("update-status");
    const current = Number(document.querySelector('meta[name="saegwerk-release"]').content);
    button.hidden = false;
    button.addEventListener("click", async () =>
    {
        button.disabled = true;
        status.textContent = "Suche nach einer neuen Version …";
        try
        {
            const reg = await registration;
            const address = new URL("index.html", reg.scope);
            address.searchParams.set("update-check", Date.now());
            const response = await fetch(address, {cache: "no-store"});
            if (!response.ok)
            {
                throw new Error("Der veröffentlichte Stand ist gerade nicht erreichbar.");
            }
            const html = new DOMParser().parseFromString(await response.text(), "text/html");
            const latest = Number(html.querySelector('meta[name="saegwerk-release"]')?.content);
            if (!Number.isSafeInteger(latest) || latest < current)
            {
                throw new Error("Der Server liefert einen älteren Stand. Die aktuelle Version bleibt geöffnet.");
            }
            if (latest === current)
            {
                status.textContent = "Version " + current + " ist aktuell.";
                return;
            }
            if (!reg.installing)
            {
                await reg.update();
            }
            if (reg.installing)
            {
                await installed(reg.installing);
            }
            const candidate = reg.waiting || reg.active;
            if (!candidate || await workerMessage(candidate, {type: "SÄGWERK_VERSION"}) !== latest)
            {
                throw new Error("Die neue Version ist noch nicht vollständig verfügbar. Bitte später erneut versuchen.");
            }
            try
            {
                saveUpdateDraft();
            }
            catch
            {
                if (charge)
                {
                    throw new Error("Die geladene Charge passt nicht in den Zwischenspeicher. Bitte speichere deine Maße vor einem Neustart.");
                }
            }
            status.textContent = "Version " + latest + " wird geöffnet …";
            applyUpdate = true;
            if (candidate === browserWorker.controller)
            {
                location.reload();
                return;
            }
            candidate.postMessage({type: "SÄGWERK_ACTIVATE", release: latest});
            await new Promise((resolve) => setTimeout(resolve, 5000));
            applyUpdate = false;
            status.textContent = "Die neue Version ist geladen. Öffne SägWerk erneut, um sie zu starten.";
        }
        catch (error)
        {
            status.textContent = error instanceof TypeError ? "Update derzeit nicht erreichbar." : error.message;
        }
        finally
        {
            button.disabled = false;
        }
    });
}
readUpdateDraft();
initUpdates();

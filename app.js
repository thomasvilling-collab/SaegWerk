// saegwerk-release: 26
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

function readJson(text)
{
    try
    {
        return JSON.parse(text);
    }
    catch
    {
        throw new Error("Die Datei enthält kein gültiges JSON.");
    }
}

function validateCharge(charge)
{
    if (charge?.format !== "BelegWerk-Schnittcharge" || charge.version !== 1 ||
        !Array.isArray(charge.stems) || charge.stems.length === 0 ||
        charge.stems.some((stem) => typeof stem?.id !== "string" || !stem.id.trim()))
    {
        throw new Error("Erwartet wird eine BelegWerk-Schnittcharge mit mindestens einem Stamm.");
    }
    return charge;
}

async function selectForestList(data)
{
    if (![1, 2].includes(data.version) || !Array.isArray(data.lists) || !data.lists.length)
    {
        throw new Error("Keine unterstützte ForstWerk-Holzlistendatei (Version 1 oder 2).");
    }
    const ids = new Set();
    for (const list of data.lists)
    {
        if (typeof list?.id !== "string" || !list.id.trim() || ids.has(list.id) ||
            typeof list.name !== "string" || !list.name.trim() || !Array.isArray(list.entries))
        {
            throw new Error("Die Datei enthält eine ungültige oder doppelte Holzliste.");
        }
        ids.add(list.id);
    }
    const first = data.lists.findIndex(list => list.entries.length > 0);
    if (first < 0)
    {
        throw new Error("Die Holzlisten enthalten keine Stämme.");
    }
    if (data.lists.length === 1)
    {
        return data.lists[0];
    }
    const dialog = element("forest-import");
    const select = element("forest-list");
    select.replaceChildren();
    for (const [index, list] of data.lists.entries())
    {
        const polter = list.polterName || list.defaults?.polter;
        const count = list.entries.length;
        const label = list.name + (polter ? " · " + polter : "") + " · " +
            count + (count === 1 ? " Stamm" : " Stämme");
        const option = new Option(label, String(index));
        option.disabled = !count;
        select.add(option);
    }
    select.selectedIndex = first;
    dialog.returnValue = "";
    dialog.showModal();
    await new Promise(resolve => dialog.addEventListener("close", resolve, {once: true}));
    return dialog.returnValue === "open" ? data.lists[Number(select.value)] : null;
}

function forestPlanningCharge(list)
{
    const stems = list.entries.map((entry, index) =>
    {
        if (typeof entry?.id !== "string" || !entry.id.trim())
        {
            throw new Error("Stamm " + (index + 1) + " hat keine gültige Kennung.");
        }
        const bark = entry.barkDeductionCm;
        const middle = Number.isFinite(entry.diameter) && Number.isFinite(bark) &&
            bark >= 0 && bark < entry.diameter ? Number((entry.diameter - bark).toFixed(10)) : null;
        return {id: entry.id, number: entry.number, species: entry.species, lengthM: entry.length,
            diameterUnderBarkCm: middle, topDiameterCm: entry.topDiameterCm};
    });
    return {format: "ForstWerk-Planung", id: "forstwerk:" + list.id, name: list.name, stems};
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

function formatMiddleDiameter(value)
{
    return Number.isFinite(value) && value >= 2 && value <= 150 ? String(value).replace(".", ",") : "";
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
const lastChargeKey = "saegwerk.last-charge.v1";
const cutDraftPrefix = "saegwerk.actual-cut.v1.";
const savedCharges = element("saved-charges");
let unsavedCutDraft = false;

function readStoredCharge(key)
{
    const raw = localStorage.getItem(key);
    const draft = JSON.parse(raw);
    const id = key.slice(cutDraftPrefix.length);
    if (!id || draft?.charge?.id !== id || !Array.isArray(draft.charge.stems) ||
        !draft.charge.stems.length || draft.charge.stems.some(stem => !stem?.id) ||
        (draft.actualCut && (!Array.isArray(draft.actualCut.rows) || !Array.isArray(draft.actualCut.selected))))
    {
        throw new Error("Gespeicherte Charge ist nicht lesbar.");
    }
    return {raw, draft};
}

function refreshSavedCharges()
{
    const items = [];
    let placeholder = "Keine Charge auf diesem Gerät gespeichert";
    try
    {
        for (let i = 0; i < localStorage.length; i++)
        {
            const key = localStorage.key(i);
            if (!key?.startsWith(cutDraftPrefix))
            {
                continue;
            }
            try
            {
                const {charge: batch} = readStoredCharge(key).draft;
                items.push({id: batch.id, name: String(batch.name || batch.id), count: batch.stems.length});
            }
            catch
            {
                // One unreadable draft must not hide the other stored batches.
                placeholder = "Ein gespeicherter Entwurf ist nicht lesbar";
            }
        }
    }
    catch
    {
        placeholder = "Gerätespeicher nicht verfügbar";
    }
    items.sort((a, b) => a.name.localeCompare(b.name, "de", {numeric: true}) || a.id.localeCompare(b.id));
    const names = new Set();
    const repeated = new Set();
    for (const item of items)
    {
        if (names.has(item.name))
        {
            repeated.add(item.name);
        }
        names.add(item.name);
    }
    savedCharges.replaceChildren(new Option(items.length ? "Charge auswählen" : placeholder, ""));
    for (const item of items)
    {
        const label = repeated.has(item.name) ? item.name + " (" + item.id + ")" : item.name;
        savedCharges.add(new Option(label + " · " + item.count + (item.count === 1 ? " Stamm" : " Stämme"), item.id));
    }
    savedCharges.options[0].disabled = true;
    savedCharges.value = items.some(item => item.id === charge?.id) ? charge.id : "";
    savedCharges.disabled = !items.length;
}

savedCharges.addEventListener("change", () =>
{
    const id = savedCharges.value;
    try
    {
        if (unsavedCutDraft && !saveCutDraft())
        {
            throw new Error("Wechsel abgebrochen: Der aktuelle Entwurf konnte nicht gespeichert werden.");
        }
        const {raw, draft} = readStoredCharge(cutDraftPrefix + id);
        ++chargeRead;
        activateCharge(draft.charge, draft.measurements, false, raw);
        localStorage.setItem(lastChargeKey, id);
    }
    catch (error)
    {
        chargeStatus.textContent = error.message;
        chargeStatus.classList.add("error");
        refreshSavedCharges();
    }
});
window.addEventListener("storage", event =>
{
    if (event.key === null || (event.key.startsWith(cutDraftPrefix) && (event.oldValue === null || event.newValue === null)))
    {
        refreshSavedCharges();
    }
});
let loadingCutDraft = false;
let storedCutDraft;

function saveCutDraft()
{
    if (!charge?.id || loadingCutDraft)
    {
        return;
    }
    const key = cutDraftPrefix + charge.id;
    try
    {
        if (localStorage.getItem(key) !== storedCutDraft)
        {
            throw new Error("Ein anderes Fenster hat diese Charge geändert.");
        }
        const serialized = JSON.stringify({charge, measurements: chargeMeasurements, actualCut: actualCutDraft.read()});
        localStorage.setItem(key, serialized);
        storedCutDraft = serialized;
        localStorage.setItem(lastChargeKey, charge.id);
        unsavedCutDraft = false;
        return true;
    }
    catch (error)
    {
        unsavedCutDraft = true;
        element("cut-status").textContent = "Entwurf nicht gespeichert. " + error.message;
        return false;
    }
}

function activateCharge(loaded, measurements, persist = true, savedSnapshot)
{
    const stemIds = new Set(loaded.stems.map(stem => stem.id));
    if (stemIds.size !== loaded.stems.length)
    {
        throw new Error("Die Schnittcharge enthält doppelte Stamm-IDs. Bitte prüfe die Quelldatei.");
    }
    loadingCutDraft = true;
    unsavedCutDraft = false;
    restoreManualStem();
    charge = loaded;
    document.dispatchEvent(new CustomEvent("saegwerk:charge-loaded", {detail: charge}));
    storedCutDraft = null;
    let previous;
    try
    {
        storedCutDraft = savedSnapshot ?? localStorage.getItem(cutDraftPrefix + loaded.id);
        previous = JSON.parse(storedCutDraft);
    }
    catch (error)
    {
        element("cut-status").textContent = "Gespeicherter Entwurf konnte nicht gelesen werden.";
    }
    const priorIndices = new Map(previous?.charge?.stems?.map((stem, index) => [stem.id, index]));
    const retainedMeasurements = loaded.stems.map(stem =>
    {
        const index = priorIndices.get(stem.id);
        const prior = previous?.charge?.stems[index];
        if (!prior || prior.topDiameterCm !== stem.topDiameterCm ||
            prior.diameterUnderBarkCm !== stem.diameterUnderBarkCm || prior.lengthM !== stem.lengthM)
        {
            return undefined;
        }
        return previous.measurements?.[index];
    });
    loadChargeMeasurements(measurements ?? retainedMeasurements);
    chargeStems.replaceChildren(new Option("Manuelle Eingabe", ""));
    for (const [index, stem] of charge.stems.entries())
    {
        const length = supportedMeasure(stem.lengthM, 0.1, 30, 1000);
        const diameter = supportedMeasure(stem.topDiameterCm, 2, 150, 10);
        const middle = formatMiddleDiameter(stem.diameterUnderBarkCm);
        const details = [length && length + " m", diameter && "ZD " + diameter + " cm",
            middle && "MD " + middle + " cm"].filter(Boolean);
        chargeStems.add(new Option([stemName(stem, index), ...details].join(" · "), String(index)));
    }
    element("charge-selection").hidden = false;
    stemHint.hidden = true;
    const name = typeof charge.name === "string" && charge.name.trim() ? charge.name.trim() + " · " : "";
    chargeStatus.textContent = name + charge.stems.length +
        (charge.stems.length === 1 ? " Stamm geladen." : " Stämme geladen.");
    if (charge.format === "ForstWerk-Planung")
    {
        chargeStatus.textContent += " Fehlende Maße ohne Rinde unter „Stammmaße prüfen und ergänzen“ eintragen. Für eine Schnittmeldung an BelegWerk dessen Schnittcharge laden.";
    }
    chargeStatus.classList.remove("error");
    if (previous?.actualCut)
    {
        const draft = previous.actualCut;
        if (loaded.lanReturnUrl && loaded.lanReturnUrl !== previous.charge.lanReturnUrl)
        {
            draft.lanAddress = loaded.lanReturnUrl;
        }
        if (JSON.stringify(previous.charge.stems) !== JSON.stringify(loaded.stems))
        {
            draft.report = null;
        }
        actualCutDraft.restore(draft);
    }
    loadingCutDraft = false;
    if (persist)
    {
        saveCutDraft();
    }
    refreshSavedCharges();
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
        const data = readJson(await file.text());
        if (request !== chargeRead)
        {
            return;
        }
        let loaded;
        if (data?.format === "ForstWerk-Holzlisten")
        {
            const list = await selectForestList(data);
            if (!list || request !== chargeRead)
            {
                return;
            }
            loaded = forestPlanningCharge(list);
        }
        else
        {
            loaded = validateCharge(data);
        }
        if (unsavedCutDraft && !saveCutDraft())
        {
            throw new Error("Import abgebrochen: Der aktuelle Entwurf konnte nicht gespeichert werden.");
        }
        activateCharge(loaded);
        if (loaded.format === "ForstWerk-Planung")
        {
            chargeStems.value = "0";
            chargeStems.dispatchEvent(new Event("change"));
        }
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

function changedTopDiameters(stemIds)
{
    const selected = new Set(stemIds);
    const changed = charge.stems.flatMap((stem, index) =>
    {
        const raw = chargeMeasurements[index].diameter.trim();
        if (!selected.has(stem.id) || !raw)
        {
            return [];
        }
        const label = "Der Zopfdurchmesser für " + stemName(stem, index);
        const diameter = measure(raw, label, 2, 150, 10) / 10;
        const editedMiddle = Number(chargeMeasurements[index].middle.trim().replace(",", "."));
        const middle = Math.min(editedMiddle > 0 ? editedMiddle : Infinity,
            Number.isFinite(stem.diameterUnderBarkCm) ? stem.diameterUnderBarkCm : Infinity);
        if (diameter > middle + 1e-8)
        {
            throw new Error(label + " darf den Mittendurchmesser ohne Rinde nicht überschreiten.");
        }
        return diameter !== stem.topDiameterCm ? [[stem.id, diameter]] : [];
    });
    return Object.fromEntries(changed);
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
    chargeMeasurements = charge.stems.map((stem, index) =>
    {
        const saved = restored[index];
        const sourceMiddle = formatMiddleDiameter(stem.diameterUnderBarkCm);
        // Ältere Entwürfe ließen Mittendurchmesser mit mehr als einer Nachkommastelle leer.
        const recoverMiddle = saved?.middle === "" && sourceMiddle &&
            !supportedMeasure(stem.diameterUnderBarkCm, 2, 150, 10);
        return {
            diameter: saved?.diameter ?? supportedMeasure(stem.topDiameterCm, 2, 150, 10),
            middle: recoverMiddle ? sourceMiddle : saved?.middle ?? sourceMiddle,
            length: saved?.length ?? supportedMeasure(stem.lengthM, 0.1, 30, 1000)
        };
    });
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
                if (id === "diameter" || id === "middle")
                {
                    document.dispatchEvent(new CustomEvent("saegwerk:diameter-changed",
                        {detail: charge.stems[index].id}));
                }
                saveCutDraft();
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

function showChargePlan(data, requested, options, woodMizer, priorities)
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
            " Stück" + (priorities[index] ? " · Vorrang " + priorities[index] : "") +
            (target > actual ? " · Fehlmenge " + number(target - actual) : "");
        counts.append(item);
    }

    const body = element("charge-results");
    body.replaceChildren();
    for (const [index, plan] of data.plans.entries())
    {
        const row = body.insertRow();
        const assignments = plan.mainCounts.flatMap((count, index) =>
            count ? [number(count) + " × " + dimensions[index]] : []);
        const use = assignments.join("\n") ||
            (plan.boardVolume ? (woodMizer ? "Nur Bretter · parallele Schnitte" : "Nur Bretter") : "Kein Zuschnitt");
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
        const priorities = [];
        const woodMizer = element("charge-method").value === "wood-mizer";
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
            priorities.push(Number(element("charge-priority-" + index).value));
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
        const plan = solveCharge(options, requested, {woodMizer, priorities});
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
        showChargePlan(next.value, requested, options, woodMizer, priorities);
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
    const middleCm = fields.middle.trim().replace(",", ".");
    if (!/^\d+(?:\.\d+)?$/.test(middleCm) || !formatMiddleDiameter(Number(middleCm)))
    {
        throw new Error("Der Mitteldurchmesser muss zwischen 2 und 150 cm liegen.");
    }
    const middle = Number(middleCm) * 10;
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
    if (diameter > middle)
    {
        throw new Error("Der Zopfdurchmesser darf den Mittendurchmesser ohne Rinde nicht überschreiten.");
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
    if (plan.block && element("show-cut-numbers").checked)
    {
        const cutRadius = options.diameter / 2;
        const pixelUnit = Math.min(window.devicePixelRatio || 1, 3) / scale;
        const markers = [];
        function chooseMarker(x, y, index)
        {
            const candidates = [];
            const minimumDistance = 23 * pixelUnit;
            for (let ring = 0; ring <= 8; ring++)
            {
                const distance = ring * 18 * pixelUnit;
                for (let ray = 0; ray < 16; ray++)
                {
                    const angle = (ray + index * 0.381966) * 2 * Math.PI / 16;
                    const candidate = {x: x + Math.cos(angle) * distance,
                        y: y + Math.sin(angle) * distance};
                    if (Math.hypot(candidate.x, candidate.y) > cutRadius - 12 * pixelUnit) continue;
                    const clearance = markers.length ? Math.min(...markers.map((marker) =>
                        Math.hypot(candidate.x - marker.x, candidate.y - marker.y))) : Infinity;
                    if (clearance >= minimumDistance) return candidate;
                    candidates.push({...candidate, clearance: clearance - distance / 100});
                }
            }
            candidates.sort((a, b) => b.clearance - a.clearance);
            return candidates[0] || {x, y};
        }
        for (const [index, cut] of plan.block.cutSequence.entries())
        {
            let x1;
            let y1;
            let x2;
            let y2;
            let labelX;
            let labelY;
            if (cut.axis === "y")
            {
                const half = Math.sqrt(Math.max(0, cutRadius * cutRadius - cut.offset * cut.offset));
                x1 = Math.max(-half, cut.span[0]);
                x2 = Math.min(half, cut.span[1]);
                y1 = y2 = cut.offset;
                labelX = x1 + 13 * pixelUnit;
                labelY = cut.offset;
            }
            else if (cut.axis === "x")
            {
                const half = Math.sqrt(Math.max(0, cutRadius * cutRadius - cut.offset * cut.offset));
                x1 = x2 = cut.offset;
                y1 = Math.max(-half, cut.span[0]);
                y2 = Math.min(half, cut.span[1]);
                labelX = cut.offset;
                labelY = y1 + 13 * pixelUnit;
            }
            else
            {
                const block = plan.block;
                const [firstBoard, lastBoard] = cut.boardRange || [1, 1];
                const top = -block.blockHeight / 2 + (firstBoard - 1) *
                    (block.pieceHeight + options.kerf);
                const bottom = -block.blockHeight / 2 + (lastBoard - 1) *
                    (block.pieceHeight + options.kerf) + block.pieceHeight;
                x1 = x2 = cut.offset;
                y1 = top;
                y2 = bottom;
                labelX = cut.offset;
                labelY = (top + bottom) / 2;
            }
            ctx.beginPath();
            ctx.setLineDash([5 * pixelUnit, 3 * pixelUnit]);
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);
            ctx.lineWidth = 1.5 * pixelUnit;
            ctx.strokeStyle = "#b03b2e";
            ctx.stroke();
            ctx.setLineDash([]);
            markers.push({number: index + 1, ...chooseMarker(labelX, labelY, index)});
        }
        for (const marker of markers)
        {
            ctx.beginPath();
            ctx.arc(marker.x, marker.y, 10 * pixelUnit, 0, 2 * Math.PI);
            ctx.fillStyle = "#fffdf5";
            ctx.fill();
            ctx.lineWidth = 1.5 * pixelUnit;
            ctx.strokeStyle = "#9c2f24";
            ctx.stroke();
            ctx.fillStyle = "#78251e";
            ctx.font = "700 " + 10 * pixelUnit + "px system-ui";
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText(String(marker.number), marker.x, marker.y);
        }
    }
}

function display(plan, options)
{
    element("result").hidden = false;
    element("cut-number-control").hidden = !plan.block;
    const blockMethod = element("block-method");
    const blockSteps = element("block-steps");
    const blockFinishing = element("block-finishing");
    element("block-description").hidden = !plan.block;
    if (plan.block)
    {
        blockMethod.textContent = "Vier Flächen nacheinander bearbeiten: oben, rechts, unten, links. " +
            "Auf Fläche 1 und 2 je höchstens eine Seitenbohle lösen, auf Fläche 3 und 4 je bis zu zwei. " +
            "Anschließend den Hauptproduktblock in Bohlen sägen und diese um 90° gedreht auftrennen. " +
            "Hauptproduktblock: " + plan.block.blockWidth + " × " + plan.block.blockHeight +
            " mm. Stücke aus Seitenware: " + plan.block.sideCount + ".";
        blockSteps.replaceChildren(...plan.block.cutSequence.map((cut) =>
        {
            const item = document.createElement("li");
            const offset = cut.axis === "Bohlenbreite" ?
                "Bohlenbreite, " + number(cut.offset, 1) + " mm ab Blockmitte" :
                cut.axis + " = " + number(cut.offset, 1) + " mm ab Stammmitte";
            const turn = cut.quarterTurn ? "Stamm um 90° drehen. " :
                cut.turnBoards ? "Hauptproduktbohlen um 90° drehen. " :
                cut.alignCore ? "Block zum Bohlensägen ausrichten. " : "";
            const opening = cut.openingMeasures;
            const measures = opening ? " Schnittbreite: " + number(opening.widthMm, 1) +
                " mm · Segmenthöhe: " + number(opening.segmentHeightMm, 1) + " mm." : "";
            item.textContent = turn + cut.face + " — " + cut.operation + " bei " + offset +
                (cut.detail ? ". Schnittmaß: " + cut.detail : ".") + measures;
            return item;
        }));
        blockFinishing.textContent = "Nachbearbeitung, nicht nummeriert: Seitenware auf die endgültigen Breiten und Stärken auftrennen.";
    }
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
    element("cut-view").closest("label").hidden = Boolean(plan.block);
    const woodMizer = element("cut-view").value === "wood-mizer";
    element("row-reference").textContent = plan.block
        ? "Positionen ab Stammmitte. Die nummerierten Sägeschnitte stehen in der Schnittbeschreibung."
        : woodMizer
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
            const boardWidth = piece.boardWidth ?? piece.width;
            const width = product.flexible ? Math.floor(boardWidth * options.remaining / 1000) : finished.width;
            const dimensions = width + " × " + finished.height;
            const cutDimensions = (product.flexible ? boardWidth : product.width) + " × " + product.height;
            const key = label + " " + dimensions + " " + cutDimensions;
            const group = grouped.get(key) || {label, dimensions, cutDimensions, count: 0, index: piece.index, width};
            group.count++;
            grouped.set(key, group);
            descriptions.push(label + ", " + piece.width + " × " + piece.height + " mm ab " + number(piece.x, 1) + " mm" + (plan.block ? " / y " + number(piece.y, 1) + " mm" : ""));
        }
        const {y, height} = row[0];
        const top = woodMizer ? options.diameter / 2 - y : y;
        const bottom = woodMizer ? top - height : y + height;
        const item = document.createElement("li");
        item.textContent = plan.block ? descriptions.join(" · ") :
            number(top, 1) + " bis " + number(bottom, 1) + " mm Höhe · " + descriptions.join(" · ");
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
        const plan = options.priority === "block" ? solveBlockCuts(options) : solveCuts(options);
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
    const priority = element("priority").value;
    element("priority-hint").textContent = priority === "block"
        ? "Vier Flächen mit drei 90°-Drehungen. Bei gleicher Anzahl Hauptprodukte entscheidet die Ausbeute der Seitenware."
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
        if (id === "diameter" || id === "middle")
        {
            document.dispatchEvent(new CustomEvent("saegwerk:diameter-changed",
                {detail: charge.stems[index].id}));
        }
        saveCutDraft();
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
if (!element("priority").value)
{
    element("priority").selectedIndex = 0;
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
const cutNumberToggle = element("show-cut-numbers");
try
{
    cutNumberToggle.checked = localStorage.getItem("saegwerk.showCutNumbers.v1") !== "false";
}
catch
{
    // Keep cut numbers visible if the preference cannot be stored.
}
cutNumberToggle.addEventListener("change", () =>
{
    try
    {
        localStorage.setItem("saegwerk.showCutNumbers.v1", String(cutNumberToggle.checked));
    }
    catch
    {
        // The preference only controls the drawing.
    }
    if (lastPlan)
    {
        drawPlan(lastPlan.plan, lastPlan.options);
    }
});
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
            let saved = null;
            try
            {
                if (draft.charge.id)
                {
                    saved = localStorage.getItem(cutDraftPrefix + draft.charge.id);
                }
            }
            catch (error)
            {
                chargeStatus.textContent = "Der neuere Chargenstand konnte nicht geprüft werden.";
                return;
            }
            if (saved !== (draft.savedCutDraft ?? null))
            {
                const latest = JSON.parse(saved);
                if (latest?.charge)
                {
                    activateCharge(latest.charge, undefined, false);
                }
                chargeStatus.textContent = "Die Charge wurde seit der Updatesicherung anderweitig geändert.";
                return;
            }
            activateCharge(draft.charge, draft.measurements, false);
            chargeStems.value = draft.stem;
            chargeStems.dispatchEvent(new Event("change"));
            actualCutDraft.restore(draft.actualCut);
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
        stem: chargeStems.value,
        actualCut: actualCutDraft.read(),
        savedCutDraft: charge?.id ? storedCutDraft : null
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
    const installButton = element("apply-update");
    const status = element("update-status");
    const current = Number(document.querySelector('meta[name="saegwerk-release"]').content);
    const currentVersion = element("app-version").textContent;
    button.hidden = false;

    registration.then((reg) =>
    {
        async function showAvailableUpdate()
        {
            const worker = reg.waiting || reg.active;
            const release = worker && await workerMessage(worker, {type: "SÄGWERK_VERSION"}).catch(() => 0);
            if (worker === (reg.waiting || reg.active))
            {
                installButton.hidden = !Number.isSafeInteger(release) || release <= current;
            }
        }

        function watchInstallation()
        {
            if (reg.installing)
            {
                installed(reg.installing).then(showAvailableUpdate).catch(() => {});
            }
        }

        function checkForUpdate()
        {
            if (document.visibilityState === "visible" && navigator.onLine)
            {
                reg.update().catch(() => {});
            }
        }

        reg.addEventListener("updatefound", watchInstallation);
        browserWorker.addEventListener("controllerchange", showAvailableUpdate);
        document.addEventListener("visibilitychange", checkForUpdate);
        window.addEventListener("online", checkForUpdate);
        watchInstallation();
        showAvailableUpdate();
        checkForUpdate();
    }).catch(() => {});

    async function applyAvailableUpdate(event)
    {
        button.disabled = true;
        installButton.disabled = true;
        const checkServer = event.currentTarget === button;
        status.textContent = checkServer ? "Suche nach einer neuen Version …" : "Update wird übernommen …";
        try
        {
            const reg = await registration;
            let latest;
            if (checkServer)
            {
                const address = new URL("index.html", reg.scope);
                address.searchParams.set("update-check", Date.now());
                const response = await fetch(address, {cache: "no-store"});
                if (!response.ok)
                {
                    throw new Error("Der veröffentlichte Stand ist gerade nicht erreichbar.");
                }
                const html = new DOMParser().parseFromString(await response.text(), "text/html");
                latest = Number(html.querySelector('meta[name="saegwerk-release"]')?.content);
                if (!Number.isSafeInteger(latest) || latest < current)
                {
                    throw new Error("Der Server liefert einen älteren Stand. Die aktuelle Version bleibt geöffnet.");
                }
                if (latest === current)
                {
                    status.textContent = "Version " + currentVersion + " ist aktuell.";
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
            }
            const candidate = reg.waiting || reg.active;
            const release = candidate && await workerMessage(candidate, {type: "SÄGWERK_VERSION"});
            if (!Number.isSafeInteger(release) || release <= current || (checkServer && release !== latest))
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
            status.textContent = "Die neue Version wird geöffnet …";
            applyUpdate = true;
            if (candidate === browserWorker.controller)
            {
                location.reload();
                return;
            }
            candidate.postMessage({type: "SÄGWERK_ACTIVATE", release});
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
            installButton.disabled = false;
        }
    }

    button.addEventListener("click", applyAvailableUpdate);
    installButton.addEventListener("click", applyAvailableUpdate);
}
try
{
    const id = localStorage.getItem(lastChargeKey);
    const previous = id && JSON.parse(localStorage.getItem(cutDraftPrefix + id));
    if (previous?.charge)
    {
        activateCharge(previous.charge, undefined, false);
    }
}
catch (error)
{
    loadingCutDraft = false;
    chargeStatus.textContent = "Der letzte Chargenentwurf konnte nicht geladen werden.";
}
function loadLanCharge()
{
    const fragment = new URLSearchParams(location.hash.slice(1)).get("schnittcharge");
    if (fragment === null)
        return;

    history.replaceState(history.state, "", location.pathname + location.search);
    try
    {
        if (!/^[A-Za-z0-9_-]{1,24000}$/.test(fragment))
            throw new Error("Die WLAN-Übergabe ist ungültig. Lade die Charge als JSON herunter.");
        const binary = atob(fragment.replaceAll("-", "+").replaceAll("_", "/"));
        const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
        const loaded = validateCharge(readJson(new TextDecoder("utf-8", {fatal: true}).decode(bytes)));
        ++chargeRead;
        activateCharge(loaded);
        chargeStems.focus();
    }
    catch (error)
    {
        chargeStatus.textContent = error.message;
        chargeStatus.classList.add("error");
    }
}

refreshSavedCharges();
readUpdateDraft();
loadLanCharge();
window.addEventListener("hashchange", loadLanCharge);
initUpdates();

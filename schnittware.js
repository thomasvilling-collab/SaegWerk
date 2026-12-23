// saegwerk-release: 26
"use strict";

const actualCutDraft = (() => {
    const get = id => document.getElementById(id);
    const form = get("actual-cut-form");
    const rows = get("actual-cut-rows");
    const stems = get("cut-stems");
    const status = get("cut-status");
    const lanAddress = get("cut-lan-address");
    const lanOptions = get("cut-lan-options");
    const fields = ["pieces", "thicknessMm", "widthMm", "lengthMm"];
    let batch;
    let report;

    const readRows = () => Array.from(rows.children, row =>
        Object.fromEntries(fields.map(field => [field, Number(row.querySelector(`[name="${field}"]`).value)])));

    function parseLanReturnUrl(value)
    {
        if (typeof value !== "string" || !value.trim())
        {
            return null;
        }
        let address;
        try
        {
            address = new URL(value.trim());
        }
        catch
        {
            return null;
        }
        const octets = address.hostname.split(".").map(Number);
        const privateAddress = octets.length === 4 && (octets[0] === 10 ||
            (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
            (octets[0] === 192 && octets[1] === 168));
        if (address.protocol !== "http:" || !privateAddress || address.username || address.password ||
            !address.port || address.port === "0" || address.hash ||
            !["/schnittcharge", "/schnittware"].includes(address.pathname) ||
            Array.from(address.searchParams).length !== 1 || !/^[0-9a-f]{16}$/.test(address.searchParams.get("code") || ""))
        {
            return null;
        }
        address.pathname = "/schnittware";
        return address;
    }

    function updateLanTarget()
    {
        const address = parseLanReturnUrl(lanAddress.value);
        get("cut-lan-target").textContent = address
            ? "WLAN-Ziel für diese Schnittmeldung: " + address.host
            : "Für die WLAN-Rückmeldung wird die Adresse des geöffneten BelegWerk-Dialogs benötigt.";
    }

    lanAddress.addEventListener("input", () =>
    {
        updateLanTarget();
        saveCutDraft();
    });

    function changed()
    {
        report = null;
        get("cut-transfer").hidden = true;
        const volume = readRows().reduce((total, row) =>
            total + row.pieces * row.thicknessMm * row.widthMm * row.lengthMm / 1e9, 0);
        get("actual-cut-volume").textContent = `Ist-Volumen: ${volume.toLocaleString("de-DE", {maximumFractionDigits: 4})} m³`;
        saveCutDraft();
    }
    function addRow(values)
    {
        const row = get("actual-cut-template").content.firstElementChild.cloneNode(true);
        if (values)
        {
            for (const field of fields)
            {
                row.querySelector(`[name="${field}"]`).value = values[field];
            }
        }
        row.querySelector("[data-remove]").onclick = () => { row.remove(); changed(); };
        rows.append(row);
        if (!values)
        {
            changed();
        }
    }
    document.addEventListener("saegwerk:charge-loaded", ({detail}) =>
    {
        batch = detail.format !== "ForstWerk-Planung" && typeof detail.id === "string" && detail.id.trim() ? detail : null;
        const returnUrl = parseLanReturnUrl(batch?.lanReturnUrl);
        lanAddress.value = returnUrl?.href ?? "";
        lanOptions.open = !returnUrl;
        updateLanTarget();
        get("actual-cut-section").hidden = !batch;
        stems.replaceChildren(stems.querySelector("legend"));
        rows.replaceChildren();
        stems.hidden = !batch;
        form.hidden = !batch;
        changed();
        if (!batch)
        {
            return;
        }
        for (const [index, stem] of batch.stems.entries())
        {
            const label = document.createElement("label");
            const check = document.createElement("input");
            check.type = "checkbox";
            check.value = stem.id;
            const name = typeof stem.label === "string" && stem.label.trim()
                ? stem.label : "Stamm " + (stem.number || index + 1);
            label.append(check, document.createTextNode(name));
            stems.append(label);
        }
        addRow();
        status.textContent = "Wähle die tatsächlich eingeschnittenen Stämme.";
    });
    get("add-actual-cut").onclick = () => addRow();
    form.oninput = stems.onchange = changed;
    document.addEventListener("saegwerk:diameter-changed", ({detail: stemId}) =>
    {
        if (report?.stemIds.includes(stemId))
        {
            status.textContent = "Stammdurchmesser geändert. Bitte bestätige die Schnittware erneut.";
            changed();
        }
    });
    form.onsubmit = event => {
        event.preventDefault();
        const stemIds = Array.from(stems.querySelectorAll("input:checked"), input => input.value);
        const products = readRows();
        if (!batch || !stemIds.length || !products.length)
        {
            status.textContent = "Wähle Stämme und erfasse mindestens eine tatsächliche Maßgruppe.";
            return;
        }
        if (!report)
        {
            let topDiameters;
            try
            {
                topDiameters = changedTopDiameters(stemIds);
            }
            catch (error)
            {
                status.textContent = error.message;
                return;
            }
            const bytes = crypto.getRandomValues(new Uint8Array(16));
            const id = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
            report = {format: "SägWerk-Schnittware", version: 1, id, batchId: batch.id, stemIds, products};
            if (Object.keys(topDiameters).length)
                report.topDiametersCm = topDiameters;
        }
        get("cut-transfer").hidden = false;
        status.textContent = "Ist-Ergebnis bestätigt. Du kannst es sichern oder an BelegWerk senden.";
        saveCutDraft();
    };
    get("cut-download").onclick = () => {
        if (!report)
            return;
        const href = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], {type: "application/json"}));
        const link = document.createElement("a");
        link.href = href;
        link.download = `Schnittware-${report.id}.json`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(href), 1000);
    };
    get("cut-send").onclick = () => {
        try
        {
            if (!report)
            {
                return;
            }
            const address = parseLanReturnUrl(lanAddress.value);
            if (!address)
            {
                lanOptions.open = true;
                lanAddress.focus();
                throw new Error("Bitte die WLAN-Adresse aus dem BelegWerk-Dialog eintragen.");
            }
            const reportJson = JSON.stringify(report);
            if (parseLanReturnUrl(batch.lanReturnUrl))
            {
                address.hash = new URLSearchParams({meldung: reportJson}).toString();
                const link = document.createElement("a");
                link.href = address.href;
                link.target = "_blank";
                link.rel = "noopener noreferrer";
                document.body.append(link);
                link.click();
                link.remove();
            }
            else
            {
                const post = document.createElement("form");
                post.method = "POST";
                post.action = address.href;
                post.target = "_blank";
                post.rel = "noopener noreferrer";
                const payload = document.createElement("input");
                payload.type = "hidden";
                payload.name = "payload";
                payload.value = reportJson;
                post.append(payload);
                document.body.append(post);
                post.submit();
                post.remove();
            }
            status.textContent = "Das Empfangsfenster zeigt, ob BelegWerk die Schnittware gespeichert hat.";
        }
        catch (error)
        {
            status.textContent = error.message;
        }
    };

    return {
        read()
        {
            if (!batch)
            {
                return null;
            }
            return {
                batchId: batch.id,
                selected: Array.from(stems.querySelectorAll("input:checked"), input => input.value),
                rows: Array.from(rows.children, row => Object.fromEntries(
                    fields.map(field => [field, row.querySelector(`[name="${field}"]`).value]))),
                lanAddress: lanAddress.value,
                status: status.textContent,
                report
            };
        },
        restore(draft)
        {
            if (!batch || draft?.batchId !== batch.id)
            {
                return;
            }
            rows.replaceChildren();
            for (const values of draft.rows)
            {
                addRow(values);
            }
            changed();
            const selected = new Set(draft.selected);
            for (const input of stems.querySelectorAll("input"))
            {
                input.checked = selected.has(input.value);
            }
            status.textContent = draft.status;
            lanAddress.value = draft.lanAddress ?? lanAddress.value;
            lanOptions.open = !parseLanReturnUrl(lanAddress.value);
            updateLanTarget();
            report = draft.report;
            if (report)
            {
                try
                {
                    changedTopDiameters(report.stemIds);
                }
                catch (error)
                {
                    report = null;
                    status.textContent = error.message;
                }
            }
            get("cut-transfer").hidden = !report;
            saveCutDraft();
        }
    };
})();

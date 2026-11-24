// @ts-check

import { deviceTableColumns, filterRows } from "./model.js";

/** @typedef {(key: string, params?: Record<string, unknown>) => string} Translate */

/**
 * A device's info as a key/value list instead of raw JSON.
 * @param {HTMLElement} container a `<dl>`
 * @param {{key: string, value: string}[]} rows
 * @param {string} emptyText
 */
export function renderKeyValueList(container, rows, emptyText) {
  const doc = container.ownerDocument;
  container.replaceChildren();
  if (!rows.length) {
    const empty = doc.createElement("p");
    empty.className = "hint";
    empty.textContent = emptyText;
    container.append(empty);
    return;
  }
  for (const row of rows) {
    const key = doc.createElement("dt");
    key.textContent = row.key;
    const value = doc.createElement("dd");
    value.textContent = row.value;
    container.append(key, value);
  }
}

/**
 * @param {HTMLElement} container
 * @param {any[]} rows
 * @param {string[]} preferredColumns
 * @param {Translate} t
 * @param {boolean} [filtered] rows are what a filter left: say so when none are
 */
export function renderDeviceTable(container, rows, preferredColumns, t, filtered = false) {
  const doc = container.ownerDocument;
  container.replaceChildren();
  if (!rows.length) {
    container.append(Object.assign(doc.createElement("div"), {
      className: "empty", textContent: t(filtered ? "devices.filterEmpty" : "devices.noDataYet"),
    }));
    return;
  }
  const columns = deviceTableColumns(rows, preferredColumns);
  const table = doc.createElement("table");
  table.className = "device-data-table";
  const head = doc.createElement("thead");
  const headRow = doc.createElement("tr");
  columns.forEach((column) => {
    const cell = doc.createElement("th");
    cell.textContent = column;
    headRow.append(cell);
  });
  head.append(headRow);
  const body = doc.createElement("tbody");
  rows.forEach((row) => {
    const line = doc.createElement("tr");
    columns.forEach((column) => {
      const cell = doc.createElement("td");
      const value = row[column];
      cell.textContent = typeof value === "object" ? JSON.stringify(value) : String(value ?? "");
      line.append(cell);
    });
    body.append(line);
  });
  table.append(head, body);
  container.append(table);
}

/**
 * The entity and state tables of the selected device, through the filter.
 * @param {Document} doc
 * @param {{deviceEntities?: any[], deviceStates?: any[]}} state
 * @param {Translate} t
 */
export function renderDeviceTables(doc, state, t) {
  const filter = /** @type {HTMLInputElement | null} */ (doc.querySelector("#device-filter"));
  const query = filter?.value || "";
  const entities = /** @type {HTMLElement} */ (doc.querySelector("#device-entities"));
  const states = /** @type {HTMLElement} */ (doc.querySelector("#device-states"));
  renderDeviceTable(entities, filterRows(state.deviceEntities || [], query), ["type", "name", "object_id", "key"], t, Boolean(query));
  renderDeviceTable(states, filterRows(state.deviceStates || [], query), ["type", "key", "available", "state"], t, Boolean(query));
}

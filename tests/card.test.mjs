import assert from "node:assert/strict";
import test from "node:test";
import { fakeHass, loadCard } from "./harness.mjs";

const card = loadCard(new URL("../sentinel-overview-card.js", import.meta.url).pathname);
const matchesFilter = card.evaluate("matchesFilter");

test("registers only the Sentinel element names", () => {
  for (const tag of ["sentinel-overview-card", "sentinel-overview-card-editor"]) {
    assert.ok(card.defined.has(tag), tag);
  }
  assert.ok(!card.defined.has("k93-ans-overview-card"));
  assert.equal(card.context.window.customCards[0].type, "sentinel-overview-card");
});

test("filters by channel and per-channel labels", () => {
  const record = { channel: "security", channels: ["security"], labels: ["front_door"], importance: "normal" };
  const other = { ...record, labels: ["garage"] };
  const filter = { channels: ["security"], mode: "include", channelLabels: { security: ["front_door"] } };
  assert.ok(matchesFilter(record, filter));
  assert.ok(!matchesFilter(other, filter));
  assert.ok(matchesFilter(other, { channels: ["security"], mode: "include" }));
  assert.ok(!matchesFilter(record, { channels: ["security"], mode: "exclude" }));
  assert.ok(!matchesFilter({ ...record, show_in_history: false }, {}));
  assert.ok(!matchesFilter(record, { minImportance: "high" }));
});

test("falls back to the legacy k93_ans websocket prefix", async () => {
  card.evaluate("wsPrefix = null");
  const api = new (card.evaluate("SentinelApi"))();
  api.hass = fakeHass((msg) => {
    if (msg.type.startsWith("sentinel/")) throw { code: "unknown_command" };
    return { notifications: [] };
  });
  await api.call("list", { limit: 1 });
  assert.deepEqual(api.hass.calls, ["sentinel/list", "k93_ans/list"]);
  assert.ok(api.legacy);
  await api.call("list");
  assert.equal(api.hass.calls.at(-1), "k93_ans/list");
});

test("retries the subscription until Sentinel is available, then loads", async () => {
  card.evaluate("wsPrefix = null");
  const el = new (card.defined.get("sentinel-overview-card"))();
  let available = false;
  let loads = 0;
  el._config = {};
  el._render = () => {};
  el._fetchList = async () => { loads += 1; };
  const hass = fakeHass(() => ({}));
  hass.connection.subscribeMessage = async () => {
    if (!available) throw { code: "unknown_command" };
    return () => {};
  };
  el.hass = hass;
  await new Promise(setImmediate);
  assert.equal(loads, 0);
  assert.equal(card.timers.length, 1);
  available = true;
  await card.timers.pop().fn();
  assert.equal(loads, 1);
  assert.equal(typeof el._unsubscribe, "function");
});

test("drops a subscription that completes after the card was removed", async () => {
  const el = new (card.defined.get("sentinel-overview-card"))();
  let release;
  let unsubscribed = 0;
  el._config = {};
  el._render = () => {};
  el._fetchList = async () => {};
  const hass = fakeHass(() => ({}));
  hass.connection.subscribeMessage = () => new Promise((resolve) => { release = () => resolve(() => { unsubscribed += 1; }); });
  el.hass = hass;
  await new Promise(setImmediate);
  el.disconnectedCallback();
  release();
  await new Promise(setImmediate);
  assert.equal(unsubscribed, 1);
  assert.equal(el._unsubscribe, null);
});

function chipCard(config, selected = {}) {
  const el = new (card.defined.get("sentinel-overview-card"))();
  el._config = { language: "en", ...config };
  el._sentinelConfig = {
    channels: [{ key: "security", name: "Security", labels: [{ key: "front_door", name: "Front door" }] }],
  };
  for (const [group, keys] of Object.entries(selected)) keys.forEach((key) => el._chipFilter[group].add(key));
  return el;
}

const ALL_CHIPS = { show_channel_chips: true, show_label_chips: true, show_source_chips: true };
const RECORDS = [
  { id: "1", channel: "security", labels: ["front_door"], source: "Alarm" },
  { id: "2", channel: "security", labels: [], source: "alarm " },
  { id: "3", channel: "info", labels: [], source: "scheduled:Medicine" },
  { id: "4", channel: "info", labels: [], source: null },
];
const ids = (records) => [...records].map((r) => r.id).join("");
const groupLabels = (el, id) =>
  [...el._groupChips(card.evaluate("CHIP_GROUPS").find((g) => g.id === id), RECORDS)].map((c) => c.label).join("|");

test("chip selections match any within a group and all groups combined", () => {
  assert.equal(ids(chipCard(ALL_CHIPS)._applyChipFilter(RECORDS)), "1234");
  assert.equal(ids(chipCard(ALL_CHIPS, { channel: ["security", "info"] })._applyChipFilter(RECORDS)), "1234");
  assert.equal(ids(chipCard(ALL_CHIPS, { source: ["alarm"] })._applyChipFilter(RECORDS)), "12");
  assert.equal(ids(chipCard(ALL_CHIPS, { source: ["alarm"], label: ["front_door"] })._applyChipFilter(RECORDS)), "1");
});

test("a selection is ignored when its chips are turned off", () => {
  assert.equal(ids(chipCard({ show_channel_chips: true }, { source: ["alarm"] })._applyChipFilter(RECORDS)), "1234");
});

test("chips list readable names, narrowed by the other groups", () => {
  assert.equal(groupLabels(chipCard(ALL_CHIPS), "channel"), "info|Security");
  assert.equal(groupLabels(chipCard(ALL_CHIPS), "source"), "Alarm|Scheduled: Medicine");
  assert.equal(groupLabels(chipCard(ALL_CHIPS, { channel: ["info"] }), "label"), "");
  assert.equal(groupLabels(chipCard(ALL_CHIPS, { channel: ["info"], label: ["front_door"] }), "label"), "Front door");
});

test("only enabled chip groups are rendered, with escaped values", () => {
  const html = chipCard({ show_source_chips: true })._renderChips([{ channel: "info", source: '<b>"x"' }]);
  assert.equal(html.match(/data-chip-group/g).length, 1);
  assert.ok(!html.includes("<b>"));
  assert.equal(chipCard({})._renderChips(RECORDS), "");
});

test("show_filter_bar maps to channel and label chips", () => {
  const migrate = card.evaluate("migrateConfig");
  assert.deepEqual({ ...migrate({ show_filter_bar: true }) }, { show_channel_chips: true, show_label_chips: true });
  assert.deepEqual({ ...migrate({ show_filter_bar: false, title: "x" }) }, { title: "x" });
  assert.equal(migrate({ show_filter_bar: true, show_label_chips: false }).show_label_chips, false);
});

function listCard(respond) {
  card.evaluate("wsPrefix = 'sentinel'");
  const el = new (card.defined.get("sentinel-overview-card"))();
  el._config = { language: "en" };
  el._render = el._scheduleRender = () => {};
  el._api.hass = fakeHass(respond);
  return el;
}

test("search matches every word in text, channel and label names", () => {
  const el = chipCard({ show_search: true });
  const records = [
    { id: "1", title: "Door", message: "Opened", channel: "security", labels: ["front_door"] },
    { id: "2", title: "Washer", message: "Done", channel: "info", labels: [], source: "Laundry" },
  ];
  const search = (text) => {
    el._search = text;
    return ids(el._applySearch(records));
  };
  assert.equal(search(""), "12");
  assert.equal(search("front opened"), "1");
  assert.equal(search("laundry"), "2");
  assert.equal(search("washer opened"), "");
  assert.ok(el._isFiltered());
  el._config.show_search = false;
  assert.equal(search("washer opened"), "12", "ignored when the field is turned off");
});

test("an update of an older record keeps the list in order", () => {
  const el = listCard(() => ({}));
  el._merge([{ id: "new", created: "2026-03-01" }, { id: "old", created: "2026-01-01" }]);
  el._historyCursor = "2026-01-01";
  el._onUpdate({ id: "old", created: "2026-01-01", acknowledged: true });
  el._onUpdate({ id: "not loaded", created: "2025-01-01", acknowledged: true });
  assert.deepEqual([...el._notifications].map((n) => n.id), ["new", "old"]);
  el._onUpdate({ id: "pending", created: "2025-01-01", requires_ack: true, acknowledged: false });
  assert.equal(el._notifications.at(-1).id, "pending");
});

test("changes that arrive while the list is loading are kept", async () => {
  let release;
  const el = listCard((msg) => {
    if (msg.type.endsWith("config")) return new Promise((resolve) => { release = () => resolve({ channels: [] }); });
    return { notifications: msg.outstanding_only ? [] : [{ id: "a", created: "1" }, { id: "gone", created: "0" }] };
  });
  const loading = el._fetchList();
  await new Promise(setImmediate);
  el._onUpdate({ id: "b", created: "2" });
  el._onDelete(["gone"]);
  release();
  await loading;
  assert.equal(ids(el._notifications), "ba");
});

test("loading is retried after an error", async () => {
  let fail = true;
  const el = listCard((msg) => {
    if (fail) throw { code: "not_loaded" };
    return msg.type.endsWith("config") ? { channels: [] } : { notifications: [{ id: "a", created: "1" }] };
  });
  card.timers.length = 0;
  await el._fetchList();
  assert.equal(card.timers.length, 1);
  fail = false;
  await card.timers.pop().fn();
  assert.equal(ids(el._notifications), "a");
});

test("snooze is offered only for unacknowledged notifications when turned on", () => {
  const el = chipCard({ show_snooze_button: true, show_acknowledged_by: true });
  const pending = { id: "1", title: "T", message: "M", channel: "info", requires_ack: true, acknowledged: false };
  assert.match(el._renderItem(pending, "en"), /data-snooze-id="1"/);
  const snoozed = el._renderItem({ ...pending, snoozed_until: "2026-01-01T10:00:00+00:00" }, "en");
  assert.doesNotMatch(snoozed, /data-snooze-id/);
  assert.match(snoozed, /Snoozed until/);
  assert.match(el._renderItem({ ...pending, acknowledged: true, acknowledged_by: "<Kari>" }, "en"), /Acknowledged by &lt;Kari&gt;/);
  assert.doesNotMatch(chipCard({})._renderItem({ ...pending, acknowledged_by: "Kari" }, "en"), /data-snooze-id|Kari/);
});

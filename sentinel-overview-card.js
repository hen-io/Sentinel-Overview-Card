
const CARD_VERSION = "0.2.5";
const CARD_TAG = "sentinel-overview-card";
const IMPORTANCE_LEVELS = ["low", "normal", "high", "critical"];

function fireDomEvent(node, type, detail) {
  const event = new CustomEvent(type, { bubbles: true, cancelable: false, composed: true, detail });
  node.dispatchEvent(event);
  return event;
}

function handleTapAction(node, hass, actionConfig) {
  const config = actionConfig || { action: "none" };
  switch (config.action) {
    case "navigate":
      if (config.navigation_path) {
        if (config.navigation_replace) {
          history.replaceState(null, "", config.navigation_path);
        } else {
          history.pushState(null, "", config.navigation_path);
        }
        fireDomEvent(window, "location-changed", { replace: Boolean(config.navigation_replace) });
      }
      break;
    case "url":
      if (config.url_path) {
        window.open(config.url_path, config.new_tab === false ? "_self" : "_blank");
      }
      break;
    case "more-info":
      if (config.entity) {
        fireDomEvent(node, "hass-more-info", { entityId: config.entity });
      }
      break;
    case "toggle":
      if (config.entity && hass) {
        hass.callService("homeassistant", "toggle", {}, { entity_id: config.entity });
      }
      break;
    case "call-service":
    case "perform-action": {
      const serviceStr = config.perform_action || config.service;
      if (serviceStr && hass) {
        const [domain, service] = serviceStr.split(".");
        hass.callService(domain, service, config.data || config.service_data || {}, config.target);
      }
      break;
    }
    default:
      break;
  }
}

const BUILTIN_CHANNEL_KEYS = ["info", "alert", "event", "reminder", "security", "system", "chat"];

const LOCALE_TAG = { en: "en", no: "nb-NO" };

const STRINGS = {
  en: {
    unacknowledged: "Unacknowledged",
    history: "History",
    nothing: "Nothing to show",
    acknowledge: "Acknowledge",
    delete: "Delete",
    clear_history: "Clear",
    acknowledge_all: "Acknowledge all",
    channels: "Channels",
    labels: "Labels",
    sources: "Sources",
    snooze: "Snooze",
    snoozed_until: "Snoozed until",
    acknowledged_by: "Acknowledged by",
    search: "Search notifications",
    clear_search: "Clear search",
    scheduled: "Scheduled",
    calendar: "Calendar",
    confirm_clear_history: "Clear all history? This can't be undone.",
    today: "Today",
    yesterday: "Yesterday",
    importance: { low: "Low", normal: "Normal", high: "High", critical: "Critical" },
  },
  no: {
    unacknowledged: "Ikke bekreftet",
    history: "Historikk",
    nothing: "Ingenting å vise",
    acknowledge: "Bekreft",
    delete: "Slett",
    clear_history: "Tøm",
    acknowledge_all: "Bekreft alle",
    channels: "Kanaler",
    labels: "Etiketter",
    sources: "Kilder",
    snooze: "Utsett",
    snoozed_until: "Utsatt til",
    acknowledged_by: "Bekreftet av",
    search: "Søk i varsler",
    clear_search: "Tøm søket",
    scheduled: "Planlagt",
    calendar: "Kalender",
    confirm_clear_history: "Tøm all historikk? Dette kan ikke angres.",
    today: "I dag",
    yesterday: "I går",
    importance: { low: "Lav", normal: "Normal", high: "Høy", critical: "Kritisk" },
  },
};

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

function importanceRank(level) {
  const idx = IMPORTANCE_LEVELS.indexOf(level);
  return idx === -1 ? IMPORTANCE_LEVELS.indexOf("normal") : idx;
}

const CHANNEL_IMPORTANCE_PREFIX = "history_channel_importance__";
const CHANNEL_LABELS_PREFIX = "history_channel_labels__";

function prefixedConfigMap(cfg, prefix) {
  const map = {};
  for (const [key, value] of Object.entries(cfg || {})) {
    if (key.startsWith(prefix) && value && (!Array.isArray(value) || value.length)) {
      map[key.slice(prefix.length).toLowerCase()] = value;
    }
  }
  return map;
}

function lower(value) {
  return String(value ?? "").toLowerCase();
}

function recordChannelKeys(record) {
  const channels = Array.isArray(record.channels) && record.channels.length ? record.channels : [record.channel];
  return channels.map(lower);
}

function recordLabelKeys(record) {
  return (Array.isArray(record.labels) ? record.labels : []).map(lower);
}

function recordSourceKeys(record) {
  const source = lower(record.source).trim();
  return source ? [source] : [];
}

const CHIP_GROUPS = [
  { id: "channel", option: "show_channel_chips", title: "channels", icon: "mdi:tune-variant", keys: recordChannelKeys },
  { id: "label", option: "show_label_chips", title: "labels", icon: "mdi:label-outline", keys: recordLabelKeys },
  { id: "source", option: "show_source_chips", title: "sources", icon: "mdi:import", keys: recordSourceKeys },
];

function recordSearchText(record, config) {
  const labels = recordLabelKeys(record).map((key) => labelName(config, key));
  return lower([record.title, record.message, record.source, ...recordChannelKeys(record), ...labels].join("\n"));
}

function migrateConfig(config) {
  if (!config || !("show_filter_bar" in config)) return config;
  const { show_filter_bar: enabled, ...rest } = config;
  return enabled ? { show_channel_chips: true, show_label_chips: true, ...rest } : rest;
}

function matchesFilter(record, filter) {
  if (record.show_in_history === false) return false;
  const selected = (filter.channels || []).map(lower);
  const recordChannels = recordChannelKeys(record);
  const inList = selected.some((c) => recordChannels.includes(c));
  if (filter.mode === "exclude" ? inList : selected.length && !inList) return false;

  const rank = importanceRank(record.importance);
  if (filter.mode !== "exclude" && selected.length) {
    const labels = recordLabelKeys(record);
    return recordChannels
      .filter((c) => selected.includes(c))
      .some((c) => {
        const threshold = filter.channelImportance?.[c] || filter.minImportance || "low";
        const wanted = (filter.channelLabels?.[c] || []).map(lower);
        return rank >= importanceRank(threshold) && (!wanted.length || wanted.some((l) => labels.includes(l)));
      });
  }
  return rank >= importanceRank(filter.minImportance || "low");
}

const WS_PREFIXES = ["sentinel", "k93_ans"];
let wsPrefix = null;

class SentinelApi {
  constructor() {
    this.hass = null;
  }

  get legacy() {
    return wsPrefix !== null && wsPrefix !== WS_PREFIXES[0];
  }

  async _withPrefix(fn) {
    if (wsPrefix) return fn(wsPrefix);
    let lastError;
    for (const prefix of WS_PREFIXES) {
      try {
        const result = await fn(prefix);
        wsPrefix = prefix;
        return result;
      } catch (err) {
        if (err?.code !== "unknown_command") throw err;
        lastError = err;
      }
    }
    throw lastError;
  }

  call(name, params = {}) {
    return this._withPrefix((prefix) => this.hass.callWS({ ...params, type: `${prefix}/${name}` }));
  }

  subscribe(name, onEvent, params = {}) {
    return this._withPrefix((prefix) =>
      this.hass.connection.subscribeMessage(
        onEvent,
        { ...params, type: `${prefix}/${name}` },
        { resubscribe: false }
      )
    );
  }

  async config() {
    if (!this.legacy) {
      try {
        return await this.call("config");
      } catch (err) {
        if (err?.code !== "unknown_command") throw err;
      }
    }
    const sensor = Object.values(this.hass.states).find((s) => Array.isArray(s.attributes?.channels));
    return { channels: sensor ? sensor.attributes.channels : [] };
  }
}

function channelDefs(config) {
  return Array.isArray(config?.channels) ? config.channels : [];
}

function channelColor(config, record) {
  const key = lower(record.channel);
  return channelDefs(config).find((c) => lower(c.key) === key)?.color || "";
}

function labelName(config, key) {
  for (const channel of channelDefs(config)) {
    const label = (channel.labels || []).find((l) => lower(l.key) === lower(key));
    if (label) return label.name;
  }
  return key;
}

function channelOptions(config) {
  const channels = channelDefs(config);
  if (!channels.length) return BUILTIN_CHANNEL_KEYS.map((key) => ({ value: key, label: key }));
  return channels.map((c) => ({
    value: c.key,
    label: c.enabled === false ? `${c.name} (${c.key}, disabled)` : `${c.name} (${c.key})`,
  }));
}

function labelOptions(config, channelKey) {
  const channel = channelDefs(config).find((c) => lower(c.key) === lower(channelKey));
  return (channel?.labels || []).map((l) => ({ value: l.key, label: l.name }));
}

function defineElement(tag, ctor) {
  if (!customElements.get(tag)) customElements.define(tag, ctor);
}

function formatRelativeTime(iso, locale, lang) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;

  const strings = STRINGS[lang] || STRINGS.en;
  const time = date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfDay(new Date()) - startOfDay(date)) / 86400000);

  if (diffDays === 0) return `${strings.today} ${time}`;
  if (diffDays === 1) return `${strings.yesterday} ${time}`;
  if (diffDays > 1 && diffDays < 7) {
    const weekday = date.toLocaleDateString(locale, { weekday: "long" });
    return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)} ${time}`;
  }
  return `${date.toLocaleDateString(locale)} ${time}`;
}

function tickerAnimation(host) {
  return host.querySelector(".ticker-track")?.getAnimations?.()[0];
}

const OVERVIEW_STYLES = `
        :host { display: block; }
        ha-card {
          display: flex;
          flex-direction: column;
          overflow: hidden;
        }

        .card-header {
          flex: 0 0 auto;
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 16px 16px 8px;
          font-weight: 500;
        }
        .card-header.tappable { cursor: pointer; }
        .title-icon {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          border-radius: 999px;
          flex-shrink: 0;
        }

        .ticker-wrap {
          flex: 0 0 auto;
          display: flex;
          align-items: center;
          gap: 8px;
          width: 100%;
          padding: 10px 16px;
          border-bottom: 1px solid var(--divider-color);
          box-sizing: border-box;
        }
        .ticker-viewport {
          flex: 1 1 auto;
          min-width: 0;
          overflow: hidden;
          white-space: nowrap;
          -webkit-mask-image: linear-gradient(to right, transparent 0, black 24px, black calc(100% - 24px), transparent 100%);
          mask-image: linear-gradient(to right, transparent 0, black 24px, black calc(100% - 24px), transparent 100%);
        }
        .ticker-track {
          display: inline-block;
          white-space: nowrap;
          animation-name: sentinel-ticker;
          animation-timing-function: linear;
          animation-iteration-count: infinite;
          color: var(--primary-text-color);
          line-height: 1.4;
        }
        .ticker-item {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          line-height: 1;
          vertical-align: middle;
        }
        .ticker-text {
          display: inline-flex;
          align-items: center;
          line-height: 1;
        }
        .ticker-icon {
          --mdc-icon-size: 1em;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 1em;
          height: 1em;
          color: var(--primary-text-color);
          flex-shrink: 0;
        }
        .ticker-icon-img {
          display: inline-block;
          width: 1em;
          height: 1em;
          border-radius: 50%;
          object-fit: cover;
          flex-shrink: 0;
          vertical-align: middle;
        }
        .ticker-sep {
          display: inline-flex;
          align-items: center;
          margin: 0 12px;
          opacity: 0.5;
        }
        @keyframes sentinel-ticker {
          from { transform: translateX(0); }
          to { transform: translateX(-50%); }
        }

        /* MD3 search bar: full corners, surface-container-high, body-large. */
        .search {
          flex: 0 0 auto;
          display: flex;
          align-items: center;
          gap: 12px;
          height: 48px;
          margin: 4px 16px 8px;
          padding: 0 4px 0 16px;
          box-sizing: border-box;
          border-radius: 24px;
          background: var(--md-sys-color-surface-container-high, var(--secondary-background-color, rgba(127, 127, 127, 0.12)));
          color: var(--md-sys-color-on-surface-variant, var(--secondary-text-color));
        }
        .search:focus-within { outline: 2px solid var(--md-sys-color-secondary, var(--primary-color)); }
        .search input {
          flex: 1 1 auto;
          min-width: 0;
          border: none;
          outline: none;
          background: transparent;
          color: var(--md-sys-color-on-surface, var(--primary-text-color));
          font: inherit;
          font-size: 16px;
        }
        .search input::placeholder { color: inherit; opacity: 1; }
        .search input::-webkit-search-cancel-button { display: none; }

        /* MD3 filter chips: 32px, 8px corners, label-large, state layer, check icon when selected. */
        .filter-host {
          flex: 0 0 auto;
          display: flex;
          flex-direction: column;
          gap: 8px;
          max-height: 40%;
          overflow-y: auto;
          scrollbar-width: thin;
          padding: 4px 16px 8px;
        }
        .filter-host:empty { display: none; }
        .chip-group { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
        .chip-group-icon { --mdc-icon-size: 18px; color: var(--secondary-text-color); }
        .chip {
          position: relative;
          display: inline-flex;
          align-items: center;
          gap: 8px;
          height: 32px;
          padding: 0 16px;
          box-sizing: border-box;
          border: 1px solid var(--md-sys-color-outline-variant, var(--outline-color, var(--divider-color)));
          border-radius: 8px;
          background: transparent;
          color: var(--md-sys-color-on-surface-variant, var(--secondary-text-color));
          font-family: inherit;
          font-size: 14px;
          font-weight: 500;
          line-height: 20px;
          letter-spacing: 0.1px;
          cursor: pointer;
          max-width: min(100%, 240px);
          overflow: hidden;
        }
        .chip span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .chip::before {
          content: "";
          position: absolute;
          inset: 0;
          background: currentColor;
          opacity: 0;
          transition: opacity 15ms linear;
        }
        .chip:hover::before { opacity: 0.08; }
        .chip:focus-visible { outline: 2px solid var(--md-sys-color-secondary, var(--primary-color)); outline-offset: 2px; }
        .chip:focus-visible::before, .chip:active::before { opacity: 0.1; }
        .chip.selected {
          padding-left: 8px;
          border-color: transparent;
          background: var(--md-sys-color-secondary-container, color-mix(in srgb, var(--primary-color, #0a84ff) 20%, transparent));
          color: var(--md-sys-color-on-secondary-container, var(--primary-text-color));
        }
        .chip-icon { --mdc-icon-size: 18px; width: 18px; height: 18px; flex-shrink: 0; }

        .scroll-area {
          flex: 1 1 auto;
          min-height: 0;
          overflow-y: auto;
          scrollbar-width: thin;
        }
        .scroll-area:empty { display: none; }

        .section-title-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          padding: 10px 12px 6px 16px;
        }
        .section-title {
          font-size: 0.78em;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.6px;
          color: var(--secondary-text-color);
        }
        .clear-history, .text-button {
          height: 32px;
          border: none;
          border-radius: 16px;
          padding: 0 12px;
          font: inherit;
          font-size: 14px;
          font-weight: 500;
          letter-spacing: 0.1px;
          color: var(--md-sys-color-primary, var(--primary-color, #0a84ff));
          background: transparent;
          cursor: pointer;
          transition: background 0.15s ease, color 0.15s ease;
        }
        .text-button:hover { background: color-mix(in srgb, var(--md-sys-color-primary, var(--primary-color, #0a84ff)) 8%, transparent); }
        .clear-history { color: var(--md-sys-color-on-surface-variant, var(--secondary-text-color)); }
        .clear-history:hover {
          background: color-mix(in srgb, var(--error-color, #ff453a) 12%, transparent);
          color: var(--error-color, #ff453a);
        }
        .empty {
          padding: 4px 16px 14px;
          color: var(--secondary-text-color);
          font-size: 0.9em;
        }
        .item {
          display: flex;
          align-items: flex-start;
          gap: 12px;
          padding: 10px 16px;
          border-bottom: 1px solid var(--divider-color);
          transition: background 0.15s ease;
        }
        .item:hover { background: color-mix(in srgb, var(--primary-text-color, #000) 4%, transparent); }
        .icon {
          display: flex;
          align-items: center;
          justify-content: center;
          width: 24px;
          height: 24px;
          color: var(--secondary-text-color);
          flex-shrink: 0;
          margin-top: 2px;
        }
        .thumb { width: 22px; height: 22px; border-radius: 5px; object-fit: cover; }
        .icon-image { width: auto; height: auto; max-width: 64px; max-height: 64px; position: relative; }
        .icon-badge {
          position: absolute;
          right: -4px;
          bottom: -4px;
          width: 18px;
          height: 18px;
          border-radius: 50%;
          background: var(--card-background-color, var(--ha-card-background, #fff));
          box-shadow: 0 0 0 1px var(--divider-color);
          display: flex;
          align-items: center;
          justify-content: center;
        }
        .icon-badge ha-icon { --mdc-icon-size: 12px; color: var(--secondary-text-color); }
        .icon-badge .thumb { width: 12px; height: 12px; border-radius: 50%; }
        .row-image {
          display: block;
          max-width: 64px;
          max-height: 64px;
          width: auto;
          height: auto;
          border-radius: 8px;
          cursor: zoom-in;
        }
        .row-image-full {
          display: block;
          width: 100%;
          max-width: 100%;
          height: auto;
          border-radius: 8px;
          margin-top: 8px;
          cursor: zoom-in;
        }
        .lightbox-overlay {
          position: fixed;
          inset: 0;
          background: rgba(0, 0, 0, 0.85);
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 24px;
          box-sizing: border-box;
          z-index: 1000;
          cursor: zoom-out;
        }
        .lightbox-image {
          max-width: 100%;
          max-height: 100%;
          border-radius: 8px;
          box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5);
        }
        .body { flex: 1; min-width: 0; }
        .row1 { display: flex; justify-content: space-between; gap: 8px; align-items: baseline; }
        .title {
          flex: 1;
          min-width: 0;
          font-weight: 600;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .importance {
          flex-shrink: 0;
          font-size: 0.72em;
          white-space: nowrap;
          color: var(--secondary-text-color);
        }
        .importance-high, .importance-critical { color: var(--error-color, #ff453a); }
        .message { color: var(--primary-text-color); font-size: 0.95em; margin-top: 2px; }
        .meta { color: var(--secondary-text-color); font-size: 0.78em; margin-top: 4px; }
        .item-actions { align-self: center; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 4px; }
        .item-actions .text-button { flex-shrink: 0; }
        .ack {
          align-self: center;
          height: 32px;
          border: none;
          border-radius: 16px;
          padding: 0 16px;
          font: inherit;
          font-size: 14px;
          font-weight: 500;
          letter-spacing: 0.1px;
          color: var(--md-sys-color-on-secondary-container, var(--primary-text-color));
          cursor: pointer;
          background: var(--md-sys-color-secondary-container, color-mix(in srgb, var(--primary-color, #0a84ff) 18%, transparent));
          transition: box-shadow 0.15s ease;
          flex-shrink: 0;
        }
        .ack:hover { box-shadow: 0 1px 2px rgba(0, 0, 0, 0.3); }
        .delete, .icon-button {
          align-self: center;
          display: flex;
          align-items: center;
          justify-content: center;
          width: 40px;
          height: 40px;
          border: none;
          border-radius: 50%;
          padding: 0;
          color: var(--md-sys-color-on-surface-variant, var(--secondary-text-color));
          background: transparent;
          cursor: pointer;
          transition: background 0.15s ease, color 0.15s ease;
          flex-shrink: 0;
        }
        .delete ha-icon, .icon-button ha-icon { --mdc-icon-size: 20px; }
        .icon-button:hover { background: color-mix(in srgb, currentColor 8%, transparent); }
        .delete:hover {
          background: color-mix(in srgb, var(--error-color, #ff453a) 12%, transparent);
          color: var(--error-color, #ff453a);
        }
        [hidden] { display: none !important; }
        .load-more { height: 1px; }
`;

class SentinelOverviewCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._api = new SentinelApi();
    this._notifications = [];
    this._sentinelConfig = null;
    this._chipFilter = Object.fromEntries(CHIP_GROUPS.map((group) => [group.id, new Set()]));
    this._rowCache = new Map();
    this._configVersion = 0;
    this._sentinelConfigVersion = 0;
    this._fetchToken = 0;
    this._visible = 0;
    this._historyCount = 0;
    this._historyCursor = null;
    this._historyLoaded = 0;
    this._historyExhausted = false;
    this._subscribed = false;
    this._unsubscribe = null;
    this._lightboxSrc = null;
    this._search = "";
    this._onReconnect = () => {
      this._unsubscribe = null;
      this._connect();
    };

    this.shadowRoot.addEventListener("click", (event) => {
      const target = event.target;
      if (target.closest("[data-ack-all]")) {
        this._acknowledgeAll();
        return;
      }
      const ackButton = target.closest("[data-ack-id]");
      if (ackButton) {
        this._acknowledge(ackButton.dataset.ackId);
        return;
      }
      const snoozeButton = target.closest("[data-snooze-id]");
      if (snoozeButton) {
        this._snooze(snoozeButton.dataset.snoozeId);
        return;
      }
      if (target.closest("[data-clear-search]")) {
        this._searchInputEl.value = "";
        this._setSearch("");
        this._searchInputEl.focus();
        return;
      }
      const deleteButton = target.closest("[data-delete-id]");
      if (deleteButton) {
        this._delete(deleteButton.dataset.deleteId);
        return;
      }
      if (target.closest("[data-clear-history]")) {
        this._clearHistory();
        return;
      }
      const chip = target.closest("[data-chip-group]");
      if (chip) {
        this._toggleChip(chip.dataset.chipGroup, chip.dataset.chipKey);
        return;
      }
      const lightboxTrigger = target.closest("[data-lightbox-src]");
      if (lightboxTrigger) {
        this._lightboxSrc = lightboxTrigger.dataset.lightboxSrc;
        this._render();
        return;
      }
      if (target.closest("[data-lightbox-close]")) {
        this._lightboxSrc = null;
        this._render();
      }
    });
  }

  setConfig(config) {
    this._config = {
      title: "Notifications",
      title_icon: null,
      title_font_size: 1.1,
      title_icon_size: 24,
      title_icon_color: null,
      title_icon_background: null,
      language: "auto",
      show_unacknowledged: true,
      show_history: true,
      show_channel: true,
      show_labels: true,
      show_importance: true,
      show_clear_history: true,
      show_delete_button: true,
      show_acknowledged_by: false,
      show_snooze_button: false,
      snooze_minutes: 60,
      show_search: false,
      show_channel_chips: false,
      show_label_chips: false,
      show_source_chips: false,
      image_display_mode: "thumbnail",
      history_channels: [],
      history_channels_mode: "include",
      history_min_importance: "low",
      show_ticker: false,
      ticker_limit: 10,
      ticker_font_size: 0.85,
      ticker_speed: 1,
      max_items: 50,
      page_size: 25,
      card_height: null,
      card_background_color: null,
      card_border_radius: null,
      card_border_color: null,
      card_border_width: null,
      tap_action: { action: "none" },
      ...migrateConfig(config),
    };
    this._configVersion += 1;
    const query = JSON.stringify([this._historyQuery(), this._maxItems(), this._pageSize(), this._config.ticker_limit]);
    if (this._subscribed && query !== this._lastQuery) this._fetchList();
    this._lastQuery = query;
    this._visible = Math.max(this._visible, this._pageSize());
    this._render();
    this._start();
  }

  set hass(hass) {
    this._hass = hass;
    this._api.hass = hass;
    this._start();
  }

  _start() {
    if (this._subscribed || !this._hass || !this._config || !this.isConnected) return;
    this._subscribed = true;
    this._hass.connection.addEventListener("ready", this._onReconnect);
    this._connect();
    this._render();
  }

  _lang() {
    const configured = this._config?.language;
    if (configured && configured !== "auto") return configured;
    const hassLang = this._hass?.language || "";
    return /^n[bno]/i.test(hassLang) ? "no" : "en";
  }

  _t(key) {
    const strings = STRINGS[this._lang()] || STRINGS.en;
    return strings[key] ?? STRINGS.en[key] ?? key;
  }

  getCardSize() {
    const cfg = this._config;
    if (cfg?.card_height) {
      return Math.max(1, Math.round(cfg.card_height / 50));
    }
    if (!cfg?.show_unacknowledged && !cfg?.show_history) {
      return cfg?.show_ticker ? 2 : 1;
    }
    const base = cfg?.show_ticker ? 3 : 2;
    return base + Math.min(this._notifications.length, cfg?.max_items ?? 5);
  }

  getGridOptions() {
    const cfg = this._config;
    if (!cfg?.card_height) return undefined;
    const rows = Math.max(1, Math.round((Number(cfg.card_height) + 8) / 64));
    return { rows };
  }

  connectedCallback() {
    this._start();
    this._dayTimer ??= setInterval(() => {
      const today = new Date().toDateString();
      if (today !== this._today) {
        this._today = today;
        this._scheduleRender();
      }
    }, 60000);
  }

  disconnectedCallback() {
    clearInterval(this._dayTimer);
    this._dayTimer = null;
    this._hass?.connection.removeEventListener("ready", this._onReconnect);
    this._connectToken = null;
    clearTimeout(this._retryTimer);
    if (this._unsubscribe) {
      this._unsubscribe();
      this._unsubscribe = null;
    }
    this._subscribed = false;
  }

  _historyFilter() {
    const cfg = this._config;
    return {
      channels: cfg.history_channels,
      mode: cfg.history_channels_mode,
      minImportance: cfg.history_min_importance,
      channelImportance: prefixedConfigMap(cfg, CHANNEL_IMPORTANCE_PREFIX),
      channelLabels: prefixedConfigMap(cfg, CHANNEL_LABELS_PREFIX),
    };
  }

  async _connect(retryDelay = 5000) {
    const token = (this._connectToken = {});
    clearTimeout(this._retryTimer);
    try {
      const unsubscribe = await this._api.subscribe("subscribe", (msg) => {
        if (msg.notification) this._onUpdate(msg.notification);
        if (msg.deleted_ids) this._onDelete(msg.deleted_ids);
        if (msg.config) this._setSentinelConfig(msg.config);
      });
      if (token !== this._connectToken) {
        unsubscribe();
        return;
      }
      this._unsubscribe = unsubscribe;
    } catch (err) {
      if (token !== this._connectToken) return;
      console.warn(`${CARD_TAG}: failed to subscribe, retrying`, err);
      this._retryTimer = setTimeout(() => this._connect(Math.min(retryDelay * 2, 60000)), retryDelay);
      return;
    }
    await this._fetchList();
  }

  _pageSize() {
    return Math.max(5, Number(this._config.page_size) || 25);
  }

  _maxItems() {
    return Math.max(1, Number(this._config.max_items) || 50);
  }

  _fetchSize() {
    return Math.max(this._pageSize() * 2, Number(this._config.ticker_limit) || 10);
  }

  _historyQuery() {
    const cfg = this._config;
    const query = { include_acknowledged: true };
    if (cfg.history_channels && cfg.history_channels.length) {
      query.channels = cfg.history_channels;
      query.channel_mode = cfg.history_channels_mode || "include";
    }
    const thresholds = [cfg.history_min_importance || "low", ...Object.values(prefixedConfigMap(cfg, CHANNEL_IMPORTANCE_PREFIX))];
    const lowest = thresholds.reduce((a, b) => (importanceRank(b) < importanceRank(a) ? b : a));
    if (lowest !== "low") query.min_importance = lowest;
    return query;
  }

  _setSentinelConfig(config) {
    this._sentinelConfig = config;
    this._sentinelConfigVersion += 1;
    this._scheduleRender();
  }

  _merge(records, replace = false) {
    const byId = new Map(replace ? [] : this._notifications.map((n) => [n.id, n]));
    let added = 0;
    for (const record of records) {
      if (!byId.has(record.id)) added += 1;
      byId.set(record.id, record);
    }
    this._notifications = [...byId.values()].sort((a, b) => (a.created < b.created ? 1 : a.created > b.created ? -1 : 0));
    return added;
  }

  _trackHistoryPage(records, limit) {
    this._historyLoaded += records.length;
    if (records.length) this._historyCursor = records[records.length - 1].created;
    this._historyExhausted = records.length < limit || this._historyLoaded >= this._maxItems();
  }

  async _fetchList(retryDelay = 5000) {
    const token = ++this._fetchToken;
    const changes = (this._changesWhileLoading = []);
    this._historyCursor = null;
    this._historyLoaded = 0;
    this._historyExhausted = false;
    this._visible = this._pageSize();
    try {
      const limit = Math.min(this._fetchSize(), this._maxItems());
      const first = await this._api.call("list", { ...this._historyQuery(), limit });
      const extra = this._api.legacy
        ? this._api.call("list", { include_acknowledged: true, limit: this._maxItems() })
        : this._api.call("list", { outstanding_only: true });
      const [config, more] = await Promise.all([this._api.config(), extra]);
      if (token !== this._fetchToken) return;
      this._trackHistoryPage(first.notifications, limit);
      if (this._api.legacy) this._historyExhausted = true;
      this._merge([...first.notifications, ...more.notifications], true);
      this._changesWhileLoading = null;
      for (const change of changes) change();
      this._setSentinelConfig(config);
    } catch (err) {
      if (token !== this._fetchToken || !this.isConnected) return;
      console.warn(`${CARD_TAG}: failed to load notifications, retrying`, err);
      clearTimeout(this._retryTimer);
      this._retryTimer = setTimeout(() => this._fetchList(Math.min(retryDelay * 2, 60000)), retryDelay);
    }
  }

  async _fetchOlder() {
    const limit = Math.min(this._fetchSize(), this._maxItems() - this._historyLoaded);
    if (limit <= 0 || !this._historyCursor) {
      this._historyExhausted = true;
      return 0;
    }
    const token = this._fetchToken;
    const result = await this._api.call("list", { ...this._historyQuery(), limit, before: this._historyCursor });
    if (token !== this._fetchToken) return 0;
    this._trackHistoryPage(result.notifications, limit);
    return this._merge(result.notifications);
  }

  async _loadMore() {
    if (this._visible < this._historyCount) {
      this._visible += this._pageSize();
      this._scheduleRender();
      return;
    }
    if (this._loadingMore || this._historyExhausted) return;
    this._loadingMore = true;
    try {
      if (await this._fetchOlder()) this._visible += this._pageSize();
    } catch (err) {
      console.error(`${CARD_TAG}: failed to load older notifications`, err);
      this._historyExhausted = true;
    } finally {
      this._loadingMore = false;
    }
    this._scheduleRender();
  }

  _onUpdate(record) {
    this._changesWhileLoading?.push(() => this._onUpdate(record));
    const known = this._notifications.some((n) => n.id === record.id);
    const loadedPast = !this._historyExhausted && this._historyCursor && record.created < this._historyCursor;
    if (!known && loadedPast && !(record.requires_ack && !record.acknowledged)) return;
    this._merge([record]);
    this._scheduleRender();
  }

  _onDelete(deletedIds) {
    this._changesWhileLoading?.push(() => this._onDelete(deletedIds));
    const idSet = new Set(deletedIds);
    this._notifications = this._notifications.filter((n) => !idSet.has(n.id));
    this._scheduleRender();
  }

  async _acknowledge(notificationId) {
    try {
      await this._api.call("acknowledge", { notification_id: notificationId });
    } catch (err) {
      console.error(`${CARD_TAG}: failed to acknowledge`, err);
    }
  }

  async _snooze(notificationId) {
    const minutes = Math.min(10080, Math.max(1, Math.round(Number(this._config.snooze_minutes)) || 60));
    try {
      await this._api.call("snooze", { notification_id: notificationId, minutes });
    } catch (err) {
      console.error(`${CARD_TAG}: failed to snooze`, err);
    }
  }

  async _acknowledgeAll() {
    await Promise.all(this._shownUnacknowledged.map((n) => this._acknowledge(n.id)));
  }

  async _delete(notificationId) {
    try {
      await this._api.call("delete", { notification_ids: [notificationId] });
    } catch (err) {
      console.error(`${CARD_TAG}: failed to delete`, err);
    }
  }

  async _clearHistory() {
    if (!window.confirm(this._t("confirm_clear_history"))) return;
    try {
      await this._api.call("clear_history", { include_unacknowledged: false });
    } catch (err) {
      console.error(`${CARD_TAG}: failed to clear history`, err);
    }
  }

  _channelName(key) {
    return channelDefs(this._sentinelConfig).find((c) => lower(c.key) === lower(key))?.name || key;
  }

  _toggleChip(groupId, key) {
    const selected = this._chipFilter[groupId];
    if (!selected.delete(key)) selected.add(key);
    this._visible = this._pageSize();
    this._render();
    [...this._filterHostEl.querySelectorAll("[data-chip-group]")]
      .find((el) => el.dataset.chipGroup === groupId && el.dataset.chipKey === key)
      ?.focus();
  }

  _setSearch(value) {
    this._search = lower(value).trim();
    this._visible = this._pageSize();
    this._scheduleRender();
  }

  _applySearch(records) {
    if (!this._config.show_search || !this._search) return records;
    const words = this._search.split(/\s+/);
    return records.filter((r) => {
      const text = recordSearchText(r, this._sentinelConfig);
      return words.every((word) => text.includes(word));
    });
  }

  _isFiltered() {
    return Boolean(this._activeChipGroups().length || (this._config.show_search && this._search));
  }

  _activeChipGroups() {
    return CHIP_GROUPS.filter((group) => this._config[group.option] && this._chipFilter[group.id].size);
  }

  _applyChipFilter(records, exceptGroup = null) {
    const active = this._activeChipGroups().filter((group) => group !== exceptGroup);
    if (!active.length) return records;
    return records.filter((r) => active.every((group) => group.keys(r).some((key) => this._chipFilter[group.id].has(key))));
  }

  _chipLabel(group, key, record) {
    if (group.id === "channel") return this._channelName(key);
    if (group.id === "label") return labelName(this._sentinelConfig, key);
    const source = String(record?.source ?? key).trim();
    const [, kind, name] = /^(scheduled|calendar):(.+)$/.exec(source) || [];
    return kind ? `${this._t(kind)}: ${name}` : source;
  }

  _groupChips(group, records) {
    const labels = new Map();
    for (const record of this._applyChipFilter(records, group)) {
      for (const key of group.keys(record)) {
        if (!labels.has(key)) labels.set(key, this._chipLabel(group, key, record));
      }
    }
    for (const key of this._chipFilter[group.id]) {
      if (!labels.has(key)) {
        labels.set(key, this._chipLabel(group, key, records.find((r) => group.keys(r).includes(key))));
      }
    }
    return [...labels]
      .map(([key, label]) => ({ key, label, selected: this._chipFilter[group.id].has(key) }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }

  _renderChips(records) {
    return CHIP_GROUPS.filter((group) => this._config[group.option])
      .map((group) => {
        const chips = this._groupChips(group, records);
        if (!chips.length) return "";
        const title = esc(this._t(group.title));
        return (
          `<div class="chip-group" role="group" aria-label="${title}">` +
          `<ha-icon class="chip-group-icon" icon="${group.icon}" title="${title}"></ha-icon>` +
          chips.map((chip) => this._chipHtml(group.id, chip)).join("") +
          `</div>`
        );
      })
      .join("");
  }

  _chipHtml(groupId, { key, label, selected }) {
    const check = selected ? `<ha-icon class="chip-icon" icon="mdi:check"></ha-icon>` : "";
    return (
      `<button type="button" class="chip${selected ? " selected" : ""}" data-chip-group="${groupId}" ` +
      `data-chip-key="${esc(key)}" aria-pressed="${selected}">${check}<span>${esc(label)}</span></button>`
    );
  }

  _renderItem(record, locale) {
    const imageMode = this._config.image_display_mode || "thumbnail";
    const showThumbnail = Boolean(record.image) && imageMode === "thumbnail";
    const showFullImage = Boolean(record.image) && imageMode === "full";

    const icon = record.icon || "mdi:bell-outline";
    const color = channelColor(this._sentinelConfig, record);
    const iconHtml = icon.startsWith("mdi:")
      ? `<ha-icon icon="${esc(icon)}"${color ? ` style="color: ${esc(color)};"` : ""}></ha-icon>`
      : `<img class="thumb" src="${esc(icon)}" alt="" />`;

    let leftHtml;
    if (showThumbnail) {
      leftHtml = `
        <img class="row-image" data-lightbox-src="${esc(record.image)}" src="${esc(record.image)}" alt="" loading="lazy" />
        <span class="icon-badge">${iconHtml}</span>
      `;
    } else {
      leftHtml = iconHtml;
    }

    const fullImageHtml = showFullImage
      ? `<img class="row-image-full" data-lightbox-src="${esc(record.image)}" src="${esc(record.image)}" alt="" loading="lazy" />`
      : "";

    const ackButton = (record.requires_ack && !record.acknowledged)
      ? `<button class="ack" data-ack-id="${esc(record.id)}">${esc(this._t("acknowledge"))}</button>`
      : "";

    const snoozeButton = (this._config.show_snooze_button && record.requires_ack && !record.acknowledged && !record.snoozed_until)
      ? `<button class="text-button" data-snooze-id="${esc(record.id)}">${esc(this._t("snooze"))}</button>`
      : "";

    const deleteButton = (this._config.show_delete_button && (!record.requires_ack || record.acknowledged))
      ? `<button class="delete" data-delete-id="${esc(record.id)}" title="${esc(this._t("delete"))}" aria-label="${esc(this._t("delete"))}"><ha-icon icon="mdi:trash-can-outline"></ha-icon></button>`
      : "";

    const importanceHtml = this._config.show_importance
      ? (() => {
          const label = (STRINGS[this._lang()] || STRINGS.en).importance[record.importance]
            || record.importance;
          return `<span class="importance importance-${esc(record.importance)}">${esc(label)}</span>`;
        })()
      : "";

    const metaParts = [];
    if (this._config.show_channel) {
      const channelLabel = Array.isArray(record.channels) && record.channels.length
        ? record.channels.join(", ")
        : record.channel;
      metaParts.push(esc(channelLabel));
    }
    if (this._config.show_labels && recordLabelKeys(record).length) {
      metaParts.push(esc(recordLabelKeys(record).map((key) => labelName(this._sentinelConfig, key)).join(", ")));
    }
    metaParts.push(esc(formatRelativeTime(record.created, locale, this._lang())));
    if (record.snoozed_until && !record.acknowledged) {
      metaParts.push(esc(`${this._t("snoozed_until")} ${formatRelativeTime(record.snoozed_until, locale, this._lang())}`));
    }
    if (this._config.show_acknowledged_by && record.acknowledged_by) {
      metaParts.push(esc(`${this._t("acknowledged_by")} ${record.acknowledged_by}`));
    }

    return `
      <div class="item">
        <div class="icon${showThumbnail ? " icon-image" : ""}">${leftHtml}</div>
        <div class="body">
          <div class="row1">
            <span class="title">${esc(record.title)}</span>
            ${importanceHtml}
          </div>
          <div class="message">${esc(record.message)}</div>
          <div class="meta">${metaParts.join(" &middot; ")}</div>
          ${fullImageHtml}
        </div>
        ${snoozeButton ? `<div class="item-actions">${snoozeButton}${ackButton}</div>` : ackButton}${deleteButton}
      </div>
    `;
  }

  _renderLightbox() {
    if (!this._lightboxSrc) return "";
    return `
      <div class="lightbox-overlay" data-lightbox-close>
        <img class="lightbox-image" src="${esc(this._lightboxSrc)}" alt="" />
      </div>
    `;
  }

  _titleIconHtml() {
    const cfg = this._config;
    if (!cfg.title_icon) return "";
    const size = Number(cfg.title_icon_size) || 24;
    const color = cfg.title_icon_color || "var(--primary-text-color)";
    const background = cfg.title_icon_background || "transparent";
    return `
      <span class="title-icon" style="width: ${size}px; height: ${size}px; background: ${esc(background)};">
        <ha-icon icon="${esc(cfg.title_icon)}" style="color: ${esc(color)}; --mdc-icon-size: ${Math.round(size * 0.6)}px;"></ha-icon>
      </span>
    `;
  }

  _tickerItemHtml(record, locale, lang) {
    const icon = record.icon || "mdi:bell-outline";
    const color = channelColor(this._sentinelConfig, record);
    const iconHtml = icon.startsWith("mdi:")
      ? `<ha-icon class="ticker-icon" icon="${esc(icon)}"${color ? ` style="color: ${esc(color)};"` : ""}></ha-icon>`
      : `<img class="ticker-icon-img" src="${esc(icon)}" alt="" />`;
    return (
      `<span class="ticker-item">${iconHtml}` +
      `<span class="ticker-text">${esc(formatRelativeTime(record.created, locale, lang))} : ${esc(record.message)}</span></span>`
    );
  }

  _renderTicker(locale, lang) {
    const cfg = this._config;
    if (!cfg.show_ticker) return "";

    const filter = this._historyFilter();
    const items = (this._notifications || [])
      .filter((n) => matchesFilter(n, filter))
      .slice(0, cfg.ticker_limit ?? 10);
    this._tickerIds = items.map((n) => n.id).join();

    if (!items.length) return "";

    const sep = `<span class="ticker-sep">&bull;</span>`;
    const group = items.map((n) => this._tickerItemHtml(n, locale, lang)).join(sep) + sep;
    const speed = Number(cfg.ticker_speed) || 1;
    const BASE_LOOP_SECONDS = Math.min(items.length * 5, 120);
    const duration = Math.max(4, BASE_LOOP_SECONDS / speed);
    const fontSize = Number(cfg.ticker_font_size) || 0.85;

    const iconHtml = this._titleIconHtml();

    return `
      <div class="ticker-wrap">
        ${iconHtml}
        <div class="ticker-viewport">
          <div class="ticker-track" style="animation-duration: ${duration}s; font-size: ${fontSize}em;">
            ${group}${group}
          </div>
        </div>
      </div>
    `;
  }

  _scheduleRender() {
    if (this._renderQueued) return;
    this._renderQueued = true;
    requestAnimationFrame(() => {
      this._renderQueued = false;
      this._render();
    });
  }

  _rowElement(sectionKey, record, locale, epoch, nextCache) {
    const key = `${sectionKey}:${record.id}`;
    const signature = `${epoch}|${record.updated_at || ""}|${record.acknowledged}|${record.snoozed_until || ""}|${record.created}`;
    let entry = this._rowCache.get(key);
    if (!entry || entry.signature !== signature) {
      const template = document.createElement("template");
      template.innerHTML = this._renderItem(record, locale).trim();
      entry = { signature, el: template.content.firstElementChild };
    }
    nextCache.set(key, entry);
    return entry.el;
  }

  _buildSection() {
    const root = document.createElement("div");
    root.className = "section";
    root.innerHTML =
      `<div class="section-title-row"><div class="section-title"></div><div class="section-action"></div></div>` +
      `<div class="rows"></div><div class="empty"></div><div class="load-more"></div>`;
    this._scrollAreaEl.appendChild(root);
    const part = (selector) => root.querySelector(selector);
    return {
      root,
      title: part(".section-title"),
      action: part(".section-action"),
      rows: part(".rows"),
      empty: part(".empty"),
      more: part(".load-more"),
    };
  }

  _setHtml(el, html) {
    if (el._html !== html) {
      el._html = html;
      el.innerHTML = html;
    }
  }

  _updateSection(section, { shown, label, actionHtml = "", rows, emptyText }) {
    section.root.hidden = !shown;
    if (!shown) return;
    if (section.title.textContent !== label) section.title.textContent = label;
    this._setHtml(section.action, actionHtml);
    section.empty.hidden = rows.length > 0;
    if (!rows.length) section.empty.textContent = emptyText;
    const current = section.rows.children;
    if (current.length !== rows.length || rows.some((el, i) => current[i] !== el)) {
      section.rows.replaceChildren(...rows);
    }
  }

  _cardStyle() {
    const cfg = this._config;
    const styles = [];
    if (cfg.card_height) styles.push(`height: ${Number(cfg.card_height)}px`);
    if (cfg.card_background_color) styles.push(`background: ${cfg.card_background_color}`);
    if (cfg.card_border_radius != null && cfg.card_border_radius !== "") {
      styles.push(`border-radius: ${Number(cfg.card_border_radius)}px`);
    }
    if (cfg.card_border_color || (cfg.card_border_width != null && cfg.card_border_width !== "")) {
      styles.push("border-style: solid");
      if (cfg.card_border_color) styles.push(`border-color: ${cfg.card_border_color}`);
      if (cfg.card_border_width != null && cfg.card_border_width !== "") {
        styles.push(`border-width: ${Number(cfg.card_border_width)}px`);
      }
    }
    return styles.join("; ");
  }

  _render() {
    if (!this.shadowRoot || !this._config) return;
    if (!this._built) this._build();

    const cfg = this._config;
    const lang = this._lang();
    const locale = LOCALE_TAG[lang] || undefined;
    const epoch = `${lang}|${new Date().toDateString()}|${this._configVersion}|${this._sentinelConfigVersion}`;
    const all = this._notifications || [];
    const outstanding = all.filter((n) => n.requires_ack && !n.acknowledged && n.show_in_history !== false);
    const filter = this._historyFilter();
    const history = all.filter((n) => matchesFilter(n, filter));
    const unacknowledged = this._applyChipFilter(this._applySearch(outstanding));
    const historyItems = this._applyChipFilter(this._applySearch(history));
    this._shownUnacknowledged = unacknowledged;
    this._historyCount = historyItems.length;
    const lazy = Boolean(this._observer);
    const shownHistory = lazy ? historyItems.slice(0, this._visible) : historyItems;
    const nextCache = new Map();
    const rows = (key, items) => items.map((item) => this._rowElement(key, item, locale, epoch, nextCache));

    const style = this._cardStyle();
    if (this._cardEl.getAttribute("style") !== style) {
      if (style) this._cardEl.setAttribute("style", style);
      else this._cardEl.removeAttribute("style");
    }

    const tickerHtml = this._renderTicker(locale, lang);
    if (tickerHtml !== this._lastTickerHtml) {
      const position = this._tickerIds === this._lastTickerIds ? tickerAnimation(this._tickerHostEl)?.currentTime : null;
      this._lastTickerIds = this._tickerIds;
      this._lastTickerHtml = tickerHtml;
      this._tickerHostEl.innerHTML = tickerHtml;
      const animation = position ? tickerAnimation(this._tickerHostEl) : null;
      if (animation) animation.currentTime = position;
    }

    const iconInTicker = Boolean(cfg.show_ticker && cfg.title_icon && tickerHtml);
    this._headerEl.style.fontSize = `${Number(cfg.title_font_size) || 1.1}em`;
    this._setHtml(this._headerEl, `${iconInTicker ? "" : this._titleIconHtml()}<span>${esc(cfg.title)}</span>`);
    this._headerEl.classList.toggle("tappable", Boolean(cfg.tap_action?.action && cfg.tap_action.action !== "none"));

    this._searchEl.hidden = !cfg.show_search;
    this._searchInputEl.placeholder = this._t("search");
    this._searchInputEl.setAttribute("aria-label", this._t("search"));
    this._clearSearchEl.hidden = !this._searchInputEl.value;
    this._clearSearchEl.title = this._t("clear_search");
    this._clearSearchEl.setAttribute("aria-label", this._t("clear_search"));

    const filterable = new Set([
      ...(cfg.show_unacknowledged ? outstanding : []),
      ...(cfg.show_history ? history : []),
    ]);
    this._setHtml(this._filterHostEl, this._renderChips(this._applySearch([...filterable])));

    this._scrollAreaEl.hidden = !cfg.show_unacknowledged && !cfg.show_history;
    this._updateSection(this._sections.unacknowledged, {
      shown: cfg.show_unacknowledged,
      label: `${this._t("unacknowledged")}${unacknowledged.length ? ` (${unacknowledged.length})` : ""}`,
      actionHtml: unacknowledged.length > 1
        ? `<button class="text-button" data-ack-all>${esc(this._t("acknowledge_all"))}</button>`
        : "",
      rows: rows("unacknowledged", unacknowledged),
      emptyText: this._t("nothing"),
    });
    this._updateSection(this._sections.history, {
      shown: cfg.show_history,
      label: this._t("history"),
      actionHtml: cfg.show_clear_history && historyItems.length && !this._isFiltered()
        ? `<button class="clear-history" data-clear-history>${esc(this._t("clear_history"))}</button>`
        : "",
      rows: rows("history", shownHistory),
      emptyText: this._t("nothing"),
    });
    this._rowCache = nextCache;

    this._setHtml(this._lightboxHostEl, this._renderLightbox());

    if (lazy && this._moreInView && (shownHistory.length < historyItems.length || !this._historyExhausted)) {
      setTimeout(() => this._loadMore(), 0);
    }
  }

  _build() {
    this.shadowRoot.innerHTML = `<style>${OVERVIEW_STYLES}</style>
      <ha-card>
        <div class="ticker-host"></div>
        <div class="card-header"></div>
        <div class="search" hidden>
          <ha-icon icon="mdi:magnify"></ha-icon>
          <input type="search" autocomplete="off" />
          <button type="button" class="icon-button" data-clear-search hidden><ha-icon icon="mdi:close"></ha-icon></button>
        </div>
        <div class="filter-host"></div>
        <div class="scroll-area"></div>
      </ha-card>
      <div class="lightbox-host"></div>`;
    this._built = true;
    this._cardEl = this.shadowRoot.querySelector("ha-card");
    this._tickerHostEl = this.shadowRoot.querySelector(".ticker-host");
    this._headerEl = this.shadowRoot.querySelector(".card-header");
    this._filterHostEl = this.shadowRoot.querySelector(".filter-host");
    this._searchEl = this.shadowRoot.querySelector(".search");
    this._searchInputEl = this._searchEl.querySelector("input");
    this._clearSearchEl = this._searchEl.querySelector("[data-clear-search]");
    this._searchInputEl.addEventListener("input", () => this._setSearch(this._searchInputEl.value));
    this._scrollAreaEl = this.shadowRoot.querySelector(".scroll-area");
    this._lightboxHostEl = this.shadowRoot.querySelector(".lightbox-host");
    this._sections = { unacknowledged: this._buildSection(), history: this._buildSection() };
    this._headerEl.addEventListener("click", () => {
      if (this._config?.tap_action?.action) handleTapAction(this, this._hass, this._config.tap_action);
    });
    if (typeof IntersectionObserver !== "undefined") {
      this._observer = new IntersectionObserver((entries) => {
        this._moreInView = entries.some((entry) => entry.isIntersecting);
        if (this._moreInView) this._loadMore();
      });
      this._observer.observe(this._sections.history.more);
    }
  }

  static getStubConfig() {
    return {
      title: "Notifications",
      title_icon: null,
      title_font_size: 1.1,
      title_icon_size: 24,
      title_icon_color: null,
      title_icon_background: null,
      language: "auto",
      show_unacknowledged: true,
      show_history: true,
      show_channel: true,
      show_labels: true,
      show_importance: true,
      show_clear_history: true,
      show_delete_button: true,
      show_acknowledged_by: false,
      show_snooze_button: false,
      snooze_minutes: 60,
      show_search: false,
      show_channel_chips: false,
      show_label_chips: false,
      show_source_chips: false,
      image_display_mode: "thumbnail",
      history_channels: [],
      history_channels_mode: "include",
      history_min_importance: "low",
      show_ticker: false,
      ticker_limit: 10,
      ticker_font_size: 0.85,
      ticker_speed: 1,
      max_items: 50,
      page_size: 25,
      card_height: null,
      card_background_color: null,
      card_border_radius: null,
      card_border_color: null,
      card_border_width: null,
      tap_action: { action: "none" },
    };
  }

  static getConfigElement() {
    return document.createElement(`${CARD_TAG}-editor`);
  }
}

class SentinelOverviewCardEditor extends HTMLElement {
  constructor() {
    super();
    this._api = new SentinelApi();
    this._sentinelConfig = null;
  }

  setConfig(config) {
    this._config = migrateConfig(config);
    this._updateForm();
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    this._api.hass = hass;
    if (first) this._loadConfig();
    this._updateForm();
  }

  async _loadConfig() {
    try {
      this._sentinelConfig = await this._api.config();
      this._updateForm();
    } catch (err) {
      console.error(`${CARD_TAG}-editor: failed to load channels`, err);
    }
  }

  connectedCallback() {
    if (!this._form) {
      this._form = document.createElement("ha-form");
      this._form.computeLabel = (item) => this._label(item.name);
      this._form.addEventListener("value-changed", (ev) => {
        ev.stopPropagation();
        this._config = ev.detail.value;
        this.dispatchEvent(
          new CustomEvent("config-changed", { detail: { config: this._config }, bubbles: true, composed: true })
        );
      });
      this.appendChild(this._form);

      const versionEl = document.createElement("div");
      versionEl.textContent = `Sentinel Overview Card v${CARD_VERSION}`;
      versionEl.style.cssText = "text-align: right; font-size: 0.75em; opacity: 0.5; padding: 4px 2px 0;";
      this.appendChild(versionEl);
    }
    this._updateForm();
  }

  _label(name) {
    for (const [prefix, suffix] of [
      [CHANNEL_IMPORTANCE_PREFIX, "minimum importance"],
      [CHANNEL_LABELS_PREFIX, "labels (empty = all)"],
    ]) {
      if (name.startsWith(prefix)) {
        const key = name.slice(prefix.length);
        const option = channelOptions(this._sentinelConfig).find((o) => o.value === key);
        return `${option ? option.label : key}: ${suffix}`;
      }
    }
    return SentinelOverviewCardEditor.LABELS[name] || name;
  }

  _schema() {
    const importanceOptions = IMPORTANCE_LEVELS.map((value) => ({ value, label: STRINGS.en.importance[value] }));
    const select = (options, extra = {}) => ({ select: { options, ...extra } });

    const selectedChannels = (this._config?.history_channels_mode || "include") !== "exclude"
      ? (this._config?.history_channels || [])
      : [];
    const perChannelFields = selectedChannels.flatMap((key) => {
      const fields = [
        {
          name: `${CHANNEL_IMPORTANCE_PREFIX}${key}`,
          selector: select([{ value: "", label: "(use global default)" }, ...importanceOptions]),
        },
      ];
      const labels = labelOptions(this._sentinelConfig, key);
      if (labels.length) {
        fields.push({
          name: `${CHANNEL_LABELS_PREFIX}${key}`,
          selector: select(labels, { multiple: true, custom_value: true }),
        });
      }
      return fields;
    });

    return [
      { name: "title", selector: { text: {} } },
      { name: "title_icon", selector: { icon: {} } },
      { name: "title_font_size", selector: { number: { min: 0.5, max: 3, step: 0.05, mode: "box" } } },
      {
        name: "title_icon_size",
        selector: { number: { min: 12, max: 64, step: 1, mode: "box", unit_of_measurement: "px" } },
      },
      { name: "title_icon_color", selector: { text: {} } },
      { name: "title_icon_background", selector: { text: {} } },
      {
        name: "language",
        selector: select([
          { value: "auto", label: "Automatic (match Home Assistant)" },
          { value: "en", label: "English" },
          { value: "no", label: "Norsk" },
        ]),
      },
      { name: "show_unacknowledged", selector: { boolean: {} } },
      { name: "show_history", selector: { boolean: {} } },
      { name: "show_channel", selector: { boolean: {} } },
      { name: "show_labels", selector: { boolean: {} } },
      { name: "show_importance", selector: { boolean: {} } },
      { name: "show_clear_history", selector: { boolean: {} } },
      { name: "show_delete_button", selector: { boolean: {} } },
      { name: "show_acknowledged_by", selector: { boolean: {} } },
      { name: "show_snooze_button", selector: { boolean: {} } },
      ...(this._config?.show_snooze_button
        ? [
            {
              name: "snooze_minutes",
              selector: { number: { min: 1, max: 10080, mode: "box", unit_of_measurement: "min" } },
            },
          ]
        : []),
      { name: "show_search", selector: { boolean: {} } },
      { name: "show_channel_chips", selector: { boolean: {} } },
      { name: "show_label_chips", selector: { boolean: {} } },
      { name: "show_source_chips", selector: { boolean: {} } },
      {
        name: "image_display_mode",
        selector: select([
          { value: "thumbnail", label: "Thumbnail to the left" },
          { value: "full", label: "Full-size, under the notification" },
          { value: "none", label: "Do not display" },
        ]),
      },
      {
        name: "history_channels_mode",
        selector: select([
          { value: "include", label: "Show only selected channels" },
          { value: "exclude", label: "Hide selected channels" },
        ]),
      },
      {
        name: "history_channels",
        selector: select(channelOptions(this._sentinelConfig), { multiple: true, custom_value: true }),
      },
      { name: "history_min_importance", selector: select(importanceOptions) },
      ...perChannelFields,
      { name: "show_ticker", selector: { boolean: {} } },
      { name: "ticker_limit", selector: { number: { min: 1, max: 500, mode: "box" } } },
      { name: "ticker_font_size", selector: { number: { min: 0.5, max: 3, step: 0.05, mode: "box" } } },
      { name: "ticker_speed", selector: { number: { min: 0.25, max: 4, step: 0.25, mode: "box" } } },
      { name: "max_items", selector: { number: { min: 1, max: 2000, mode: "box" } } },
      { name: "page_size", selector: { number: { min: 5, max: 200, mode: "box" } } },
      {
        name: "card_height",
        selector: { number: { min: 60, max: 2000, step: 10, mode: "box", unit_of_measurement: "px" } },
      },
      { name: "card_background_color", selector: { text: {} } },
      {
        name: "card_border_radius",
        selector: { number: { min: 0, max: 100, step: 1, mode: "box", unit_of_measurement: "px" } },
      },
      { name: "card_border_color", selector: { text: {} } },
      {
        name: "card_border_width",
        selector: { number: { min: 0, max: 20, step: 1, mode: "box", unit_of_measurement: "px" } },
      },
      { name: "tap_action", selector: { ui_action: {} } },
    ];
  }

  _updateForm() {
    if (!this._form || !this._config) return;
    this._form.hass = this._hass;
    const schema = this._schema();
    const schemaJson = JSON.stringify(schema);
    if (schemaJson !== this._schemaJson) {
      this._schemaJson = schemaJson;
      this._form.schema = schema;
    }
    this._form.data = this._config;
  }
}

SentinelOverviewCardEditor.LABELS = {
  title: "Title",
  title_icon: "Title icon",
  title_font_size: "Title font size (em)",
  title_icon_size: "Title icon size (px)",
  title_icon_color: "Title icon color (CSS color, blank = theme text color)",
  title_icon_background: "Title icon backdrop (CSS color, blank = none)",
  language: "Language",
  show_unacknowledged: "Show unacknowledged section",
  show_history: "Show history section",
  show_channel: "Show channel on each notification",
  show_labels: "Show labels on each notification",
  show_importance: "Show importance on each notification",
  show_clear_history: "Show \"Clear\" button on the History section",
  show_delete_button: "Show delete button on history rows",
  show_acknowledged_by: "Show who acknowledged each notification",
  show_snooze_button: "Show snooze button on unacknowledged notifications",
  snooze_minutes: "Snooze for (minutes)",
  show_search: "Show search field at the top",
  show_channel_chips: "Show channel filter chips at the top",
  show_label_chips: "Show label filter chips at the top",
  show_source_chips: "Show source filter chips at the top",
  image_display_mode: "Image display mode",
  history_channels_mode: "Channel filter mode for History + ticker",
  history_channels: "Channels for History + ticker (empty = no filter; suggests configured channels)",
  history_min_importance: "Minimum importance for History + ticker",
  show_ticker: "Show scrolling ticker",
  ticker_limit: "Ticker: max items (separate from \"Max records fetched\" below)",
  ticker_font_size: "Ticker: font size (em)",
  ticker_speed: "Ticker: scroll speed (x)",
  max_items: "Max records fetched (History; ticker uses its own limit above)",
  page_size: "Rows shown at a time (more load while scrolling)",
  card_height: "Card height (px, blank = auto)",
  card_background_color: "Card background color override (CSS color, blank = theme default)",
  card_border_radius: "Card corner radius override (px, blank = theme default)",
  card_border_color: "Card border color override (CSS color, blank = theme default)",
  card_border_width: "Card border width override (px, blank = theme default)",
  tap_action: "Tap action (title/icon row)",
};

defineElement(CARD_TAG, SentinelOverviewCard);
defineElement(`${CARD_TAG}-editor`, SentinelOverviewCardEditor);

window.customCards = window.customCards || [];
window.customCards.push({
  type: CARD_TAG,
  name: "Sentinel Overview Card",
  description: "Sentinel notification history and unacknowledged notifications, filterable by channel, label and source.",
});

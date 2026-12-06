"use client";
import { useEffect, useId, useState } from "react";
import {
  CircleAlert,
  ExternalLink,
  Plus,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import {
  launchpads as routes,
  type Draft,
  type LaunchpadId as RouteId,
} from "@/lib/studio";
import { venueLogo } from "@/lib/feed-venues";
import {
  fieldGroups,
  routeIssue,
  routePayload,
  sources,
  type LaunchSettings,
} from "@/lib/launch-settings";
import {
  displayTier,
  type MontraOption,
  type MontraSettings,
} from "@/lib/montra-settings";

export function LaunchpadLogo({ id }: { id: RouteId }) {
  return (
    <span className={"launchpad-logo " + id} aria-hidden="true">
      <img src={venueLogo(id)} alt="" width="36" height="36" />
    </span>
  );
}
const nameOf = (id: RouteId) => routes.find((r) => r.id === id)!.name;
const statusOf = (id: RouteId) =>
  id === "bankr" ? "Mainnet · Bankr account" : "Mainnet · EVM wallet";
const addressLabel = (s: string) => s.slice(0, 6) + "…" + s.slice(-4);
function TextField({
  label,
  value,
  onChange,
  hint,
  numeric = false,
  placeholder,
  maxLength = 250,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  hint?: string;
  numeric?: boolean;
  placeholder?: string;
  maxLength?: number;
}) {
  const hintId = useId();
  return (
    <label className="setting-field">
      <span>{label}</span>
      <input
        aria-label={label}
        aria-describedby={hint ? hintId : undefined}
        inputMode={numeric ? "decimal" : "text"}
        autoComplete="off"
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
      {hint && <small id={hintId}>{hint}</small>}
    </label>
  );
}
function Choice({
  label,
  value,
  onChange,
  options,
  hint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  hint?: string;
}) {
  const hintId = useId();
  return (
    <label className="setting-field">
      <span>{label}</span>
      <select
        aria-label={label}
        aria-describedby={hint ? hintId : undefined}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {hint && <small id={hintId}>{hint}</small>}
    </label>
  );
}
export function useMontraOptions(enabled: boolean) {
  const [options, setOptions] = useState<MontraOption[]>([]),
    [status, setStatus] = useState<"loading" | "ready" | "error">("loading"),
    [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setStatus("loading");
    fetch("/api/montra", { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw Error();
        const d = (await res.json()) as { options: MontraOption[] };
        if (!d.options?.length) throw Error();
        setOptions(d.options);
        setStatus("ready");
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus("error");
      });
    return () => controller.abort();
  }, [enabled, retry]);
  return { options, status, reload: () => setRetry((n) => n + 1) };
}
type Catalog = ReturnType<typeof useMontraOptions>;
function MontraEditor({
  s,
  update,
  menu,
}: {
  s: MontraSettings;
  update: (s: MontraSettings) => void;
  menu: Catalog;
}) {
  const row = menu.options.find((r) => r.id === s.configId);
  const set = <K extends keyof MontraSettings>(
    key: K,
    value: MontraSettings[K],
  ) => update({ ...s, [key]: value });
  const byAsset = menu.options.filter((r) => r.quote === row?.quote);
  const choose = (rows: MontraOption[]) => {
    const next =
      rows.find((r) => r.fee === row?.fee && r.seconds === row?.seconds) ??
      rows.find((r) => r.seconds === row?.seconds) ??
      rows.find((r) => r.seconds === 0) ??
      rows[0];
    if (next) set("configId", next.id);
  };
  const mode = [
    { value: "creator", label: "Creator wallet" },
    { value: "wallet", label: "Another wallet" },
    { value: "holders", label: "All holders" },
    { value: "split", label: "Split across recipients" },
  ];
  return (
    <>
      <div className="setting-group">
        <h4>Market and supply</h4>
        {menu.status === "ready" ? (
          <div className="setting-grid">
            <Choice
              label="Quote asset"
              value={row?.quote ?? ""}
              options={[
                ...(!row
                  ? [{ value: "", label: "Select an active pair" }]
                  : []),
                ...Array.from(
                  new Map(
                    menu.options.map((r) => [
                      r.quote,
                      { value: r.quote, label: r.symbol },
                    ]),
                  ).values(),
                ),
              ]}
              onChange={(value) =>
                choose(menu.options.filter((r) => r.quote === value))
              }
            />
            {row && (
              <>
                <Choice
                  label="Trading fee"
                  value={String(row.fee)}
                  options={Array.from(new Set(byAsset.map((r) => r.fee)))
                    .sort((a, b) => a - b)
                    .map((v) => ({ value: String(v), label: v + "%" }))}
                  onChange={(v) =>
                    choose(byAsset.filter((r) => r.fee === Number(v)))
                  }
                />
                <Choice
                  label="Temporary buy fee (anti-sniping)"
                  hint="During this period, the buy fee falls from its starting rate to the trading fee. Sales and the creator’s opening buy use the trading fee."
                  value={String(row.seconds)}
                  options={byAsset
                    .filter((r) => r.fee === row.fee)
                    .sort((a, b) => a.seconds - b.seconds)
                    .map((r) => ({
                      value: String(r.seconds),
                      label: r.seconds
                        ? r.early + "% initially · " + r.seconds + " seconds"
                        : "Off",
                    }))}
                  onChange={(v) =>
                    choose(
                      byAsset.filter(
                        (r) => r.fee === row.fee && r.seconds === Number(v),
                      ),
                    )
                  }
                />
              </>
            )}
          </div>
        ) : (
          <div className="catalog-feedback" role="status">
            {menu.status === "loading"
              ? "Loading Montra’s current configurations…"
              : "Montra’s configuration list is unavailable."}
            {menu.status === "error" && (
              <button type="button" className="text-btn" onClick={menu.reload}>
                Reload
              </button>
            )}
          </div>
        )}
        {menu.status === "ready" && !row && (
          <p className="setting-warning">
            Configuration #{s.configId} is no longer available. Choose an active
            pair.
          </p>
        )}
        <TextField
          label="Token supply"
          numeric
          value={s.supply}
          maxLength={16}
          onChange={(v) => set("supply", v)}
          hint="1 billion to 1 quadrillion whole tokens."
        />
      </div>
      <div className="setting-group">
        <h4>Creator fees</h4>
        <Choice
          label="Fee destination"
          value={s.destination}
          options={mode}
          onChange={(v) =>
            set("destination", v as MontraSettings["destination"])
          }
        />
        {s.destination === "wallet" && (
          <TextField
            label="Recipient address"
            value={s.wallet}
            onChange={(v) => set("wallet", v)}
            placeholder="0x…"
            maxLength={64}
          />
        )}
        {s.destination === "split" && (
          <>
            <p className="setting-help">
              Split 100% across 2–4 recipients. Enter holders to allocate one
              share to token holders.
            </p>
            {s.splits.map((r, i) => (
              <div className="split-row" key={i}>
                <TextField
                  label={"Recipient " + (i + 1)}
                  value={r.address}
                  placeholder="0x… or holders"
                  onChange={(address) =>
                    set(
                      "splits",
                      s.splits.map((x, j) => (i === j ? { ...x, address } : x)),
                    )
                  }
                />
                <TextField
                  label={"Share " + (i + 1) + " (%)"}
                  numeric
                  value={r.percent}
                  maxLength={3}
                  onChange={(percent) =>
                    set(
                      "splits",
                      s.splits.map((x, j) => (i === j ? { ...x, percent } : x)),
                    )
                  }
                />
                {s.splits.length > 2 && (
                  <button
                    type="button"
                    className="icon-action"
                    aria-label={"Remove recipient " + (i + 1)}
                    onClick={() =>
                      set(
                        "splits",
                        s.splits.filter((_, j) => j !== i),
                      )
                    }
                  >
                    <Trash2 size={16} />
                  </button>
                )}
              </div>
            ))}
            {s.splits.length < 4 && (
              <button
                type="button"
                className="outline sm"
                onClick={() =>
                  set("splits", [...s.splits, { address: "", percent: "" }])
                }
              >
                <Plus size={14} />
                Add recipient
              </button>
            )}
          </>
        )}
      </div>
      <div className="setting-group">
        <h4>Opening buy</h4>
        <div className="setting-grid">
          <TextField
            label="Creator purchase (HYPE)"
            numeric
            value={s.buy}
            onChange={(v) => set("buy", v)}
            hint="Enter 0 to skip the purchase. Studio supports opening buys for HYPE pairs."
          />
          {(s.buy !== "0" || s.minOut !== "0") && (
            <TextField
              label="Minimum tokens received"
              numeric
              value={s.minOut}
              onChange={(v) => set("minOut", v)}
              hint="The transaction reverts if the output falls below this amount."
            />
          )}
        </div>
      </div>
      <details className="social-settings">
        <summary>Token social links</summary>
        <div className="setting-grid">
          {(["twitter", "telegram", "discord"] as const).map((key) => (
            <TextField
              key={key}
              label={
                key === "twitter"
                  ? "X / Twitter"
                  : key === "telegram"
                    ? "Telegram"
                    : "Discord"
              }
              value={s[key]}
              onChange={(v) => set(key, v)}
              placeholder="https://…"
            />
          ))}
        </div>
      </details>
    </>
  );
}

export function SettingsEditor({
  p,
  update,
  disabled,
  menu,
}: {
  p: Draft;
  update: (s: LaunchSettings) => void;
  disabled: boolean;
  menu: Catalog;
}) {
  const [tab, setTab] = useState<RouteId | null>(null);
  if (!p.selected.length) return null;
  const active = tab && p.selected.includes(tab) ? tab : p.selected[0];
  const option = menu.options.find((x) => x.id === p.settings.montra.configId);
  const issue = routeIssue(active, p, option);
  const values: Record<string, string> =
    active === "montra" ? {} : p.settings[active];
  const setField = (key: string, value: string) =>
    update({
      ...p.settings,
      [active]: { ...p.settings[active], [key]: value },
    });
  return (
    <section className="settings-box" aria-label="Launchpad settings">
      <div className="settings-title">
        <SlidersHorizontal size={17} />
        <h3>Launchpad settings</h3>
      </div>
      <div className="settings-tabs" aria-label="Select settings">
        {p.selected.map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={id === active}
            onClick={() => setTab(id)}
          >
            <LaunchpadLogo id={id} />
            {nameOf(id)}
          </button>
        ))}
      </div>
      <header className="settings-head">
        <h4>Settings {nameOf(active)}</h4>
        <span className="route-mode">{statusOf(active)}</span>
      </header>
      <fieldset disabled={disabled}>
        {active === "montra" ? (
          <MontraEditor
            s={p.settings.montra}
            menu={menu}
            update={(montra) => update({ ...p.settings, montra })}
          />
        ) : (
          <div className="setting-grid">
            {fieldGroups[active]
              .filter((f) => !f.when || values[f.when.key] === f.when.value)
              .map((f) =>
                f.kind === "select" ? (
                  <Choice
                    key={f.key}
                    label={f.label}
                    value={values[f.key]}
                    onChange={(v) => setField(f.key, v)}
                    options={[...(f.options ?? [])]}
                    hint={f.hint}
                  />
                ) : (
                  <TextField
                    key={f.key}
                    label={f.label}
                    value={values[f.key]}
                    maxLength={
                      active === "elysio" && f.key === "logoUrl" ? 300 : 250
                    }
                    numeric={f.kind === "number"}
                    onChange={(v) => setField(f.key, v)}
                    hint={f.hint}
                  />
                ),
              )}
          </div>
        )}
      </fieldset>
      {issue && (
        <p className="setting-warning" role="status">
          <CircleAlert size={15} />
          {issue}
        </p>
      )}
      <a
        className="official-link"
        href={sources[active]}
        target="_blank"
        rel="noreferrer"
      >
        Documentation for {nameOf(active)} <ExternalLink size={12} />
      </a>
    </section>
  );
}
export function RouteReview({
  id,
  p,
  menu,
}: {
  id: RouteId;
  p: Draft;
  menu: Catalog;
}) {
  const values: Record<string, string> = id === "montra" ? {} : p.settings[id];
  const s = p.settings.montra,
    row = p.simulation?.montra ?? menu.options.find((r) => r.id === s.configId);
  const rows: { label: string; value: string }[] =
    id === "montra"
      ? [
          {
            label: "Market",
            value: row ? displayTier(row) : "Configuration #" + s.configId,
          },
          { label: "Supply", value: Number(s.supply).toLocaleString("en-US") },
          {
            label: "Fee destination",
            value:
              s.destination === "split"
                ? s.splits
                    .map(
                      (r) =>
                        (r.address === "holders"
                          ? "Holder"
                          : addressLabel(r.address)) +
                        " " +
                        r.percent +
                        "%",
                    )
                    .join(" · ")
                : s.destination === "holders"
                  ? "All holders"
                  : s.destination === "wallet"
                    ? s.wallet
                    : "Creator wallet",
          },
          { label: "Opening buy", value: s.buy + " HYPE" },
          ...(Number(s.buy) > 0
            ? [{ label: "Minimum received", value: s.minOut + " " + p.ticker }]
            : []),
          ...(["twitter", "telegram", "discord"] as const)
            .filter((k) => s[k])
            .map((k) => ({ label: k, value: s[k] })),
        ]
      : fieldGroups[id]
          .filter(
            (f) =>
              (!f.when || values[f.when.key] === f.when.value) &&
              values[f.key] !== "",
          )
          .map((f) => ({
            label: f.label,
            value:
              f.options?.find((o) => o.value === values[f.key])?.label ??
              values[f.key],
          }));
  let json = "";
  try {
    if (!routeIssue(id, p, row))
      json = JSON.stringify(
        routePayload(id, p),
        (_, v) =>
          typeof v === "bigint"
            ? v.toString()
            : typeof v === "string" && v.startsWith("data:image/")
              ? "(logo saved in the draft)"
              : v,
        2,
      );
  } catch {
    /* Editable drafts may still be incomplete. */
  }
  return (
    <details className="route-review">
      <summary>
        <LaunchpadLogo id={id} />
        <span>
          <b>{nameOf(id)}</b>
          <small>{routes.find((r) => r.id === id)?.chain}</small>
        </span>
        <span className="route-mode">{statusOf(id)}</span>
      </summary>
      <dl>
        {rows.map((r, i) => (
          <div key={i}>
            <dt>{r.label}</dt>
            <dd>{r.value}</dd>
          </div>
        ))}
      </dl>
      {json && (
        <details className="payload">
          <summary>Launch parameters for {nameOf(id)}</summary>
          <pre>{json}</pre>
        </details>
      )}
    </details>
  );
}

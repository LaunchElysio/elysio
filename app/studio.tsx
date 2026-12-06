"use client";
import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import {
  Blocks,
  BookOpen,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronLeft,
  CircleHelp,
  Copy,
  FlaskConical,
  FolderOpen,
  ImagePlus,
  Layers3,
  LoaderCircle,
  Plus,
  Rocket,
  Save,
  ScanLine,
  Search,
  Wallet,
  X,
} from "lucide-react";
import {
  blank,
  launchpads as routes,
  profileIssue,
  type Draft,
  type Project,
  type LaunchpadId as RouteId,
} from "@/lib/studio";
import {
  LaunchpadLogo,
  SettingsEditor,
  RouteReview,
  useMontraOptions,
} from "./route-settings";
import { routeIssue } from "@/lib/launch-settings";
import { MainnetPanel } from "./mainnet-panel";
import { requestSiteTour, useSiteTourOpen } from "./site-tour";
import { LaunchNotice } from "./launch-notice";
import type { LaunchRecord } from "@/lib/mainnet";
import { injectedProvider } from "@/lib/browser-wallet";
import { ConsoleHeader } from "./market-header";
import { StudioMedallion } from "./studio-medallion";
import "./studio-console.css";

type Provider = {
  request: (o: { method: string; params?: unknown[] }) => Promise<any>;
  on?: (s: string, callback: (x: any) => void) => void;
  removeListener?: (s: string, callback: (x: any) => void) => void;
};
type Screen = "studio" | "projects";
type Modal = "help" | "wallet" | null;

const fmt = (t: number) =>
  new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(t);
const short = (s: string) => s.slice(0, 6) + "…" + s.slice(-4);
const itemLabels = ["Token profile", "Launchpad", "Review"];
const networkName = (id: string) => routes.find((r) => r.id === id)?.name ?? id;
const eth = () => injectedProvider() as Provider | undefined;
function errMsg(e: unknown) {
  return e instanceof Error ? e.message : "Request failed. Please try again.";
}
async function request<T = Record<string, never>>(url: string, body?: unknown) {
  const res = await fetch(url, {
    credentials: "same-origin",
    cache: "no-store",
    ...(body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
  });
  const d = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok)
    throw Error(d.error ?? "The service is unavailable. Please try again.");
  return d;
}
function Pill({
  children,
  green = false,
}: {
  children: React.ReactNode;
  green?: boolean;
}) {
  return <span className={"pill" + (green ? " green" : "")}>{children}</span>;
}
function Preview({ p }: { p: Draft }) {
  return (
    <section className="token-monitor" aria-label="Live token preview">
      <div className="monitor-stage">
        <StudioMedallion logo={p.logo} />
        <span className="monitor-label">
          <ScanLine size={14} /> Token preview
        </span>
      </div>
      <div className="monitor-caption">
        <span className="monitor-symbol">${p.ticker || "TICKER"}</span>
        <strong>{p.name.trim() || "Token name"}</strong>
      </div>
    </section>
  );
}
async function readLogo(file: File) {
  if (
    !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
    file.size > 2 * 1024 * 1024
  )
    throw Error("Choose a PNG, JPG, or WebP file up to 2 MB.");
  const img = await createImageBitmap(file);
  try {
    const w = Math.min(384, img.width),
      h = Math.min(384, img.height),
      side = Math.min(img.width, img.height),
      c = document.createElement("canvas");
    c.width = c.height = Math.min(384, Math.max(w, h));
    const ctx = c.getContext("2d");
    if (!ctx) throw Error("The logo could not be read.");
    ctx.drawImage(
      img,
      (img.width - side) / 2,
      (img.height - side) / 2,
      side,
      side,
      0,
      0,
      c.width,
      c.height,
    );
    const url = c.toDataURL("image/webp", 0.85);
    if (url.length > 240000) throw Error("The logo is still too large.");
    return url;
  } finally {
    img.close();
  }
}
export default function Studio({
  initialScreen = "studio",
  initialLaunchpad,
  ownerAddress,
  ownerId,
}: {
  initialScreen?: Screen;
  initialLaunchpad?: RouteId;
  ownerAddress: string;
  ownerId: string;
}) {
  const tourOpen = useSiteTourOpen();
  const [screen, setScreen] = useState<Screen>(initialScreen),
    [step, setStep] = useState(0),
    [modal, setModal] = useState<Modal>(null);
  const [projects, setProjects] = useState<Project[]>([]),
    [attempts, setAttempts] = useState<LaunchRecord[]>([]);
  const [p, setP] = useState<Draft>(() => {
      const draft = blank();
      if (initialLaunchpad) draft.selected = [initialLaunchpad];
      return draft;
    }),
    [active, setActive] = useState<string | null>(null),
    [revision, setRevision] = useState(0),
    [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(""),
    [issue, setIssue] = useState(""),
    [toast, setToast] = useState(""),
    [search, setSearch] = useState("");
  const [editorKey, setEditorKey] = useState(0),
    [gmgnConfigured, setGmgnConfigured] = useState(false);
  const [wallet, setWallet] = useState(""),
    [chain, setChain] = useState(""),
    [connection, setConnection] = useState("");
  const [loading, setLoading] = useState(true),
    [serverOk, setServerOk] = useState(true),
    [drag, setDrag] = useState(false);
  const upload = useRef<HTMLInputElement>(null),
    modalEl = useRef<HTMLDialogElement>(null),
    locked = useRef(false),
    editor = useRef<HTMLElement>(null),
    previousView = useRef({ screen: initialScreen, step: 0 }),
    restore = useRef<HTMLElement | null>(null);
  const montraMenu = useMontraOptions(
    p.selected.includes("montra") && screen === "studio",
  );
  function configurationIssue() {
    const option = montraMenu.options.find(
      (o) => o.id === p.settings.montra.configId,
    );
    for (const id of p.selected) {
      if (id === "montra" && montraMenu.status === "ready" && !option)
        return "This Montra configuration is no longer active. Choose an available pair.";
      const msg = routeIssue(id, p, option);
      if (msg) return networkName(id) + " · " + msg;
    }
    return "";
  }
  const attempt = attempts.find(
    (x) => x.project === active && !["prepared", "failed"].includes(x.state),
  );
  const refresh = useCallback(async () => {
    const d = await request<{
      projects: Project[];
      launches: LaunchRecord[];
      gmgnConfigured: boolean;
    }>("/api/projects");
    setProjects(d.projects);
    setAttempts(d.launches);
    setGmgnConfigured(d.gmgnConfigured);
    setServerOk(true);
    return d;
  }, []);
  useEffect(() => {
    refresh()
      .catch((e) => {
        setServerOk(false);
        setIssue(errMsg(e));
      })
      .finally(() => setLoading(false));
  }, [refresh]);
  useEffect(() => {
    const previous = previousView.current;
    previousView.current = { screen, step };
    if (previous.screen !== screen) {
      const url = new URL(window.location.href);
      if (screen === "projects") url.searchParams.set("view", "projects");
      else url.searchParams.delete("view");
      window.history.replaceState(window.history.state, "", url);
      window.scrollTo({ top: 0, behavior: "instant" });
    } else if (
      previous.step !== step &&
      editor.current &&
      editor.current.getBoundingClientRect().top < 42
    ) {
      editor.current.scrollIntoView({
        block: "start",
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
      });
    }
  }, [screen, step]);
  useEffect(() => {
    const provider = eth();
    if (!provider) return;
    const accounts = (a: string[]) => {
      setWallet(a?.[0] ?? "");
    };
    const net = (v: string) => {
      setChain(v);
    };
    provider
      .request({ method: "eth_accounts" })
      .then(accounts)
      .catch(() => {});
    provider
      .request({ method: "eth_chainId" })
      .then(net)
      .catch(() => {});
    provider.on?.("accountsChanged", accounts);
    provider.on?.("chainChanged", net);
    return () => {
      provider.removeListener?.("accountsChanged", accounts);
      provider.removeListener?.("chainChanged", net);
    };
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 4300);
    return () => clearTimeout(t);
  }, [toast]);
  useEffect(() => {
    if (modal) {
      restore.current = document.activeElement as HTMLElement;
      modalEl.current?.showModal();
    } else {
      modalEl.current?.close();
      restore.current?.focus();
    }
  }, [modal]);
  useEffect(() => {
    if (!dirty) return;
    const leave = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, [dirty]);
  const shown = useMemo(
    () =>
      projects.filter((x) =>
        (x.profile.name + " " + x.profile.ticker)
          .toLowerCase()
          .includes(search.toLowerCase()),
      ),
    [projects, search],
  );
  function change(k: keyof Draft, v: Draft[keyof Draft]) {
    if (attempt) return;
    setP((old) => ({ ...old, [k]: v, simulation: null }));
    setDirty(true);
    setIssue("");
  }
  function openProject(x: Project) {
    if (locked.current) return;
    if (
      dirty &&
      !confirm("Open another project and discard your unsaved changes?")
    )
      return;
    setEditorKey((n) => n + 1);
    setActive(x.id);
    setRevision(x.revision);
    setP(x.profile);
    setDirty(false);
    setIssue("");
    setStep(
      x.profile.simulation ||
        attempts.some(
          (a) =>
            a.project === x.id && !["prepared", "failed"].includes(a.state),
        )
        ? 2
        : 0,
    );

    setScreen("studio");
  }
  function newDraft() {
    if (locked.current) return;
    if (
      dirty &&
      !confirm("Start a new draft and discard your unsaved changes?")
    )
      return;
    setEditorKey((n) => n + 1);
    setActive(null);
    setRevision(0);
    setP(blank());
    setDirty(false);
    setStep(0);

    setIssue("");
    setScreen("studio");
  }
  async function task(label: string, fn: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(label);
    setIssue("");
    try {
      await fn();
    } catch (e) {
      setIssue(errMsg(e));
    } finally {
      setBusy("");
      locked.current = false;
    }
  }
  async function save(profile = p) {
    if (!profile.name.trim())
      throw Error("Name your token before saving the draft.");
    const key = active ?? crypto.randomUUID();
    const d = await request<Project>("/api/projects", {
      id: key,
      revision,
      profile,
    });
    setActive(key);
    setRevision(d.revision);
    setDirty(false);
    setProjects((prev) => [d, ...prev.filter((x) => x.id !== key)]);
    return d;
  }
  function move(n: number) {
    if (n > 0 && profileIssue(p)) {
      setIssue(profileIssue(p));
      setStep(0);
      return;
    }
    if (n === 2 && !p.selected.length) {
      setIssue("Select at least one launchpad.");
      setStep(1);
      return;
    }
    if (n === 2) {
      const problem = configurationIssue();
      if (problem) {
        setIssue(problem);
        setStep(1);
        return;
      }
    }
    setIssue("");
    setStep(n);
  }
  function select(id: RouteId) {
    change(
      "selected",
      p.selected.includes(id)
        ? p.selected.filter((x) => x !== id)
        : [...p.selected, id],
    );
  }
  async function addLogo(file?: File) {
    if (file)
      await task("logo", async () => {
        change("logo", await readLogo(file));
      });
  }
  async function connect() {
    setConnection("");
    try {
      const provider = eth();
      if (!provider)
        throw Error(
          "Open the app in a browser with an EVM wallet extension such as MetaMask or Rabby.",
        );
      const a = await provider.request({ method: "eth_requestAccounts" });
      if (!a?.[0]) throw Error("The wallet has not granted account access.");
      setWallet(a[0]);
      setChain(await provider.request({ method: "eth_chainId" }));
      setModal(null);

      setToast("Wallet connected.");
    } catch (e) {
      setConnection(errMsg(e));
    }
  }
  async function checkDraft() {
    const msg = profileIssue(p) || configurationIssue();
    if (msg || !p.selected.length) throw Error(msg || "Choose a launchpad.");
    const next = {
      ...p,
      simulation: { time: Date.now(), routes: [...p.selected] },
    };
    const saved = await save(next);
    setP(saved.profile);
    setToast("Draft settings checked and saved.");
  }
  const feedback = issue ? (
    <div className="alert" role="alert">
      <CircleHelp size={17} />
      <span>{issue}</span>
    </div>
  ) : null;
  return (
    <>
      <ConsoleHeader
        active={screen === "projects" ? "projects" : "studio"}
        onStudio={() => setScreen("studio")}
        onProjects={() => {
          if (busy) return;
          setScreen("projects");
          setIssue("");
          refresh().catch((e) => setIssue(errMsg(e)));
        }}
        onGuide={() => setModal("help")}
        onWallet={() => {
          setConnection("");
          setModal("wallet");
        }}
        walletLabel={wallet ? short(wallet) : "Connect wallet"}
        busy={!!busy}
      />
      <main className="workspace studio-workspace">
        <div
          className={
            "studio-masthead" + (screen === "projects" ? " is-library" : "")
          }
        >
          <section className="studio-lead">
            <div className="lead-mark">
              <Layers3 size={16} />{" "}
              {screen === "studio" ? "Creator workspace" : "Project library"}
            </div>
            <div>
              <h1>{screen === "studio" ? "Launch studio" : "My projects"}</h1>
              <p>
                {screen === "studio"
                  ? "Set up your token and choose its launchpads."
                  : "Open a draft and track your launches on each network."}
              </p>
            </div>
          </section>
          {screen === "studio" ? (
            <Preview p={p} />
          ) : (
            <div
              className="project-network-summary"
              role="group"
              aria-label="Saved projects by launchpad"
            >
              {routes.map((r) => (
                <div key={r.id}>
                  <LaunchpadLogo id={r.id} />
                  <div>
                    <b>{r.name}</b>
                    <span>{r.chain}</span>
                  </div>
                  <strong>
                    {
                      projects.filter((x) => x.profile.selected.includes(r.id))
                        .length
                    }
                  </strong>
                </div>
              ))}
            </div>
          )}
        </div>
        {screen === "projects" ? (
          <section className="library panel">
            <div className="panelhead">
              <div>
                <h2>Projects</h2>
                <p>
                  {loading
                    ? "Loading projects…"
                    : projects.length +
                      (projects.length === 1
                        ? " saved project"
                        : " saved projects")}
                </p>
              </div>
              <button className="primary" onClick={newDraft}>
                <Plus size={17} />
                New draft
              </button>
            </div>
            <label className="search">
              <Search size={17} />
              <input
                placeholder="Search by name or ticker"
                aria-label="Search projects"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            {feedback}
            {shown.length ? (
              shown.map((x) => (
                <button
                  className="project-row"
                  key={x.id}
                  onClick={() => openProject(x)}
                >
                  {x.profile.logo ? (
                    <img className="small-logo" src={x.profile.logo} alt="" />
                  ) : (
                    <span className="small-logo fallback">
                      <Layers3 size={22} />
                    </span>
                  )}
                  <span>
                    <b>{x.profile.name}</b>
                    <small>
                      ${x.profile.ticker || "—"} ·{" "}
                      {x.profile.selected.map(networkName).join(", ") ||
                        "No destinations yet"}
                    </small>
                  </span>
                  <span className="project-end">
                    <Pill>
                      {attempts.some(
                        (a) =>
                          a.project === x.id &&
                          !["failed", "prepared"].includes(a.state),
                      )
                        ? "Mainnet"
                        : x.profile.simulation
                          ? "Checked draft"
                          : "Draft"}
                    </Pill>
                    <small>{fmt(x.updated)}</small>
                  </span>
                </button>
              ))
            ) : (
              <div className="empty">
                <FolderOpen size={32} />
                <h3>{search ? "No matching projects" : "No projects yet"}</h3>
                <p>
                  {search
                    ? "Try another name or ticker."
                    : "Save a token profile in Studio to return to it here."}
                </p>
              </div>
            )}
          </section>
        ) : (
          <>
            <div className="workbar">
              <span className="work-title">
                <Rocket size={17} />
                Launch draft
              </span>
              <button
                className="save-btn"
                disabled={!!busy || !!attempt || loading || !serverOk}
                onClick={() =>
                  task("save", async () => {
                    await save();
                    setToast("Draft saved.");
                  })
                }
              >
                <Save size={15} />
                {busy === "save" ? "Saving…" : "Save draft"}
              </button>
            </div>
            <div className="grid">
              <section ref={editor} className="editor panel">
                <div className="stepper" aria-label="Launch steps">
                  {itemLabels.map((label, i) => (
                    <button
                      key={label}
                      className={
                        "step " +
                        (i === step ? "on" : i < step ? "complete" : "")
                      }
                      disabled={!!busy}
                      onClick={() => move(i)}
                      aria-current={i === step ? "step" : undefined}
                    >
                      <i>{i < step ? <Check size={13} /> : i + 1}</i>
                      {label}
                    </button>
                  ))}
                </div>
                <div className="editor-body">
                  <div className="heading-row">
                    <div>
                      <div className="form-cap">STEP 0{step + 1} / 03</div>
                      <h2>{itemLabels[step]}</h2>
                    </div>
                    <Pill>
                      {attempt
                        ? "Mainnet"
                        : dirty
                          ? "Unsaved"
                          : active
                            ? "Saved"
                            : "New draft"}
                    </Pill>
                  </div>
                  <p className="form-intro">
                    {step === 0
                      ? "Choose the name, ticker, and logo buyers will see."
                      : step === 1
                        ? "Select one or more launchpads for this project."
                        : "Review your token profile and launch destinations."}
                  </p>
                  {step === 0 && (
                    <fieldset disabled={!!attempt || !!busy}>
                      <label className="field-label" htmlFor="logo-file">
                        Token logo <span>Required for Montra and Flap</span>
                      </label>
                      <div
                        className={"dropzone" + (drag ? " drag" : "")}
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDrag(true);
                        }}
                        onDragLeave={() => setDrag(false)}
                        onDrop={(e) => {
                          e.preventDefault();
                          setDrag(false);
                          if (!attempt && !busy)
                            addLogo(e.dataTransfer.files[0]);
                        }}
                      >
                        <div className="drop-icon">
                          {p.logo ? (
                            <img src={p.logo} alt="Selected logo" />
                          ) : (
                            <ImagePlus size={23} />
                          )}
                        </div>
                        <div className="drop-text">
                          <b>{p.logo ? "Logo added" : "Upload token logo"}</b>
                          <span>PNG, JPG, WebP · Up to 2 MB</span>
                        </div>
                        <button
                          className="outline sm"
                          type="button"
                          onClick={() => upload.current?.click()}
                        >
                          {p.logo ? "Replace" : "Choose file"}
                        </button>
                        <input
                          id="logo-file"
                          type="file"
                          ref={upload}
                          accept="image/png,image/jpeg,image/webp"
                          hidden
                          onChange={(e) => {
                            addLogo(e.target.files?.[0]);
                            e.target.value = "";
                          }}
                        />
                      </div>
                      <div className="fields-2">
                        <label>
                          Token name <em>*</em>
                          <input
                            maxLength={32}
                            placeholder="e.g. Orchard Coffee"
                            value={p.name}
                            onChange={(e) => change("name", e.target.value)}
                          />
                        </label>
                        <label>
                          Ticker <em>*</em>
                          <div className="prefix">
                            <span>$</span>
                            <input
                              maxLength={10}
                              placeholder="COFFEE"
                              value={p.ticker}
                              onChange={(e) =>
                                change(
                                  "ticker",
                                  e.target.value
                                    .toUpperCase()
                                    .replace(/[^A-Z0-9]/g, ""),
                                )
                              }
                            />
                          </div>
                        </label>
                      </div>
                      <label className="full-field">
                        Description <span>Optional</span>
                        <textarea
                          placeholder="Briefly describe your token…"
                          maxLength={240}
                          value={p.description}
                          onChange={(e) =>
                            change("description", e.target.value)
                          }
                        />
                        <small>{p.description.length}/240</small>
                      </label>
                      <label className="full-field">
                        Website <span>Optional</span>
                        <input
                          type="url"
                          placeholder="https://yourproject.com"
                          maxLength={250}
                          value={p.website}
                          onChange={(e) => change("website", e.target.value)}
                        />
                      </label>
                    </fieldset>
                  )}
                  {step === 1 && (
                    <>
                      <div className="route-options">
                        {routes.map((r) => (
                          <button
                            key={r.id}
                            disabled={!!attempt || !!busy}
                            className={
                              "route-option " +
                              (p.selected.includes(r.id) ? "selected" : "")
                            }
                            role="checkbox"
                            aria-checked={p.selected.includes(r.id)}
                            onClick={() => select(r.id)}
                          >
                            <LaunchpadLogo id={r.id} />
                            <div>
                              <strong>{r.name}</strong>
                              <small>{r.chain}</small>
                            </div>
                            <span className="checkbox">
                              {p.selected.includes(r.id) && <Check size={13} />}
                            </span>
                          </button>
                        ))}
                      </div>
                      {(p.selected.includes("pons") || p.selected.includes("bankr")) && (
                        <label className="setting-field">
                          <span>Public logo URL for Pons and Bankr</span>
                          <input type="url" maxLength={2000} value={p.publicLogoUrl} disabled={!!attempt || !!busy}
                            onChange={e => change("publicLogoUrl", e.target.value)} />
                          <small>Required when you upload artwork. Use HTTPS for Bankr.</small>
                        </label>
                      )}
                      <SettingsEditor
                        p={p}
                        menu={montraMenu}
                        disabled={!!attempt || !!busy}
                        update={(v) => change("settings", v)}
                      />
                      <div className="note">
                        <Blocks size={18} />
                        <span>
                          Each launchpad uses the name and logo from your
                          profile. Each destination has its own contract,
                          market, and settings.
                        </span>
                      </div>
                    </>
                  )}
                  {step === 2 && (
                    <>
                      <div className="review-row">
                        <span>Token</span>
                        <strong>
                          {p.name} · ${p.ticker}
                        </strong>
                      </div>
                      {p.selected.map((id) => (
                        <RouteReview key={id} id={id} p={p} menu={montraMenu} />
                      ))}
                      <MainnetPanel
                        ownerAddress={ownerAddress}
                        ownerId={ownerId}
                        revision={revision}
                        saved={!!active && !dirty}
                        key={editorKey}
                        p={p}
                        project={active}
                        wallet={wallet}
                        records={attempts}
                        gmgnConfigured={gmgnConfigured}
                        save={async () =>
                          dirty || !active
                            ? await save()
                            : { id: active, revision }
                        }
                        refresh={refresh}
                        setBusy={(v) => {
                          locked.current = v;
                          setBusy(v ? "launch" : "");
                        }}
                        connect={() => {
                          setConnection("");
                          setModal("wallet");
                        }}
                      />
                      {!attempt && (
                        <div className="run-box">
                          <div className="inline">
                            <FlaskConical size={19} />
                            <b>Optional draft check</b>
                          </div>
                          <p>
                            Check each destination’s launch parameters before
                            submitting a transaction.
                          </p>
                          <button
                            className="outline"
                            disabled={!!busy || !serverOk}
                            onClick={() => task("check-draft", checkDraft)}
                          >
                            {busy === "check-draft" ? (
                              <LoaderCircle className="spin" size={16} />
                            ) : (
                              <FlaskConical size={16} />
                            )}
                            Check draft settings
                          </button>
                        </div>
                      )}
                      {p.simulation && (
                        <section className="sim-result" aria-live="polite">
                          <div className="inline">
                            <CheckCircle2 size={17} />
                            <b>Draft settings checked</b>
                          </div>
                          <small>
                            {fmt(p.simulation.time)} · No on-chain transaction
                          </small>
                          {p.simulation.routes.map((id) => (
                            <div key={id}>
                              {networkName(id)}
                              <span>
                                {p.simulation?.version === 2
                                  ? "Parameters checked"
                                  : "Profile and destinations validated"}
                              </span>
                            </div>
                          ))}
                        </section>
                      )}
                    </>
                  )}
                  {!modal && feedback}
                </div>
                <div className="editor-footer">
                  {step > 0 ? (
                    <button
                      className="text-btn"
                      disabled={!!busy}
                      onClick={() => move(step - 1)}
                    >
                      <ChevronLeft size={15} />
                      Back
                    </button>
                  ) : (
                    <small>
                      <em>*</em> Required
                    </small>
                  )}
                  {step < 2 ? (
                    <button
                      disabled={!!busy}
                      className="primary"
                      onClick={() => move(step + 1)}
                    >
                      {step === 0 ? "Choose launchpads" : "Review launch"}
                    </button>
                  ) : (
                    <button
                      className="text-btn"
                      disabled={!!busy}
                      onClick={() => setScreen("projects")}
                    >
                      <FolderOpen size={15} />
                      My projects
                    </button>
                  )}
                </div>
              </section>
              <aside>
                <section className="routes panel">
                  <div className="aside-title">
                    <h3>Launch destinations</h3>
                    <span>
                      {p.selected.length} / {routes.length}
                    </span>
                  </div>
                  {routes.map((r) => (
                    <div className="network-row" key={r.id}>
                      <LaunchpadLogo id={r.id} />
                      <div>
                        <b>{r.name}</b>
                        <small>{r.chain}</small>
                      </div>
                      {p.selected.includes(r.id) ? (
                        <CheckCircle2 className="selected-check" size={16} />
                      ) : (
                        <span className="route-currency">{r.fee}</span>
                      )}
                    </div>
                  ))}
                </section>
              </aside>
            </div>
          </>
        )}
      </main>
      <footer className="appfoot studio-foot">
        <span>Elysio</span>
        <span>Token launch workspace</span>
      </footer>
      {toast && (
        <div role="status" className="toast studio-toast">
          <CheckCheck size={17} />
          {toast}
          <button aria-label="Dismiss message" onClick={() => setToast("")}>
            <X size={14} />
          </button>
        </div>
      )}
      <dialog
        className="studio-dialog"
        aria-labelledby="studio-dialog-title"
        ref={modalEl}
        onCancel={(e) => {
          if (busy) e.preventDefault();
          else setModal(null);
        }}
        onClick={(e) => {
          if (e.target === modalEl.current && !busy) setModal(null);
        }}
      >
        <div className="dialog-inner">
          <button
            className="close"
            aria-label="Close dialog"
            disabled={!!busy}
            onClick={() => setModal(null)}
          >
            <X size={19} />
          </button>
          {modal === "help" && (
            <>
              <BookOpen size={25} />
              <h2 id="studio-dialog-title">Studio guide</h2>
              <ol className="guide-list">
                <li>
                  <b>Create a profile</b>
                  <p>
                    Enter a name and ticker, add a logo, and save the draft to
                    your account.
                  </p>
                </li>
                <li>
                  <b>Choose launchpads</b>
                  <p>
                    Choose your networks. Each route has its own token market.
                  </p>
                </li>
                <li>
                  <b>Review and deploy</b>
                  <p>
                    On the Review step, select a mainnet route and check its
                    fees. Montra, Pons, and Flap use an EVM wallet. Bankr uses
                    your Bankr account. Once the token launches, you can check
                    its GMGN label using the contract address.
                  </p>
                </li>
              </ol>
              <button className="primary" onClick={() => setModal(null)}>
                Back to workspace
              </button>
              <button
                type="button"
                className="tour-replay"
                onClick={() => {
                  setModal(null);
                  requestSiteTour();
                }}
              >
                Take the site tour
              </button>
            </>
          )}
          {modal === "wallet" && (
            <>
              <Wallet size={26} />
              <h2 id="studio-dialog-title">
                {wallet ? "Wallet connected" : "Connect wallet"}
              </h2>
              <p>
                {wallet
                  ? "This EVM account can approve transactions."
                  : "Select an account in your browser’s EVM wallet extension. Use the wallet that will sign the launch transaction."}
              </p>
              {wallet ? (
                <>
                  <code>{wallet}</code>
                  <p>
                    Active network ·{" "}
                    {chain === "0x1863d" ? "Elysium" : chain || "Unknown"}
                  </p>
                  <button
                    className="outline"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(wallet);
                        setToast("Address copied.");
                      } catch {
                        setConnection("Copy the address shown.");
                      }
                    }}
                  >
                    <Copy size={15} />
                    Copy address
                  </button>
                </>
              ) : (
                <button className="primary" onClick={connect}>
                  <Wallet size={16} />
                  Connect EVM wallet
                </button>
              )}
              {connection && (
                <div className="alert" role="alert">
                  {connection}
                </div>
              )}
            </>
          )}
        </div>
      </dialog>
      <LaunchNotice
        refresh={refresh}
        records={attempts}
        projects={projects}
        paused={!!busy || !!modal || loading || tourOpen}
      />
    </>
  );
}

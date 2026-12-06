"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Activity,
  ArrowLeftRight,
  ChartCandlestick,
  CircleCheck,
  Coins,
  FolderOpen,
  Gauge,
  ImagePlus,
  Layers3,
  SlidersHorizontal,
  Sparkles,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";
import { launchpads as routes } from "@/lib/studio";
import {venueLogo} from "@/lib/feed-venues";
import { almostBondBps } from "@/lib/catalog-types";
import "./site-tour.css";

type TourStep = {
  title: string;
  description: string;
  items?: { icon: LucideIcon; label: string; text: string }[];
};

const steps: TourStep[] = [
  {
    title: "Welcome to Elysio",
    description:
      "Browse launches and charts from Elysio, Montra, Pons, Bankr and Flap. Connect a wallet to trade or launch your own token.",
  },
  {
    title: "Discover new launches",
    description:
      "Browse by launchpad in Launchpads, or mix launchpads using the filters in All launches. Search markets finds tokens by name or contract address.",
    items: [
      {
        icon: Sparkles,
        label: "New Launch",
        text: "Find recently created tokens.",
      },
      {
        icon: Gauge,
        label: "Almost Bond",
        text:
          "Follow active bonding curves that have reached at least " +
          almostBondBps / 100 +
          "% of their target.",
      },
      {
        icon: CircleCheck,
        label: "Bonded",
        text: "See confirmed graduations. Direct pool launches appear in New Launch.",
      },
    ],
  },
  {
    title: "Open a token page",
    description:
      "Select a token to see its launchpad, contract address, description and social links when available. You can share this page with anyone.",
    items: [
      {
        icon: ChartCandlestick,
        label: "Chart and market data",
        text: "Explore the price chart, market cap, liquidity and reported fees.",
      },
      {
        icon: Activity,
        label: "Trading activity",
        text: "See recent buys and sells, the wallets involved and transaction links when reported.",
      },
      {
        icon: ArrowLeftRight,
        label: "Buy or sell",
        text: "Connect your wallet, enter an amount and review the quote and slippage before confirming a swap.",
      },
    ],
  },
  {
    title: "Launch your own token",
    description:
      "Open Launch studio and sign in with your wallet. You can reuse one token profile across launchpads. Each route has its own settings and creates a separate token.",
    items: [
      {
        icon: ImagePlus,
        label: "Token profile",
        text: "Enter a name and ticker, add artwork and write a description.",
      },
      {
        icon: SlidersHorizontal,
        label: "Launchpad settings",
        text: "Choose a launchpad, review its mainnet fees and confirm the launch in your wallet or Bankr account.",
      },
      {
        icon: FolderOpen,
        label: "My projects",
        text: "Reopen drafts, check launch status and open the public page for a verified launch.",
      },
    ],
  },
  {
    title: "Your wallet profile",
    description:
      "In Profile, connect your wallet and sign a gas-free message. Your first sign-in creates your profile. Use the same wallet when you return.",
    items: [
      {
        icon: Wallet,
        label: "Native balances",
        text: "See the network currency held on each of the four chains.",
      },
      {
        icon: Layers3,
        label: "Holdings",
        text: "Filter positions by network and see a USD value for assets with a price.",
      },
      {
        icon: Coins,
        label: "Purchases and activity",
        text: "Review confirmed purchases and the available trade and transfer history.",
      },
    ],
  },
];

const preferenceKey = "elysio.site-tour.seen";
let seenInDocument = false;
function hasSeenTour() {
  if (seenInDocument) return true;
  try {
    if (localStorage.getItem(preferenceKey) === "1") return true;
  } catch {}
  try {
    return sessionStorage.getItem(preferenceKey) === "1";
  } catch {
    return false;
  }
}
function rememberTour() {
  seenInDocument = true;
  try {
    localStorage.setItem(preferenceKey, "1");
  } catch {
    try {
      sessionStorage.setItem(preferenceKey, "1");
    } catch {}
  }
}

const requestEvent = "elysio:open-site-tour";
const stateEvent = "elysio:site-tour-state";

export function requestSiteTour() {
  window.dispatchEvent(new Event(requestEvent));
}

function subscribeTourState(notify: () => void) {
  window.addEventListener(stateEvent, notify);
  return () => window.removeEventListener(stateEvent, notify);
}

export function useSiteTourOpen() {
  return useSyncExternalStore(
    subscribeTourState,
    () => !!document.querySelector("dialog.tour-dialog[open]"),
    () => false,
  );
}

export function SiteTour() {
  const [index, setIndex] = useState<number | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const content = useRef<HTMLElement>(null);
  const openTour = useCallback(() => setIndex(0), []);
  const tourOpen = index !== null;
  const step = index === null ? null : steps[index];

  useEffect(() => {
    window.addEventListener(requestEvent, openTour);
    return () => window.removeEventListener(requestEvent, openTour);
  }, [openTour]);

  useEffect(() => {
    if (hasSeenTour()) return;
    // If another dialog is already in use, offer the introduction when it closes.
    const offer = () => {
      if (
        document.visibilityState === "visible" &&
        !hasSeenTour() &&
        !document.querySelector("dialog[open]")
      )
        openTour();
    };
    offer();
    document.addEventListener("close", offer, true);
    document.addEventListener("visibilitychange", offer);
    return () => {
      document.removeEventListener("close", offer, true);
      document.removeEventListener("visibilitychange", offer);
    };
  }, [openTour]);

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (tourOpen && !el.open) {
      el.showModal();
      rememberTour();
      window.dispatchEvent(new Event(stateEvent));
    } else if (!tourOpen && el.open) {
      el.close();
      window.dispatchEvent(new Event(stateEvent));
    }
  }, [tourOpen]);

  useEffect(() => {
    if (index !== null) {
      content.current?.scrollTo(0, 0);
      heading.current?.focus({ preventScroll: true });
    }
  }, [index]);

  return (
    <dialog
      ref={dialog}
      className="tour-dialog"
      aria-labelledby="tour-title"
      aria-describedby="tour-description"
      onCancel={(e) => {
        e.preventDefault();
        setIndex(null);
      }}
      onClose={() => {
        if (!dialog.current?.open) setIndex(null);
      }}
    >
      {step && index !== null && (
        <>
          <div className="tour-top">
            <span>
              Site tour{" "}
              <span className="tour-count">
                {" "}
                {index + 1} / {steps.length}
              </span>
            </span>
            <button
              type="button"
              className="tour-close"
              aria-label="Close site tour"
              onClick={() => setIndex(null)}
            >
              <X size={19} />
            </button>
          </div>
          <div className="tour-progress" aria-hidden="true">
            {steps.map((s, i) => (
              <i key={s.title} className={i <= index ? "filled" : ""} />
            ))}
          </div>
          <section className="tour-content" ref={content}>
            <h2 id="tour-title" tabIndex={-1} ref={heading}>
              {step.title}
            </h2>
            <p id="tour-description">{step.description}</p>
            {step.items ? (
              <ul className="tour-items">
                {step.items.map(({ icon: Icon, label, text }) => (
                  <li key={label}>
                    <Icon size={20} aria-hidden="true" />
                    <div>
                      <strong>{label}</strong>
                      <p>{text}</p>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <ul className="tour-venues" aria-label="Supported launchpads">
                {routes.map((r) => (
                  <li key={r.id}>
                    <img
                      src={venueLogo(r.id)}
                      alt=""
                      width={34}
                      height={34}
                    />
                    <div>
                      <strong>{r.name}</strong>
                      <span>{r.chain}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <footer className="tour-footer">
            <button
              type="button"
              className="tour-secondary"
              onClick={() => setIndex(index === 0 ? null : index - 1)}
            >
              {index === 0 ? "Skip tour" : "Back"}
            </button>
            <button
              type="button"
              className="tour-primary"
              onClick={() =>
                setIndex(index === steps.length - 1 ? null : index + 1)
              }
            >
              {index === 0
                ? "Take the tour"
                : index === steps.length - 1
                  ? "Finish tour"
                  : "Next"}
            </button>
          </footer>
        </>
      )}
    </dialog>
  );
}

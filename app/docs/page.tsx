import { launchpads as routes, type LaunchpadId } from "@/lib/studio";
import {venueLogo} from "@/lib/feed-venues";
import { almostBondBps } from "@/lib/catalog-types";
import { ResourcePage } from "../resource-page";

const summary =
  "Find a token, read its market, make a swap or take a project from draft to launch.";
export const metadata = {
  title: "Documentation · Elysio",
  description: summary,
};

const settings: Record<LaunchpadId, string> = {
  elysio:"Set buy and sell fees for the native HYPE bonding curve.",
  montra: "Choose a market configuration and where trading fees go.",
  pons: "Set the quote asset, creator tax, fee recipient and optional opening purchase.",
  bankr:
    "Choose the quote asset, starting valuation and creator allocation. Use a Bankr API key with Token Launch permission for the issuing account.",
  flap: "Choose a standard or taxed token. For a taxed token, review buy and sell taxes and how the proceeds are distributed.",
};

export default function Documentation() {
  return (
    <ResourcePage
      page="docs"
      summary={summary}
      sections={[
        {
          id: "find-a-token",
          title: "Find a token",
          body: (
            <>
              <p>
                Open All launches and tick the launchpads you want to follow.
                The filter above the board searches the tokens already loaded.
                For a wider search, open Search markets and enter a name, ticker
                or contract address. Check the network and address when two
                tokens share a name.
              </p>
              <dl className="resource-definitions">
                <div>
                  <dt>New Launch</dt>
                  <dd>
                    Recently created tokens, ordered by launch time when
                    available.
                  </dd>
                </div>
                <div>
                  <dt>Almost Bond</dt>
                  <dd>
                    Active bonding curves that have reached at least{" "}
                    {almostBondBps / 100}% of their target.
                  </dd>
                </div>
                <div>
                  <dt>Bonded</dt>
                  <dd>
                    Confirmed graduations. Montra confirms a threshold in its
                    existing pool. Pons V2 and Flap confirm a curve graduation.
                    Direct pool launches appear in New Launch.
                  </dd>
                </div>
              </dl>
              <a href="/launches">Browse all launches</a>
            </>
          ),
        },
        {
          id: "read-a-market",
          title: "Read a token page",
          body: (
            <>
              <p>
                Select a token to open its public page. The contract address and
                launchpad identify the asset. The chart shows its price history,
                and the activity list shows recent buys, sells and wallet
                addresses when the source reports them.
              </p>
              <p>
                Market cap estimates the value of the circulating supply.
                Liquidity shows the value available in a trading pool. A token
                with a high market cap can still have too little liquidity for a
                large sale. A missing fee, price or trade record means the
                source has no value to display.
              </p>
            </>
          ),
        },
        {
          id: "swap",
          title: "Buy or sell",
          body: (
            <ol>
              <li>
                On the token page, select Buy or Sell, connect your wallet and
                switch to the displayed network.
              </li>
              <li>
                Enter an amount and request a quote. Check the asset you will
                receive, the minimum received and the slippage limit. Request
                another quote if the first expires.
              </li>
              <li>
                If a token approval is requested, check the spender and
                allowance in your wallet. Approval and swap are separate
                transactions.
              </li>
              <li>
                Confirm the swap and follow its receipt. If it remains pending,
                check the transaction hash in the explorer before retrying.
              </li>
            </ol>
          ),
        },
        {
          id: "plan-approval",
          title: "What the post-quantum signature covers",
          body: <>
            <p>Studio verifies an ML-DSA-65 signature over the saved token profile, artwork, selected launchpads, chain IDs and settings. The signature includes the project, wallet identity, site origin and revision. Each destination still uses its own wallet or API to execute the trade or deployment.</p>
            <p>Keep your encrypted key file and passphrase. They stay on your device. You need both to sign future plans for this wallet. You can download a proof for each approved revision before editing it.</p>
            <p>To verify a downloaded proof from the Elysio repository, run <code>node --experimental-strip-types scripts/verify-launch-plan.mjs proof.json</code>. Compare the reported wallet and key fingerprint with your registration. The proof covers the plan before launch. The on-chain receipt records what was executed.</p>
          </>,
        },
        {
          id: "launch-a-token",
          title: "Launch a token",
          body: (
            <>
              <ol>
                <li>
                  Open Launch studio, sign in with your wallet and enter the
                  token name, ticker, description and artwork.
                </li>
                <li>
                  Select the launchpads and review each one’s settings. A shared
                  profile can produce separate contracts with different
                  addresses, supply settings and fees.
                </li>
                <li>
                  Save your launch plan. Under Post-quantum plan approval, create an encrypted key file and keep a backup of the file and its passphrase. Select the file and sign the plan. On first use, your project wallet also signs the key registration. A saved edit needs a new approval.
                </li>
                <li>
                  In Mainnet launch, prepare the selected route and review the
                  fees and amounts. Choose Deploy token with wallet and confirm
                  the transaction, or choose Launch through Bankr if using
                  Bankr.
                </li>
                <li>
                  Open My projects to revisit a draft or check a submitted
                  launch. Once verified, its public token page is ready to
                  share.
                </li>
              </ol>
              <a href="/">Open Launch studio</a>
            </>
          ),
        },
        {
          id: "external-indexers",
          title: "GMGN and external indexers",
          body: (
            <>
              <p>
                To index native Elysio launches, read the factory address, first
                scan block, ABIs and event topics from the public integration
                manifest. On Elysium (chain ID 99901), scan MarketCreated logs
                from that factory, verify isMarket(token), then read
                contractURI() for the token profile. Each registered token emits
                Swap logs for buys and sells. Use the block hash and log index
                to reconcile chain reorganizations.
              </p>
              <p>
                GMGN publishes its own launchpad labels. In a native token page,
                open Launch origin and choose Check GMGN label to see the name
                GMGN reports for that contract. A GMGN market-data key is
                required for a live check. GMGN must recognize the Elysio
                factory to attribute its launches.
              </p>
              <a href="/api/elysio/launchpad">Elysio integration manifest</a>
              {" · "}
              <a href="https://github.com/GMGNAI/gmgn-skills/blob/main/skills/gmgn-token/SKILL.md">
                GMGN token fields
              </a>
            </>
          ),
        },
        {
          id: "elysio-market",
          title: "Launch on Elysio",
          body: (
            <>
              <p>
                In Launch studio, choose Elysio to create an independent market on Elysium
                (99901). Each
                launch mints one billion tokens to its own market. A virtual
                reserve of 10 HYPE sets the starting price. Only actual HYPE
                paid into the curve can be redeemed. Trading stays on this
                continuous curve.
              </p>
              <p>
                The deployer sets immutable buy and sell rates at launch. Of the
                trading fees collected, 80% accrues to the Elysio treasury for
                buybacks and 20% to the deployer. The token page shows both
                balances and can release them to the fixed recipients. A
                treasury payout and a subsequent buyback or burn are separate
                transactions.
              </p>
              <p>
                Use your wallet’s Elysium connection for a direct transaction. A
                wallet using a restricted RPC can instead use the HyperEVM
                inbox. Review the HYPE deposit and sign the ticket. The app
                checks the Elysium execution receipt before displaying success.
              </p>
              <a href="/?launchpad=elysio">Choose Elysio in Launch studio</a>
            </>
          ),
        },
        {
          id: "launchpad-settings",
          title: "Launchpad settings",
          body: (
            <ul className="resource-venues">
              {routes.map((r) => (
                <li key={r.id}>
                  <img
                    src={venueLogo(r.id)}
                    alt=""
                    width={32}
                    height={32}
                  />
                  <div>
                    <a href={"/launches?launchpad=" + r.id}>{r.name}</a>
                    <span>{r.chain}</span>
                    <p>{settings[r.id]}</p>
                  </div>
                </li>
              ))}
            </ul>
          ),
        },
        {
          id: "wallet-profile",
          title: "Use your wallet profile",
          body: (
            <>
              <p>
                Public markets open without an account. To see your portfolio,
                open Profile and sign the wallet message. This gas-free
                signature creates a session. To return to the same profile, sign
                in with the same wallet.
              </p>
              <p>
                Filter holdings by network and review balances, purchases and
                transfers. USD estimates depend on price coverage. For a
                specific transaction, use the explorer link to check its status
                on the network.
              </p>
              <a href="/profile">Open Profile</a>
            </>
          ),
        },
      ]}
    />
  );
}

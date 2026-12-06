import { ResourcePage } from "../resource-page";

const summary =
  "How Elysio identifies launches, handles wallet and project information, and displays material from third parties.";
export const metadata = { title: "Legal · Elysio", description: summary };

export default function Legal() {
  return (
    <ResourcePage
      page="legal"
      summary={summary}
      updated="2026-12-03"
      sections={[
        {
          id: "launchpad-attribution",
          title: "Launchpad attribution",
          body: (
            <p>
              Elysio displays the launchpad and network associated with an
              indexed contract. The label identifies its source. A listing alone
              does not establish a partnership, endorsement or review of the
              token. External terminals, including GMGN, decide how they index
              contracts and display launchpad labels.
            </p>
          ),
        },
        {
          id: "wallet-and-project-data",
          title: "Wallet and project data",
          body: (
            <>
              <p>
                When you sign in, Elysio uses your wallet address and signature
                to verify control of the account. It stores a wallet identifier,
                profile creation time, display name and session records in Neon.
                Studio associates saved drafts and launch attempts with the
                signed-in account.
              </p>
              <p>
                When you submit a launch, the selected route may receive token
                metadata, artwork, wallet addresses and launch settings. Bankr
                uses the issuing account’s API key to process its launch
                request. Keep secrets and personal contact details out of public
                token descriptions and artwork.
              </p>
            </>
          ),
        },
        {
          id: "public-records",
          title: "Public blockchain records",
          body: (
            <>
              <p>
                Anyone can open a public token page. A block explorer can show
                wallet addresses, transaction hashes, token transfers and
                contract activity. Someone who links an address to your identity
                may also be able to trace its activity.
              </p>
              <p>
                Signing out ends your Elysio session. It does not erase
                finalized blockchain records. To check what a particular
                transaction made public, open its receipt in the network
                explorer.
              </p>
              <a href="https://ethereum.org/developers/docs/data-and-analytics/block-explorers/">
                Ethereum.org guide to block explorers
              </a>
            </>
          ),
        },
        {
          id: "browser-storage",
          title: "Cookies and browser storage",
          body: (
            <p>
              Elysio uses cookies for the wallet sign-in challenge and session.
              The challenge expires after five minutes and the session after
              seven days, unless you sign out earlier. Browser storage remembers
              the sidebar and welcome tour and can keep a pending transaction
              hash so you can check its receipt. Use Sign out in Profile to end
              the session, or your browser’s site-data controls to clear local
              preferences.
            </p>
          ),
        },
        {
          id: "external-data",
          title: "External data and links",
          body: (
            <p>
              Market views use blockchain nodes, indexers and pricing services.
              Holdings, market cap, fees and trading activity depend on their
              coverage and may be delayed or incomplete. Opening a token
              website, social profile or explorer takes you to a separate
              service with its own terms and privacy practices.
            </p>
          ),
        },
        {
          id: "names-and-artwork",
          title: "Names, logos and artwork",
          body: (
            <>
              <p>
                Launchpad names and logos identify their respective services.
                Token names, artwork and social links may come from the creator
                or a public metadata source. Their appearance on Elysio does not
                give visitors permission to reuse them. Check the rights or
                licence for the material before republishing it.
              </p>
              <a href="https://www.wipo.int/en/web/copyright/faq-copyright">
                WIPO guide to copyright
              </a>
            </>
          ),
        },
      ]}
    />
  );
}

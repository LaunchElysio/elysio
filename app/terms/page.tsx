import { ResourcePage } from "../resource-page";

const summary =
  "These terms apply when you use Elysio to explore markets, publish token information, launch a token or submit a swap.";
export const metadata = {
  title: "Terms and Conditions · Elysio",
  description: summary,
};

export default function Terms() {
  return (
    <ResourcePage
      page="terms"
      summary={summary}
      updated="2026-12-03"
      sections={[
        {
          id: "using-elysio",
          title: "Using Elysio",
          body: (
            <>
              <p>
                By using Elysio, you agree to these terms. Use the service only
                if you have the legal capacity and permission to do so. If you
                act for another person or an organization, you must have
                authority to act on their behalf.
              </p>
              <p>
                You are responsible for the rules that apply to your use of the
                service, including any restrictions on issuing, promoting or
                trading your token where you operate.
              </p>
            </>
          ),
        },
        {
          id: "wallets",
          title: "Wallets and authorizations",
          body: (
            <p>
              You control which wallet or Bankr account you use. Keep its
              recovery phrase, private keys and API keys secure. Review the
              network, contract, recipient, amount and any spending allowance
              before you authorize a request. A sign-in message opens a profile
              session. An approval or launch request grants the permissions
              shown by the wallet or issuing service.
            </p>
          ),
        },
        {
          id: "token-content",
          title: "Token content and permitted use",
          body: (
            <>
              <p>
                Submit accurate token descriptions, artwork and links that you
                have the right to use. By publishing them, you give Elysio
                permission to display them on token pages and send them to the
                launchpads you select, as needed to carry out your request.
              </p>
              <p>
                Do not impersonate a person or project, publish malicious links,
                misrepresent a token’s origin, manipulate markets or attempt to
                access another user’s account. You are responsible for claims
                you make about your token and for any permissions you need from
                rights holders.
              </p>
            </>
          ),
        },
        {
          id: "fees-and-finality",
          title: "Fees and transaction finality",
          body: (
            <p>
              Network fees, launchpad fees and token taxes may apply. Review the
              quote and the final request before proceeding. Prices can change
              between review and execution, and a failed on-chain transaction
              can still consume gas. Once a transaction is final, Elysio cannot
              reverse it or change its recipient.
            </p>
          ),
        },
        {
          id: "market-risk",
          title: "Market risk and external services",
          body: (
            <>
              <p>
                Tokens can lose their entire value. Limited liquidity may
                prevent a sale at the displayed price. You make your own launch
                and trading decisions. Listings, charts and simulations provide
                information and do not constitute individualized investment
                advice.
              </p>
              <p>
                Wallets, launchpads, networks and data providers operate
                independently and may apply their own terms. Access, execution,
                liquidity, third-party listings and future returns are not
                guaranteed.
              </p>
            </>
          ),
        },
        {
          id: "changes-and-rights",
          title: "Updates and your rights",
          body: (
            <p>
              Updates to these terms will appear on this page with a revised
              date. Review the current version before submitting a new launch or
              trade. These terms preserve rights and protections that applicable
              law does not allow you to waive.
            </p>
          ),
        },
      ]}
    />
  );
}

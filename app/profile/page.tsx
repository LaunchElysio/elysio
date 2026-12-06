import WalletAccess from "./wallet-access";
export const metadata = {
  title: "Wallet profile · Elysio",
  description:
    "View your wallet balances, token positions and trading activity across four networks.",
};
export default function ProfilePage() {
  return <WalletAccess screen="profile" />;
}

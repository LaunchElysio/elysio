import { LaunchForm } from "./launch-form";
import "./native.css";

export const metadata = {
  title: "Elysio launchpad · Launch studio",
  alternates: { canonical: "/?launchpad=elysio" },
};
export default function ElysioPage() {
  return <LaunchForm />;
}

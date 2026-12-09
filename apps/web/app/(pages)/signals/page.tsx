import type { Metadata } from "next";
import { SignalsWorkbench } from "@/components/signals/signals-workbench";

export const metadata: Metadata = {
  title: "Signals",
  description: "Live social media, press, police, and SCADA signal stream with message context.",
};

export default function SignalsPage() {
  return <SignalsWorkbench />;
}

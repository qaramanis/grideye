import type { Metadata } from "next";
import { GridBalancerWorkbench } from "@/components/balancer/grid-balancer-workbench";

export const metadata: Metadata = {
  title: "Grid Balancer",
  description: "Elia Belgium active/inactive grid layout inspector and human-in-the-loop rebalancing workbench.",
};

export default function BalancerPage() {
  return <GridBalancerWorkbench />;
}

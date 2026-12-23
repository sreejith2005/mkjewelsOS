import type { ComponentProps } from "react";
import { HomeView } from "@/features/home/HomeView";

export function HomePage(props: ComponentProps<typeof HomeView>) {
  return <HomeView {...props} />;
}

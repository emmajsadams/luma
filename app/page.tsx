import { Suspense } from "react";
import { TodayPage } from "../components/today";
import { Shell } from "../components/shell";
import { SetupMissing } from "../components/setup-missing";
import { setupAvailable } from "../lib/setup";
export default function Page() { return setupAvailable() ? <Shell><Suspense><TodayPage /></Suspense></Shell> : <SetupMissing />; }

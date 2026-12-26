import { Suspense } from "react";
import { SettingsPage } from "../../components/settings";
import { Shell } from "../../components/shell";
import { SetupMissing } from "../../components/setup-missing";
import { setupAvailable } from "../../lib/setup";
export default function Page() { return setupAvailable() ? <Shell><Suspense><SettingsPage /></Suspense></Shell> : <SetupMissing />; }

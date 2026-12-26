import { Suspense } from "react";
import { CalendarPage } from "../../components/calendar";
import { Shell } from "../../components/shell";
import { SetupMissing } from "../../components/setup-missing";
import { setupAvailable } from "../../lib/setup";
export default function Page() { return setupAvailable() ? <Shell><Suspense><CalendarPage /></Suspense></Shell> : <SetupMissing />; }

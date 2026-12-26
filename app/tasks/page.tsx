import { Suspense } from "react";
import { TasksPage } from "../../components/tasks";
import { Shell } from "../../components/shell";
import { SetupMissing } from "../../components/setup-missing";
import { setupAvailable } from "../../lib/setup";
export default function Page() { return setupAvailable() ? <Shell><Suspense><TasksPage /></Suspense></Shell> : <SetupMissing />; }

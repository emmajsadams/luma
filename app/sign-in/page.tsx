import { SetupMissing } from "../../components/setup-missing";
import { SignIn } from "../../components/sign-in";
import { setupAvailable } from "../../lib/setup";
export default function Page() { return setupAvailable() ? <SignIn /> : <SetupMissing />; }

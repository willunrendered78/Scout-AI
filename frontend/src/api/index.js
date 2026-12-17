import { demoAdapter } from "./demoAdapter";
import { liveAdapter } from "./liveAdapter";

// One switch for the whole app. Screens import `api` and never know which
// adapter is behind it.
const mode = import.meta.env.VITE_DATA_MODE === "live" ? "live" : "demo";
export const api = mode === "live" ? liveAdapter : demoAdapter;
export const isDemo = mode === "demo";
export { demoControls, resetDemoData, setDemoLatency, reloadDemoState } from "./demoAdapter";

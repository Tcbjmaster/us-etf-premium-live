import "./browser-compat";
import { createRoot } from "react-dom/client";
import Home from "../app/page";
import "../app/globals.css";

// The portable site mounts the existing application without any hosted-platform
// authentication, framework server, remote scripts, or third-party font CDN.
createRoot(document.getElementById("root")!).render(<Home />);

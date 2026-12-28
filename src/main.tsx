import "./styles/base.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App.tsx";
import { keepForOffline } from "./offline.ts";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);

// 첫 화면에 필요한 것을 다 받은 뒤에 시작한다.
if (import.meta.env.PROD) addEventListener("load", () => setTimeout(keepForOffline, 6000));

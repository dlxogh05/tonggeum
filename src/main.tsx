import "./styles/base.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App.tsx";
import { keepForOffline } from "./offline.ts";
import { tonightAt } from "./plan/clock.ts";
import { openPlan } from "./plan/savedPlan.ts";
import { ask } from "./worker/client.ts";

/** 작업자가 늦게 켜져도 화면은 이만큼만 미룬다. */
const PATIENCE_MS = 300;

const opened = openPlan();
// 작업자는 화면 스레드가 비어 있을 때만 켜진다. 첫 화면을 그리는 동안에는 비지 않으니, 먼저 켜서 시각표를 펼치게 한다.
const awake = ask("prepare", { day: opened.plan.day ?? tonightAt(new Date()).day });
const tired = new Promise((resolve) => setTimeout(resolve, PATIENCE_MS));
Promise.race([awake, tired]).then(() =>
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App opened={opened} />
    </StrictMode>
  )
);

// 첫 화면에 필요한 것을 다 받은 뒤에 시작한다.
if (import.meta.env.PROD) addEventListener("load", () => setTimeout(keepForOffline, 6000));

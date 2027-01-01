import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import PopupApp from "./PopupApp";
import DonePopupApp from "./DonePopupApp";
import "./index.css";

const winMode =
  typeof window !== "undefined"
    ? new URLSearchParams(window.location.search).get("window")
    : null;

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {winMode === "popup" ? (
      <PopupApp />
    ) : winMode === "done" ? (
      <DonePopupApp />
    ) : (
      <App />
    )}
  </React.StrictMode>
);

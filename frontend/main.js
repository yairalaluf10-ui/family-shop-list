document.getElementById("env").textContent =
  "env: " + (import.meta.env.VITE_APP_ENV ?? "local");

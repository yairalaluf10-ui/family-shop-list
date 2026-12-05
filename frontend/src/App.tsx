import { Navigate, Route, Routes } from "react-router-dom";
import { ToastProvider } from "./components/Toast";
import { NativeBridge } from "./native";
import Group from "./pages/Group";
import Home from "./pages/Home";

export default function App() {
  return (
    <ToastProvider>
      <NativeBridge />
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/g/:token" element={<Group />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </ToastProvider>
  );
}
